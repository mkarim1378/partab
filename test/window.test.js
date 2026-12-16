import assert from 'node:assert/strict';
import test from 'node:test';
import { findChromiumAppBrowser, getWindowsBrowserCandidates } from '../src/window.js';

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
