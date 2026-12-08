import { execFile } from 'node:child_process';
import sea from 'node:sea';

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const VALUE_NAME = 'Partab';

function reg(args) {
  return new Promise((resolve) => {
    execFile('reg.exe', args, { windowsHide: true }, (error, stdout) => {
      resolve({ ok: !error, stdout: stdout || '' });
    });
  });
}

/**
 * Autostart only applies to the standalone exe on Windows (a dev `node src/index.js` run has no stable path).
 */
export function isAutostartSupported() {
  return process.platform === 'win32' && sea.isSea();
}

function commandLine() {
  return `"${process.execPath}" --no-open`;
}

/**
 * Add or remove the current user's "run at Windows login" entry for this exe.
 * Re-writes the entry when enabled so it follows the exe if it was moved.
 */
export async function setAutostart(enabled) {
  if (!isAutostartSupported()) return false;
  if (enabled) {
    const res = await reg(['add', RUN_KEY, '/v', VALUE_NAME, '/t', 'REG_SZ', '/d', commandLine(), '/f']);
    return res.ok;
  }
  await reg(['delete', RUN_KEY, '/v', VALUE_NAME, '/f']);
  return true;
}
