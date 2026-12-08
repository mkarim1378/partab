import { exec } from 'node:child_process';
import { loadConfig } from './config.js';
import { PeerDiscovery } from './discovery.js';
import { ensureWindowsFirewall } from './firewall.js';
import { getPrimaryLanIp } from './network.js';
import { createPartabServer } from './server.js';
import { TransferManager } from './transfer.js';

function openBrowser(url) {
  const cmd = process.platform === 'win32'
    ? `start "" "${url}"`
    : process.platform === 'darwin'
      ? `open "${url}"`
      : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

async function main() {
  const config = loadConfig();
  const firewallState = { ok: true };

  if (process.platform === 'win32' && !config.noFirewall) {
    try {
      const fw = await ensureWindowsFirewall({
        discoveryPort: config.discoveryPort,
        httpPort: config.httpPort,
      });
      firewallState.ok = fw.ok;
      if (fw.configuredNow) {
        console.log('  [OK] Windows Firewall ports opened automatically.');
      } else if (!fw.ok) {
        console.warn('  [!] Windows Firewall rules were not added. You can enable them from the web UI.');
      }
    } catch (err) {
      firewallState.ok = false;
      console.warn('  [!] Could not configure Windows Firewall automatically:', err.message);
    }
  }

  const discovery = new PeerDiscovery({
    name: config.displayName,
    httpPort: config.httpPort,
    discoveryPort: config.discoveryPort,
    heartbeatMs: config.heartbeatMs,
    peerTtlMs: config.peerTtlMs,
  });
  const transfers = new TransferManager({ downloadDir: config.downloadDir });
  await transfers.init();

  const server = createPartabServer({ config, discovery, transfers, firewallState });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.httpPort, '0.0.0.0', resolve);
  });

  await discovery.start();

  const lanIp = getPrimaryLanIp();
  const localUrl = `http://localhost:${config.httpPort}`;
  const lanUrl = `http://${lanIp}:${config.httpPort}`;

  console.log('');
  console.log('  🚀 Partab (پرتاب) is running!');
  console.log(`  Local UI   : ${localUrl}`);
  console.log(`  LAN Address: ${lanUrl}`);
  console.log(`  Downloads  : ${config.downloadDir}`);
  console.log('');

  if (!config.noOpen) {
    openBrowser(localUrl);
  }

  const shutdown = async () => {
    await discovery.stop();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start Partab:', err);
  process.exit(1);
});
