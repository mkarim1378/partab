import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sea from 'node:sea';
import { format } from 'node:util';
import { isAutostartSupported, isMacAppBundle, setAutostart } from './autostart.js';
import { loadConfig } from './config.js';
import { PeerDiscovery } from './discovery.js';
import { ensureWindowsFirewall } from './firewall.js';
import { getPrimaryLanIp } from './network.js';
import { createPartabServer } from './server.js';
import { getConfigDir, SettingsStore } from './settings.js';
import { requestJson, TransferManager } from './transfer.js';
import { openAppWindow } from './window.js';

/**
 * Mirror console output into <configDir>/partab.log; rotates previous log so crash logs survive.
 */
function setupLogFile(configDir) {
  try {
    fs.mkdirSync(configDir, { recursive: true });
    const logPath = path.join(configDir, 'partab.log');
    const prevPath = path.join(configDir, 'partab.prev.log');
    try {
      if (fs.existsSync(logPath)) {
        fs.renameSync(logPath, prevPath);
      }
    } catch {
      // Ignore rotation failure if locked.
    }
    const stream = fs.createWriteStream(logPath, { flags: 'w' });
    for (const level of ['log', 'warn', 'error']) {
      const original = console[level].bind(console);
      console[level] = (...args) => {
        stream.write(`[${new Date().toISOString()}] ${level.toUpperCase()} ${format(...args)}\n`);
        try {
          original(...args);
        } catch {
          // No console attached.
        }
      };
    }
  } catch {
    // Logging is best effort.
  }
}

function showStartupErrorDialog(err, configDir) {
  const isStandalone = sea.isSea() || isMacAppBundle();
  if (!isStandalone) return;

  let detail = err?.message || String(err);
  if (err?.code === 'EADDRINUSE') {
    detail = 'پورت مورد نیاز پرتاب (41235 یا 41234) هم‌اکنون توسط برنامه دیگری اشغال است.';
  } else if (err?.code === 'EACCES') {
    detail = 'دسترسی برای باز کردن پورت شبکه وجود ندارد.';
  }
  const logPath = path.join(configDir, 'partab.log');
  const fullMessage = `امکان اجرای پرتاب وجود ندارد:\n\n${detail}\n\nفایل لاگ:\n${logPath}`;

  if (process.platform === 'win32') {
    const script = `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show(${JSON.stringify(
      fullMessage
    )}, 'Partab', 'OK', 'Error') | Out-Null`;
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    try {
      spawnSync('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
        windowsHide: true,
        timeout: 15000,
      });
    } catch {
      // Best effort notification.
    }
    return;
  }

  if (process.platform === 'darwin') {
    try {
      spawnSync(
        'osascript',
        ['-e', 'on run argv\ndisplay alert "Partab" message (item 1 of argv) as critical\nend run', fullMessage],
        { timeout: 15000 }
      );
    } catch {
      // Best effort notification.
    }
  }
}

async function main() {
  const configDir = getConfigDir();
  const config = loadConfig();
  const settings = new SettingsStore(configDir);
  const localUrl = `http://localhost:${config.httpPort}`;

  // Saved name (set from the UI) beats the hostname default; PARTAB_NAME still overrides both.
  if (!process.env.PARTAB_NAME && settings.get('name')) {
    config.displayName = settings.get('name');
  }

  // Already running (e.g. started at login)? Just bring up its UI instead of failing on the port.
  const existing = await requestJson(`${localUrl}/api/info`, { timeoutMs: 1500 }).catch(() => null);
  const isPartabInstance = existing?.app === 'partab'
    || Boolean(existing?.id && existing?.hostname && Number(existing?.port) === config.httpPort);
  if (isPartabInstance) {
    console.log('Partab is already running; opening its window.');
    if (!config.noOpen) openAppWindow(localUrl, { configDir });
    return;
  }

  // After the single-instance check, so a second launch can't truncate the running instance's log.
  setupLogFile(configDir);
  process.on('uncaughtException', (err) => {
    console.error('Uncaught exception:', err);
    process.exit(1);
  });

  // Run at Windows login: on by default for the exe, switchable from the UI.
  if (isAutostartSupported()) {
    const enabled = settings.get('autostart') !== false;
    if (settings.get('autostart') === undefined) settings.update({ autostart: true });
    await setAutostart(enabled);
  }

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

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('Shutting down.');
    await discovery.stop().catch(() => {});
    await transfers.cleanup().catch(() => {});
    server.close(() => process.exit(0));
    server.closeAllConnections?.();
    setTimeout(() => process.exit(0), 2000).unref();
  };

  const server = createPartabServer({ config, discovery, transfers, firewallState, settings, onShutdown: shutdown });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.httpPort, '0.0.0.0', resolve);
  });

  await discovery.start();

  const lanIp = getPrimaryLanIp();
  console.log('');
  console.log('  🚀 Partab is running!');
  console.log(`  Name       : ${discovery.name} (${os.hostname()})`);
  console.log(`  Local UI   : ${localUrl}`);
  console.log(`  LAN Address: http://${lanIp}:${config.httpPort}`);
  console.log(`  Downloads  : ${config.downloadDir}`);
  console.log(`  Settings   : ${configDir}`);
  console.log('');

  if (!config.noOpen) {
    openAppWindow(localUrl, { configDir });
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start Partab:', err);
  showStartupErrorDialog(err, getConfigDir());
  process.exit(1);
});
