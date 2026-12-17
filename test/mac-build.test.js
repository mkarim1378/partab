import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInfoPlist } from '../scripts/build-mac-app.js';
import { getSwiftTarget } from '../scripts/mac-build-utils.js';

test('getSwiftTarget maps arm64 and x64 macOS architectures', () => {
  assert.equal(getSwiftTarget('arm64'), 'arm64-apple-macos12.0');
  assert.equal(getSwiftTarget('x64'), 'x86_64-apple-macos12.0');
  assert.throws(() => getSwiftTarget('ia32'), /Unsupported macOS architecture/);
});

test('buildInfoPlist generates valid macOS bundle metadata with local network permissions', () => {
  const plist = buildInfoPlist({ version: '0.2.0', bundleId: 'ir.partab.app' });
  assert.match(plist, /<key>CFBundleExecutable<\/key>\s*<string>partab-ui<\/string>/);
  assert.match(plist, /<key>CFBundleIdentifier<\/key>\s*<string>ir\.partab\.app<\/string>/);
  assert.match(plist, /<key>CFBundleShortVersionString<\/key>\s*<string>0\.2\.0<\/string>/);
  assert.match(plist, /<key>NSAllowsLocalNetworking<\/key>\s*<true\/>/);
  assert.match(plist, /<key>NSLocalNetworkUsageDescription<\/key>/);
});
