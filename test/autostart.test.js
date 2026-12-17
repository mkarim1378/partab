import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildMacLaunchAgentPlist,
  getMacLaunchAgentPath,
  isAutostartSupported,
  isMacAppBundle,
  setAutostart,
} from '../src/autostart.js';

test('isAutostartSupported detects Windows SEA and macOS SEA or .app bundle', () => {
  assert.equal(isAutostartSupported({ platform: 'win32', isSea: false }), false);
  assert.equal(isAutostartSupported({ platform: 'win32', isSea: true }), true);
  assert.equal(isAutostartSupported({ platform: 'linux', isSea: true }), false);
  assert.equal(isAutostartSupported({ platform: 'darwin', isSea: false, execPath: '/usr/local/bin/node' }), false);
  assert.equal(isAutostartSupported({ platform: 'darwin', isSea: true, execPath: '/usr/local/bin/partab' }), true);
  assert.equal(
    isAutostartSupported({ platform: 'darwin', isSea: false, execPath: '/Applications/Partab.app/Contents/MacOS/partab' }),
    true
  );
  assert.equal(isMacAppBundle('/Applications/Partab.app/Contents/MacOS/partab'), true);
});

test('buildMacLaunchAgentPlist escapes XML and includes execPath', () => {
  const plist = buildMacLaunchAgentPlist('/Applications/Partab & Friends.app/Contents/MacOS/partab');
  assert.match(plist, /<key>Label<\/key>\s*<string>ir\.partab\.app<\/string>/);
  assert.match(plist, /<string>\/Applications\/Partab &amp; Friends\.app\/Contents\/MacOS\/partab<\/string>/);
  assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>/);
});

test('setAutostart creates and removes LaunchAgent plist on darwin', async () => {
  const home = await fsp.mkdtemp(path.join(os.tmpdir(), 'partab-launchagent-'));
  try {
    const execPath = '/Applications/Partab.app/Contents/MacOS/partab';
    const plistPath = getMacLaunchAgentPath(home);

    const enabledOk = await setAutostart(true, {
      platform: 'darwin',
      isSea: true,
      execPath,
      homedir: home,
    });
    assert.equal(enabledOk, true);
    const written = await fsp.readFile(plistPath, 'utf8');
    assert.ok(written.includes(execPath));

    const disabledOk = await setAutostart(false, {
      platform: 'darwin',
      isSea: true,
      execPath,
      homedir: home,
    });
    assert.equal(disabledOk, true);
    await assert.rejects(() => fsp.access(plistPath));
  } finally {
    await fsp.rm(home, { recursive: true, force: true });
  }
});
