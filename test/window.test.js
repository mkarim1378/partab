import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { findChromiumAppBrowser, getWindowsBrowserCandidates, resolveNativeWindowHost } from '../src/window.js';

test('getWindowsBrowserCandidates resolves Chrome, Edge, and Brave paths', () => {
  const candidates = getWindowsBrowserCandidates({
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    LocalAppData: 'C:\\Users\\Test\\AppData\\Local',
  });
  assert.ok(candidates.chrome.includes('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'));
  assert.ok(candidates.edge.includes('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'));
  assert.ok(candidates.brave.includes('C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe'));
});

test('findChromiumAppBrowser respects preferred order and returns null when missing', () => {
  const chromeExe = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const edgeExe = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  const env = {
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
  };

  assert.equal(
    findChromiumAppBrowser({
      platform: 'win32',
      env,
      order: ['chrome', 'edge'],
      existsFn: (p) => p === chromeExe || p === edgeExe,
    }),
    chromeExe
  );

  assert.equal(
    findChromiumAppBrowser({
      platform: 'win32',
      env,
      order: ['edge', 'chrome'],
      existsFn: (p) => p === chromeExe || p === edgeExe,
    }),
    edgeExe
  );

  assert.equal(
    findChromiumAppBrowser({
      platform: 'win32',
      env,
      order: ['edge', 'chrome'],
      existsFn: () => false,
    }),
    null
  );
});

test('resolveNativeWindowHost prefers sibling binary and falls back to SEA extraction on win32', async () => {
  assert.equal(resolveNativeWindowHost({ platform: 'linux' }), null);

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'partab-winhost-'));
  try {
    const execPath = path.join(tmpDir, 'app', 'partab.exe');
    const siblingUi = path.join(tmpDir, 'app', 'partab-ui.exe');
    const siblingIco = path.join(tmpDir, 'app', 'partab.ico');
    await fsp.mkdir(path.dirname(execPath), { recursive: true });
    await fsp.writeFile(siblingUi, 'ui');
    await fsp.writeFile(siblingIco, 'ico');

    const direct = resolveNativeWindowHost({ platform: 'win32', execPath, configDir: tmpDir });
    assert.deepEqual(direct, {
      executable: siblingUi,
      iconPath: siblingIco,
      relaunchExe: execPath,
    });

    const extracted = resolveNativeWindowHost({
      platform: 'win32',
      execPath: path.join(tmpDir, 'standalone', 'partab.exe'),
      configDir: path.join(tmpDir, 'cfg'),
      isSea: true,
      getAssetFn: (name) => Buffer.from(`asset:${name}`),
    });
    assert.equal(extracted.executable, path.join(tmpDir, 'cfg', 'bin', 'partab-ui.exe'));
    assert.equal(extracted.iconPath, path.join(tmpDir, 'cfg', 'bin', 'partab.ico'));
    assert.equal(await fsp.readFile(extracted.executable, 'utf8'), 'asset:partab-ui.exe');
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});
