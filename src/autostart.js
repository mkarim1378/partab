import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sea from 'node:sea';

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const VALUE_NAME = 'Partab';
export const MAC_LAUNCH_AGENT_LABEL = 'ir.partab.app';

function reg(args) {
  return new Promise((resolve) => {
    execFile('reg.exe', args, { windowsHide: true }, (error, stdout) => {
      resolve({ ok: !error, stdout: stdout || '' });
    });
  });
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function isMacAppBundle(execPath = process.execPath) {
  return /(?:^|[\\/])[^\\/]+\.app[\\/]Contents[\\/]MacOS[\\/]/i.test(execPath);
}

export function getMacLaunchAgentPath(homedir = os.homedir()) {
  return path.join(homedir, 'Library', 'LaunchAgents', `${MAC_LAUNCH_AGENT_LABEL}.plist`);
}

export function buildMacLaunchAgentPlist(execPath) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>Label</key>',
    `  <string>${MAC_LAUNCH_AGENT_LABEL}</string>`,
    '  <key>ProgramArguments</key>',
    '  <array>',
    `    <string>${escapeXml(execPath)}</string>`,
    '  </array>',
    '  <key>RunAtLoad</key>',
    '  <true/>',
    '  <key>ProcessType</key>',
    '  <string>Interactive</string>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

/**
 * Autostart applies to standalone Windows SEA builds and macOS SEA / .app bundle builds.
 */
export function isAutostartSupported({
  platform = process.platform,
  isSea = sea.isSea(),
  execPath = process.execPath,
} = {}) {
  if (platform === 'win32') return isSea;
  if (platform === 'darwin') return isSea || isMacAppBundle(execPath);
  return false;
}

function commandLine(execPath = process.execPath) {
  return `"${execPath}"`;
}

/**
 * Add or remove the current user's "run at login" entry for Partab.
 * On Windows updates HKCU Run registry; on macOS manages a LaunchAgent plist.
 */
export async function setAutostart(enabled, {
  platform = process.platform,
  isSea = sea.isSea(),
  execPath = process.execPath,
  homedir = os.homedir(),
  regFn = reg,
  fsOps = fs,
} = {}) {
  if (!isAutostartSupported({ platform, isSea, execPath })) return false;

  if (platform === 'darwin') {
    const plistPath = getMacLaunchAgentPath(homedir);
    try {
      if (enabled) {
        fsOps.mkdirSync(path.dirname(plistPath), { recursive: true });
        fsOps.writeFileSync(plistPath, buildMacLaunchAgentPlist(execPath), 'utf8');
      } else {
        fsOps.rmSync(plistPath, { force: true });
      }
      return true;
    } catch {
      return false;
    }
  }

  if (enabled) {
    const res = await regFn(['add', RUN_KEY, '/v', VALUE_NAME, '/t', 'REG_SZ', '/d', commandLine(execPath), '/f']);
    return res.ok;
  }
  await regFn(['delete', RUN_KEY, '/v', VALUE_NAME, '/f']);
  return true;
}
