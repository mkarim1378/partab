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
