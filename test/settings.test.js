import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getConfigDir, SettingsStore } from '../src/settings.js';

test('SettingsStore persists values across instances', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'partab-settings-'));
  try {
    const first = new SettingsStore(dir);
    assert.equal(first.get('name'), undefined);
    first.update({ name: 'سیستم علی' });
    first.update({ autostart: false });

    const second = new SettingsStore(dir);
    assert.equal(second.get('name'), 'سیستم علی');
    assert.equal(second.get('autostart'), false);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('SettingsStore ignores a corrupt file', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'partab-settings-'));
  try {
    await fsp.writeFile(path.join(dir, 'settings.json'), '{not json');
    assert.deepEqual(new SettingsStore(dir).data, {});
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('getConfigDir honours PARTAB_CONFIG_DIR', () => {
  assert.equal(getConfigDir({ PARTAB_CONFIG_DIR: '/tmp/x' }), path.resolve('/tmp/x'));
});

test('getConfigDir resolves macOS Application Support path on darwin', () => {
  assert.equal(
    getConfigDir({}, { platform: 'darwin', homedir: '/Users/alice' }),
    path.join('/Users/alice', 'Library', 'Application Support', 'Partab')
  );
  assert.equal(
    getConfigDir({ PARTAB_CONFIG_DIR: '/tmp/custom' }, { platform: 'darwin', homedir: '/Users/alice' }),
    path.resolve('/tmp/custom')
  );
});
