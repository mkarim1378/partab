import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PeerDiscovery } from '../src/discovery.js';
import { createPartabServer, isLocalRequest } from '../src/server.js';
import { SettingsStore } from '../src/settings.js';
import { TransferManager } from '../src/transfer.js';

async function startTestInstance(name, downloadDir, { settings = null } = {}) {
  const discovery = new PeerDiscovery({
    name,
    httpPort: 0,
    discoveryPort: 0,
    heartbeatMs: 60000,
    peerTtlMs: 60000,
    bindAddress: '127.0.0.1',
  });
  const transfers = new TransferManager({ downloadDir });
  await transfers.init();

  const config = { httpPort: 0, discoveryPort: 0, displayName: name, downloadDir };
  const server = createPartabServer({ config, discovery, transfers, settings });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  config.httpPort = port;
  discovery.httpPort = port;

  return {
    port,
    discovery,
    transfers,
    server,
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('Partab server serves UI, proxies P2P offer/upload, and serves/cleans shares', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'partab-server-'));
  const instA = await startTestInstance('NodeA', path.join(tmpRoot, 'a'));
  const instB = await startTestInstance('NodeB', path.join(tmpRoot, 'b'));

  try {
    // 1. UI serves properly without manual IP form
    const uiRes = await fetch(`http://127.0.0.1:${instA.port}/`);
    assert.equal(uiRes.status, 200);
    const html = await uiRes.text();
    assert.match(html, /پرتاب/);
    assert.doesNotMatch(html, /manualPeerForm|manualIpInput/);
    assert.match(html, /nameModal/);

    // 2. Manual peer endpoint is removed
    const manualRes = await fetch(`http://127.0.0.1:${instA.port}/api/peers/manual`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip: '127.0.0.1', port: instB.port }),
    });
    assert.equal(manualRes.status, 404);

    // 3. Proxy offer + accept + proxy upload
    const payload = crypto.randomBytes(256 * 1024);
    const offerRes = await fetch(`http://127.0.0.1:${instA.port}/api/peers/send-offer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        peerIp: '127.0.0.1',
        peerPort: instB.port,
        files: [{ name: 'doc.bin', relativePath: 'team/doc.bin', size: payload.length }],
      }),
    });
    const offer = await offerRes.json();
    assert.equal(offerRes.status, 200);

    const waitPromise = fetch(
      `http://127.0.0.1:${instA.port}/api/peers/wait-offer?peerIp=127.0.0.1&peerPort=${instB.port}&offerId=${offer.offerId}&transferId=${offer.transferId}`
    ).then((r) => r.json());

    const acceptRes = await fetch(`http://127.0.0.1:${instB.port}/api/offers/${offer.offerId}/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accepted: true }),
    });
    assert.equal(acceptRes.status, 200);

    const decision = await waitPromise;
    assert.equal(decision.status, 'accepted');

    const upRes = await fetch(
      `http://127.0.0.1:${instA.port}/api/peers/proxy-upload?peerIp=127.0.0.1&peerPort=${instB.port}&offerId=${offer.offerId}&transferId=${offer.transferId}&fileIndex=0`,
      { method: 'POST', body: payload }
    );
    assert.equal(upRes.status, 200);

    const saved = await fsp.readFile(path.join(tmpRoot, 'b', 'team', 'doc.bin'));
    assert.deepEqual(saved, payload);

    // 3b. Receiver can save the received file from its own UI
    const recvRes = await fetch(`http://127.0.0.1:${instB.port}/api/received/${offer.offerId}/0`);
    assert.equal(recvRes.status, 200);
    assert.match(recvRes.headers.get('content-disposition'), /attachment; filename\*=UTF-8''doc\.bin/);
    assert.deepEqual(Buffer.from(await recvRes.arrayBuffer()), payload);

    const missingRes = await fetch(`http://127.0.0.1:${instB.port}/api/received/${offer.offerId}/5`);
    assert.equal(missingRes.status, 404);

    // 4. Share creation, staging, download page, file download, and deletion
    const shareRes = await fetch(`http://127.0.0.1:${instA.port}/api/shares`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: [{ name: 'share.bin', relativePath: 'share.bin', size: payload.length }] }),
    });
    const share = await shareRes.json();
    assert.equal(shareRes.status, 200);

    const stageRes = await fetch(`http://127.0.0.1:${instA.port}/api/shares/${share.token}/files/0`, {
      method: 'POST',
      body: payload,
    });
    assert.equal(stageRes.status, 200);

    const dlPage = await fetch(`http://127.0.0.1:${instA.port}/d/${share.token}`);
    assert.equal(dlPage.status, 200);

    const dlFile = await fetch(`http://127.0.0.1:${instA.port}/d/${share.token}/0`);
    assert.equal(dlFile.status, 200);
    assert.deepEqual(Buffer.from(await dlFile.arrayBuffer()), payload);

    // 4b. Multi-file share page & streaming ZIP archive
    const share2Res = await fetch(`http://127.0.0.1:${instA.port}/api/shares`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        files: [
          { name: 'one.txt', relativePath: 'dir/one.txt', size: 5 },
          { name: 'two.txt', relativePath: 'dir/two.txt', size: 6 },
        ],
      }),
    });
    const share2 = await share2Res.json();
    await fetch(`http://127.0.0.1:${instA.port}/api/shares/${share2.token}/files/0`, { method: 'POST', body: 'hello' });
    await fetch(`http://127.0.0.1:${instA.port}/api/shares/${share2.token}/files/1`, { method: 'POST', body: 'world!' });
    const dlPage2 = await fetch(`http://127.0.0.1:${instA.port}/d/${share2.token}`);
    assert.match(await dlPage2.text(), /\/zip/);

    const zipRes = await fetch(`http://127.0.0.1:${instA.port}/d/${share2.token}/zip`);
    assert.equal(zipRes.status, 200);
    assert.equal(zipRes.headers.get('content-type'), 'application/zip');
    const zipBuf = Buffer.from(await zipRes.arrayBuffer());
    assert.equal(zipBuf.subarray(0, 4).toString('hex'), '504b0304'); // PK\x03\x04
    assert.ok(zipBuf.includes(Buffer.from('dir/one.txt')));
    assert.ok(zipBuf.includes(Buffer.from('hello')));
    assert.ok(zipBuf.includes(Buffer.from('world!')));
    assert.ok(zipBuf.includes(Buffer.from([0x50, 0x4b, 0x01, 0x02]))); // Central Directory
    assert.ok(zipBuf.includes(Buffer.from([0x50, 0x4b, 0x05, 0x06]))); // EOCD
    await fetch(`http://127.0.0.1:${instA.port}/api/shares/${share2.token}`, { method: 'DELETE' });

    // 4c. Clear history clears completed transfers
    assert.ok(instA.transfers.outgoingTransfers.size > 0);
    const clearRes = await fetch(`http://127.0.0.1:${instA.port}/api/transfers/clear-history`, { method: 'POST' });
    assert.equal(clearRes.status, 200);
    assert.equal(instA.transfers.outgoingTransfers.size, 0);

    // 4d. Offline QR SVG generator script serves and renders valid SVG
    const qrJsRes = await fetch(`http://127.0.0.1:${instA.port}/qr.js`);
    assert.equal(qrJsRes.status, 200);
    const qrSource = await qrJsRes.text();
    const qrCtx = { TextEncoder };
    new Function('globalThis', qrSource)(qrCtx);
    const qrSvg = qrCtx.renderPartabQrSvg('http://192.168.1.25:41235/d/abcd1234');
    assert.match(qrSvg, /^<svg /);
    assert.match(qrSvg, /<\/svg>$/);

    const delRes = await fetch(`http://127.0.0.1:${instA.port}/api/shares/${share.token}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
  } finally {
    await instA.stop();
    await instB.stop();
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('isLocalRequest allows only this machine', () => {
  const own = ['192.168.1.10'];
  assert.equal(isLocalRequest('127.0.0.1', own), true);
  assert.equal(isLocalRequest('::1', own), true);
  assert.equal(isLocalRequest('::ffff:127.0.0.1', own), true);
  assert.equal(isLocalRequest('::ffff:192.168.1.10', own), true);
  assert.equal(isLocalRequest('192.168.1.11', own), false);
  assert.equal(isLocalRequest('', own), false);
  assert.equal(isLocalRequest(undefined, own), false);
});

async function offerAndAccept(instA, instB, files, { accept = true } = {}) {
  const offerRes = await fetch(`http://127.0.0.1:${instA.port}/api/peers/send-offer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ peerIp: '127.0.0.1', peerPort: instB.port, files }),
  });
  const offer = await offerRes.json();
  const wait = fetch(
    `http://127.0.0.1:${instA.port}/api/peers/wait-offer?peerIp=127.0.0.1&peerPort=${instB.port}&offerId=${offer.offerId}&transferId=${offer.transferId}`
  ).then((r) => r.json());
  if (accept) {
    await fetch(`http://127.0.0.1:${instB.port}/api/offers/${offer.offerId}/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accepted: true }),
    });
  }
  return { offer, wait };
}

test('receiver can cancel mid-transfer; sender sees it and the partial file is removed', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'partab-cancel-'));
  const instA = await startTestInstance('Sender', path.join(tmpRoot, 'a'));
  const instB = await startTestInstance('Receiver', path.join(tmpRoot, 'b'));
  try {
    const size = 8 * 1024 * 1024;
    const { offer, wait } = await offerAndAccept(instA, instB, [{ name: 'big.bin', relativePath: 'big.bin', size }]);
    assert.equal((await wait).status, 'accepted');

    // Receiver name comes back to the sender.
    assert.equal(instA.transfers.outgoingTransfers.get(offer.transferId).peer.name, 'Receiver');
    assert.equal(instB.transfers.incomingOffers.get(offer.offerId).sender.name, 'Sender');

    // Slow upload: one chunk now, the rest never arrives before the cancel.
    let pushMore;
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(64 * 1024));
        pushMore = () => controller.close();
      },
    });
    const upload = fetch(
      `http://127.0.0.1:${instA.port}/api/peers/proxy-upload?peerIp=127.0.0.1&peerPort=${instB.port}&offerId=${offer.offerId}&transferId=${offer.transferId}&fileIndex=0`,
      { method: 'POST', body, duplex: 'half', headers: { 'Content-Length': String(size) } }
    ).catch((err) => ({ status: 'network-error', err }));

    // Wait until the receiver is actually writing.
    for (let i = 0; i < 50 && instB.transfers.incomingOffers.get(offer.offerId).status !== 'transferring'; i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(instB.transfers.incomingOffers.get(offer.offerId).status, 'transferring');

    const cancelRes = await fetch(`http://127.0.0.1:${instB.port}/api/offers/${offer.offerId}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(cancelRes.status, 200);
    const upRes = await upload;
    pushMore();
    assert.notEqual(upRes.status, 200);

    const incoming = instB.transfers.incomingOffers.get(offer.offerId);
    assert.equal(incoming.status, 'canceled');
    assert.equal(incoming.canceledBy, 'receiver');
    const outgoing = instA.transfers.outgoingTransfers.get(offer.transferId);
    assert.equal(outgoing.status, 'canceled');
    assert.equal(outgoing.canceledBy, 'receiver');

    await new Promise((r) => setTimeout(r, 100));
    await assert.rejects(fsp.stat(path.join(tmpRoot, 'b', 'big.bin')));
  } finally {
    await instA.stop();
    await instB.stop();
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('sender can cancel mid-transfer; receiver sees it and the partial file is removed', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'partab-cancel3-'));
  const instA = await startTestInstance('Sender', path.join(tmpRoot, 'a'));
  const instB = await startTestInstance('Receiver', path.join(tmpRoot, 'b'));
  try {
    const size = 8 * 1024 * 1024;
    const { offer, wait } = await offerAndAccept(instA, instB, [{ name: 'big.bin', relativePath: 'big.bin', size }]);
    assert.equal((await wait).status, 'accepted');

    // Receiver name comes back to the sender.
    assert.equal(instA.transfers.outgoingTransfers.get(offer.transferId).peer.name, 'Receiver');
    assert.equal(instB.transfers.incomingOffers.get(offer.offerId).sender.name, 'Sender');

    // Slow upload: one chunk now, the rest never arrives before the cancel.
    let pushMore;
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(64 * 1024));
        pushMore = () => controller.close();
      },
    });
    const upload = fetch(
      `http://127.0.0.1:${instA.port}/api/peers/proxy-upload?peerIp=127.0.0.1&peerPort=${instB.port}&offerId=${offer.offerId}&transferId=${offer.transferId}&fileIndex=0`,
      { method: 'POST', body, duplex: 'half', headers: { 'Content-Length': String(size) } }
    ).catch((err) => ({ status: 'network-error', err }));

    // Wait until the receiver is actually writing.
    for (let i = 0; i < 50 && instB.transfers.incomingOffers.get(offer.offerId).status !== 'transferring'; i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(instB.transfers.incomingOffers.get(offer.offerId).status, 'transferring');

    const cancelRes = await fetch(`http://127.0.0.1:${instA.port}/api/transfers/${offer.transferId}/cancel`, { method: 'POST' });
    assert.equal(cancelRes.status, 200);
    const upRes = await upload;
    pushMore();
    assert.notEqual(upRes.status, 200);

    const incoming = instB.transfers.incomingOffers.get(offer.offerId);
    assert.equal(incoming.status, 'canceled');
    assert.equal(incoming.canceledBy, 'sender');
    const outgoing = instA.transfers.outgoingTransfers.get(offer.transferId);
    assert.equal(outgoing.status, 'canceled');
    assert.equal(outgoing.canceledBy, 'sender');

    await new Promise((r) => setTimeout(r, 100));
    await assert.rejects(fsp.stat(path.join(tmpRoot, 'b', 'big.bin')));
  } finally {
    await instA.stop();
    await instB.stop();
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('sender can cancel while waiting for acceptance', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'partab-cancel2-'));
  const instA = await startTestInstance('Sender', path.join(tmpRoot, 'a'));
  const instB = await startTestInstance('Receiver', path.join(tmpRoot, 'b'));
  try {
    const { offer, wait } = await offerAndAccept(instA, instB, [{ name: 'x.txt', relativePath: 'x.txt', size: 3 }], {
      accept: false,
    });
    const res = await fetch(`http://127.0.0.1:${instA.port}/api/transfers/${offer.transferId}/cancel`, { method: 'POST' });
    assert.equal(res.status, 200);
    assert.equal((await wait).status, 'canceled');
    assert.equal(instA.transfers.outgoingTransfers.get(offer.transferId).canceledBy, 'sender');
    const incoming = instB.transfers.incomingOffers.get(offer.offerId);
    assert.equal(incoming.status, 'canceled');
    assert.equal(incoming.canceledBy, 'sender');

    // A canceled offer can no longer be accepted or uploaded to.
    const up = await fetch(`http://127.0.0.1:${instB.port}/api/upload/${offer.offerId}/0`, { method: 'POST', body: 'abc' });
    assert.equal(up.status, 500);
  } finally {
    await instA.stop();
    await instB.stop();
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('needsName is true until a valid name is saved via /api/settings', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'partab-name-'));
  const settings = new SettingsStore(path.join(tmpRoot, 'cfg'));
  const inst = await startTestInstance('DefaultHost', path.join(tmpRoot, 'dl'), { settings });
  const prevEnv = process.env.PARTAB_NAME;
  delete process.env.PARTAB_NAME;

  try {
    const initialState = await fetch(`http://127.0.0.1:${inst.port}/api/state`).then((r) => r.json());
    assert.equal(initialState.self.needsName, true);

    const badRes = await fetch(`http://127.0.0.1:${inst.port}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '   ' }),
    });
    assert.equal(badRes.status, 400);

    const okRes = await fetch(`http://127.0.0.1:${inst.port}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'سیستم سارا' }),
    });
    assert.equal(okRes.status, 200);

    const nextState = await fetch(`http://127.0.0.1:${inst.port}/api/state`).then((r) => r.json());
    assert.equal(nextState.self.needsName, false);
    assert.equal(nextState.self.name, 'سیستم سارا');
    assert.equal(settings.get('name'), 'سیستم سارا');
  } finally {
    if (prevEnv !== undefined) process.env.PARTAB_NAME = prevEnv;
    await inst.stop();
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('non-local LAN requests are blocked from local-only management routes', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'partab-acl-'));
  const inst = await startTestInstance('Receiver', path.join(tmpRoot, 'dl'));
  const { Readable } = await import('node:stream');

  async function invokeAsRemote(method, urlPath, remoteAddress = '10.99.88.77') {
    const req = Readable.from([]);
    req.method = method;
    req.url = urlPath;
    req.headers = { host: '127.0.0.1' };
    req.socket = { remoteAddress };

    return new Promise((resolve) => {
      let status = 200;
      const chunks = [];
      const res = {
        headersSent: false,
        writeHead(code) {
          status = code;
          this.headersSent = true;
        },
        end(data) {
          if (data) chunks.push(Buffer.from(data));
          resolve({ status, body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') });
        },
        destroy() {
          resolve({ status, body: {} });
        },
      };
      inst.server.emit('request', req, res);
    });
  }

  try {
    for (const [method, route] of [
      ['POST', '/api/offers/fake-id/respond'],
      ['POST', '/api/firewall/fix'],
      ['POST', '/api/peers/send-offer'],
      ['GET', '/api/peers/wait-offer?peerIp=1.2.3.4&peerPort=41235&offerId=x'],
      ['POST', '/api/peers/proxy-upload?peerIp=1.2.3.4&peerPort=41235&offerId=x&fileIndex=0'],
      ['POST', '/api/shares'],
      ['POST', '/api/shares/abc/files/0'],
      ['DELETE', '/api/shares/abc'],
      ['POST', '/api/transfers/clear-history'],
      ['POST', '/api/open-downloads'],
    ]) {
      const res = await invokeAsRemote(method, route);
      assert.equal(res.status, 403, `${method} ${route} must reject non-local IP`);
    }
  } finally {
    await inst.stop();
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('offer validation rejects empty files, duplicate offerId, and re-uploading completed file', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'partab-offer-val-'));
  const inst = await startTestInstance('Receiver', path.join(tmpRoot, 'dl'));
  try {
    const emptyRes = await fetch(`http://127.0.0.1:${inst.port}/api/offers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: [] }),
    });
    assert.equal(emptyRes.status, 400);

    const okRes = await fetch(`http://127.0.0.1:${inst.port}/api/offers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ offerId: 'dup-1', files: [{ name: 'a.txt', size: 3 }] }),
    });
    assert.equal(okRes.status, 200);

    const dupRes = await fetch(`http://127.0.0.1:${inst.port}/api/offers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ offerId: 'dup-1', files: [{ name: 'b.txt', size: 3 }] }),
    });
    assert.equal(dupRes.status, 409);

    await fetch(`http://127.0.0.1:${inst.port}/api/offers/dup-1/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accepted: true }),
    });

    const firstUp = await fetch(`http://127.0.0.1:${inst.port}/api/upload/dup-1/0`, {
      method: 'POST',
      body: 'abc',
    });
    assert.equal(firstUp.status, 200);

    const secondUp = await fetch(`http://127.0.0.1:${inst.port}/api/upload/dup-1/0`, {
      method: 'POST',
      body: 'xyz',
    });
    assert.equal(secondUp.status, 409);
  } finally {
    await inst.stop();
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('wait-offer and proxy-upload failures mark outgoing transfer as failed instead of stuck', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'partab-fail-state-'));
  const instA = await startTestInstance('Sender', path.join(tmpRoot, 'a'));
  const instB = await startTestInstance('Receiver', path.join(tmpRoot, 'b'));
  try {
    // 1. Peer closes before wait-offer finishes -> outgoing transfer becomes failed
    const offer1Res = await fetch(`http://127.0.0.1:${instA.port}/api/peers/send-offer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        peerIp: '127.0.0.1',
        peerPort: instB.port,
        files: [{ name: 'f.txt', relativePath: 'f.txt', size: 3 }],
      }),
    });
    const offer1 = await offer1Res.json();

    const waitPromise = fetch(
      `http://127.0.0.1:${instA.port}/api/peers/wait-offer?peerIp=127.0.0.1&peerPort=${instB.port}&offerId=${offer1.offerId}&transferId=${offer1.transferId}`
    );
    await new Promise((r) => setTimeout(r, 40));
    instB.server.closeAllConnections?.();
    await instB.stop();

    const waitRes = await waitPromise;
    assert.equal(waitRes.status, 502);
    assert.equal(instA.transfers.outgoingTransfers.get(offer1.transferId).status, 'failed');

    // 2. Proxy upload fails upstream -> outgoing transfer becomes failed
    const instC = await startTestInstance('Receiver2', path.join(tmpRoot, 'c'));
    try {
      const { offer, wait } = await offerAndAccept(instA, instC, [{ name: 'g.txt', relativePath: 'g.txt', size: 3 }]);
      assert.equal((await wait).status, 'accepted');
      // Invalid fileIndex 99 triggers upstream 500
      const upFail = await fetch(
        `http://127.0.0.1:${instA.port}/api/peers/proxy-upload?peerIp=127.0.0.1&peerPort=${instC.port}&offerId=${offer.offerId}&transferId=${offer.transferId}&fileIndex=99`,
        { method: 'POST', body: 'abc' }
      );
      assert.equal(upFail.status, 502);
      assert.equal(instA.transfers.outgoingTransfers.get(offer.transferId).status, 'failed');
    } finally {
      await instC.stop();
    }
  } finally {
    await instA.stop();
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('default settings auto-accept incoming offers and expose needsConfirmChoice until answered', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'partab-autoaccept-'));
  const settingsB = new SettingsStore(path.join(tmpRoot, 'cfg-b'));
  const instA = await startTestInstance('Sender', path.join(tmpRoot, 'a'));
  const instB = await startTestInstance('Receiver', path.join(tmpRoot, 'b'), { settings: settingsB });

  try {
    const initialState = await fetch(`http://127.0.0.1:${instB.port}/api/state`).then((r) => r.json());
    assert.equal(initialState.self.requireConfirm, false);
    assert.equal(initialState.self.needsConfirmChoice, true);

    const payload = Buffer.from('auto-accepted-content');
    const offer1Res = await fetch(`http://127.0.0.1:${instA.port}/api/peers/send-offer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        peerIp: '127.0.0.1',
        peerPort: instB.port,
        files: [{ name: 'auto.txt', relativePath: 'auto.txt', size: payload.length }],
      }),
    });
    const offer1 = await offer1Res.json();
    assert.equal(offer1Res.status, 200);

    const wait1 = await fetch(
      `http://127.0.0.1:${instA.port}/api/peers/wait-offer?peerIp=127.0.0.1&peerPort=${instB.port}&offerId=${offer1.offerId}&transferId=${offer1.transferId}`
    ).then((r) => r.json());
    assert.equal(wait1.status, 'accepted');

    const up1 = await fetch(
      `http://127.0.0.1:${instA.port}/api/peers/proxy-upload?peerIp=127.0.0.1&peerPort=${instB.port}&offerId=${offer1.offerId}&transferId=${offer1.transferId}&fileIndex=0`,
      { method: 'POST', body: payload }
    );
    assert.equal(up1.status, 200);
    assert.equal(await fsp.readFile(path.join(tmpRoot, 'b', 'auto.txt'), 'utf8'), 'auto-accepted-content');

    // Enabling requireConfirm via /api/settings switches back to manual confirmation
    const setRes = await fetch(`http://127.0.0.1:${instB.port}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requireConfirm: true, confirmPromptAnswered: true }),
    });
    assert.equal(setRes.status, 200);

    const updatedState = await fetch(`http://127.0.0.1:${instB.port}/api/state`).then((r) => r.json());
    assert.equal(updatedState.self.requireConfirm, true);
    assert.equal(updatedState.self.needsConfirmChoice, false);

    const offer2Res = await fetch(`http://127.0.0.1:${instA.port}/api/peers/send-offer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        peerIp: '127.0.0.1',
        peerPort: instB.port,
        files: [{ name: 'manual.txt', relativePath: 'manual.txt', size: 3 }],
      }),
    });
    const offer2 = await offer2Res.json();
    assert.equal(instB.transfers.incomingOffers.get(offer2.offerId).status, 'pending');
  } finally {
    await instA.stop();
    await instB.stop();
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});
