import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PeerDiscovery } from '../src/discovery.js';
import { createPartabServer, isLocalRequest } from '../src/server.js';
import { TransferManager } from '../src/transfer.js';

async function startTestInstance(name, downloadDir) {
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
  const server = createPartabServer({ config, discovery, transfers });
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
    // 1. UI serves properly
    const uiRes = await fetch(`http://127.0.0.1:${instA.port}/`);
    assert.equal(uiRes.status, 200);
    const html = await uiRes.text();
    assert.match(html, /پرتاب/);

    // 2. Manual peer add
    const manualRes = await fetch(`http://127.0.0.1:${instA.port}/api/peers/manual`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip: '127.0.0.1', port: instB.port }),
    });
    assert.equal(manualRes.status, 200);
    assert.equal(instA.discovery.getPeers().length, 1);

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
