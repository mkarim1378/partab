import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { DEFAULT_HTTP_PORT } from '../src/config.js';
import { PeerDiscovery } from '../src/discovery.js';
import { createPartabServer } from '../src/server.js';
import { TransferManager } from '../src/transfer.js';

const DEFAULT_SIZE_MB = 128;

/**
 * Create a readable stream of N bytes without allocating the whole buffer in memory.
 */
function createZeroPatternStream(totalBytes) {
  const chunk = crypto.randomBytes(1024 * 1024);
  let remaining = totalBytes;
  return new Readable({
    read() {
      if (remaining <= 0) {
        this.push(null);
        return;
      }
      const slice = remaining >= chunk.length ? chunk : chunk.subarray(0, remaining);
      remaining -= slice.length;
      this.push(slice);
    },
  });
}

async function main() {
  const targetIp = process.argv[2] || '127.0.0.1';
  const sizeMb = Number(process.argv[3]) || DEFAULT_SIZE_MB;
  const totalBytes = sizeMb * 1024 * 1024;
  const isLoopback = targetIp === '127.0.0.1' || targetIp === 'localhost';

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'partab-bench-'));
  const sender = new TransferManager({ downloadDir: path.join(tmpDir, 'sender') });
  await sender.init();

  let server = null;
  let receiver = null;
  let targetPort = DEFAULT_HTTP_PORT;

  try {
    if (isLoopback) {
      receiver = new TransferManager({ downloadDir: path.join(tmpDir, 'receiver') });
      await receiver.init();
      const discovery = new PeerDiscovery({
        name: 'BenchReceiver',
        httpPort: 0,
        discoveryPort: 0,
        bindAddress: '127.0.0.1',
      });
      server = createPartabServer({
        config: { httpPort: 0 },
        discovery,
        transfers: receiver,
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      targetPort = server.address().port;

      receiver.on('state', (snap) => {
        const pending = snap.incoming.find((o) => o.status === 'pending');
        if (pending) receiver.respondToOffer(pending.id, true);
      });
    } else {
      console.log(`Benchmarking live peer at ${targetIp}:${targetPort} (accept the incoming offer on target UI)...`);
    }

    const start = performance.now();
    const result = await sender.sendToPeer({
      peerIp: targetIp,
      peerPort: targetPort,
      senderName: 'PartabBench',
      files: [{ name: `bench-${sizeMb}mb.bin`, relativePath: `bench-${sizeMb}mb.bin`, size: totalBytes }],
      openStream: () => createZeroPatternStream(totalBytes),
    });
    const elapsedSec = (performance.now() - start) / 1000;
    const mbPerSec = sizeMb / elapsedSec;
    const mbps = (totalBytes * 8) / elapsedSec / 1_000_000;

    console.log('');
    console.log(`Status    : ${result.status}`);
    console.log(`Payload   : ${sizeMb} MiB`);
    console.log(`Elapsed   : ${elapsedSec.toFixed(2)} s`);
    console.log(`Throughput: ${mbPerSec.toFixed(1)} MB/s (${mbps.toFixed(0)} Mbps)`);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Benchmark failed:', err.message);
  process.exit(1);
});
