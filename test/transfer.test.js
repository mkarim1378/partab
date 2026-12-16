import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { resolveSafeDestination, sanitizeRelativePath, TransferManager } from '../src/transfer.js';

test('sanitizeRelativePath blocks traversal and cleans Windows reserved characters', () => {
  assert.equal(sanitizeRelativePath('folder\\sub\\file.bin'), 'folder/sub/file.bin');
  assert.equal(sanitizeRelativePath('report:final?.pdf'), 'report_final_.pdf');
  assert.throws(() => sanitizeRelativePath('../secret.txt'), /Unsafe path segment/);
  assert.throws(() => sanitizeRelativePath('a/../../b.txt'), /Unsafe path segment/);
  assert.throws(() => resolveSafeDestination('C:\\Downloads\\Partab', '..\\evil.exe'));
});

test('TransferManager streams files over HTTP with SHA-256 verification and share Range downloads', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'partab-test-'));
  const senderDir = path.join(tmpRoot, 'sender');
  const receiverDir = path.join(tmpRoot, 'receiver');
  await fsp.mkdir(senderDir, { recursive: true });

  const samplePath = path.join(senderDir, 'payload.bin');
  const sampleData = crypto.randomBytes(1024 * 512 + 37); // ~512 KiB
  const expectedHash = crypto.createHash('sha256').update(sampleData).digest('hex');
  await fsp.writeFile(samplePath, sampleData);

  const receiver = new TransferManager({ downloadDir: receiverDir });
  const sender = new TransferManager({ downloadDir: senderDir });
  await receiver.init();
  await sender.init();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'POST' && url.pathname === '/api/offers') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const offer = receiver.createIncomingOffer({
        offerId: body.offerId,
        sender: { name: body.sender?.name, ip: '127.0.0.1' },
        files: body.files,
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ offerId: offer.id }));
      return;
    }
    const waitMatch = /^\/api\/offers\/([^/]+)\/wait$/.exec(url.pathname);
    if (req.method === 'GET' && waitMatch) {
      const status = await receiver.waitForDecision(waitMatch[1], 5000);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status }));
      return;
    }
    const uploadMatch = /^\/api\/upload\/([^/]+)\/(\d+)$/.exec(url.pathname);
    if (req.method === 'POST' && uploadMatch) {
      const saved = await receiver.receiveFileStream(uploadMatch[1], Number(uploadMatch[2]), req);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ sha256: saved.sha256 }));
      return;
    }
    const dlMatch = /^\/d\/([^/]+)\/(\d+)$/.exec(url.pathname);
    if (req.method === 'GET' && dlMatch) {
      await sender.serveShareFile(req, res, dlMatch[1], Number(dlMatch[2]));
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    // Auto-accept offer as soon as it arrives
    receiver.once('state', (snapshot) => {
      const pending = snapshot.incoming.find((o) => o.status === 'pending');
      if (pending) receiver.respondToOffer(pending.id, true);
    });

    const result = await sender.sendToPeer({
      peerIp: '127.0.0.1',
      peerPort: port,
      senderName: 'TestSender',
      files: [{ name: 'payload.bin', relativePath: 'nested/payload.bin', size: sampleData.length }],
      openStream: () => fs.createReadStream(samplePath),
    });

    assert.equal(result.status, 'completed');
    const receivedFile = path.join(receiverDir, 'nested', 'payload.bin');
    const receivedBuf = await fsp.readFile(receivedFile);
    assert.equal(crypto.createHash('sha256').update(receivedBuf).digest('hex'), expectedHash);

    // Verify Share link + HTTP Range partial download
    const share = await sender.createShare({
      staged: false,
      filesMeta: [{ name: 'payload.bin', relativePath: 'payload.bin', size: sampleData.length, diskPath: samplePath }],
    });

    const rangeRes = await fetch(`http://127.0.0.1:${port}/d/${share.token}/0`, {
      headers: { Range: 'bytes=100-199' },
    });
    assert.equal(rangeRes.status, 206);
    const sliceBuf = Buffer.from(await rangeRes.arrayBuffer());
    assert.deepEqual(sliceBuf, sampleData.subarray(100, 200));

    // Verify suffix range (last 50 bytes)
    const suffixRes = await fetch(`http://127.0.0.1:${port}/d/${share.token}/0`, {
      headers: { Range: 'bytes=-50' },
    });
    assert.equal(suffixRes.status, 206);
    assert.deepEqual(Buffer.from(await suffixRes.arrayBuffer()), sampleData.subarray(sampleData.length - 50));

    // Verify 0-byte share with Range header returns 416 cleanly
    const emptyPath = path.join(senderDir, 'empty.txt');
    await fsp.writeFile(emptyPath, Buffer.alloc(0));
    const emptyShare = await sender.createShare({
      staged: false,
      filesMeta: [{ name: 'empty.txt', relativePath: 'empty.txt', size: 0, diskPath: emptyPath }],
    });
    const emptyRangeRes = await fetch(`http://127.0.0.1:${port}/d/${emptyShare.token}/0`, {
      headers: { Range: 'bytes=0-' },
    });
    assert.equal(emptyRangeRes.status, 416);

    // Verify waitForDecision timeout marks incoming offer as expired
    const timedOffer = receiver.createIncomingOffer({
      offerId: 'expire-test',
      sender: { name: 'Peer', ip: '127.0.0.1' },
      files: [{ name: 'a.txt', size: 10 }],
    });
    const timedStatus = await receiver.waitForDecision(timedOffer.id, 30);
    assert.equal(timedStatus, 'expired');
    assert.equal(receiver.incomingOffers.get(timedOffer.id).status, 'expired');

    // Verify collision-safe naming and preserving existing file on cancel
    const existingFile = path.join(receiverDir, 'doc.txt');
    await fsp.writeFile(existingFile, 'ORIGINAL_CONTENT');

    const dupOffer = receiver.createIncomingOffer({
      offerId: 'collision-1',
      sender: { name: 'Peer', ip: '127.0.0.1' },
      files: [{ name: 'doc.txt', relativePath: 'doc.txt', size: 11 }],
    });
    receiver.respondToOffer(dupOffer.id, true);
    const { Readable } = await import('node:stream');
    const savedDup = await receiver.receiveFileStream(dupOffer.id, 0, Readable.from(['NEW_CONTENT']));
    assert.equal(savedDup.name, 'doc (1).txt');
    assert.equal(await fsp.readFile(existingFile, 'utf8'), 'ORIGINAL_CONTENT');
    assert.equal(await fsp.readFile(path.join(receiverDir, 'doc (1).txt'), 'utf8'), 'NEW_CONTENT');

    // Cancel mid-transfer with same filename must NOT delete existingFile
    const cancelOffer = receiver.createIncomingOffer({
      offerId: 'collision-cancel',
      sender: { name: 'Peer', ip: '127.0.0.1' },
      files: [{ name: 'doc.txt', relativePath: 'doc.txt', size: 100 }],
    });
    receiver.respondToOffer(cancelOffer.id, true);
    const slowStream = new Readable({
      read() {
        this.push(Buffer.from('partial'));
        setTimeout(() => receiver.cancelIncoming(cancelOffer.id, 'receiver'), 10);
      },
    });
    await assert.rejects(() => receiver.receiveFileStream(cancelOffer.id, 0, slowStream), /canceled/i);
    assert.equal(await fsp.readFile(existingFile, 'utf8'), 'ORIGINAL_CONTENT');

    // Verify init() cleans orphaned .partab-shares and .part files
    const orphanShareDir = path.join(receiverDir, '.partab-shares', 'stale123');
    const orphanPart = path.join(receiverDir, 'doc.txt.partab-deadbeef.part');
    await fsp.mkdir(orphanShareDir, { recursive: true });
    await fsp.writeFile(path.join(orphanShareDir, 'x.bin'), '123');
    await fsp.writeFile(orphanPart, '456');
    await receiver.init();
    await assert.rejects(fsp.stat(path.join(receiverDir, '.partab-shares')));
    await assert.rejects(fsp.stat(orphanPart));

    // Verify clearCompletedHistory removes ended records while keeping active ones
    const activeOffer = receiver.createIncomingOffer({
      offerId: 'still-pending',
      sender: { name: 'Peer', ip: '127.0.0.1' },
      files: [{ name: 'p.txt', size: 5 }],
    });
    receiver.clearCompletedHistory();
    assert.equal(receiver.incomingOffers.has(activeOffer.id), true);
    assert.equal(receiver.incomingOffers.has('collision-1'), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});
