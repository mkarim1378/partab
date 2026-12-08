import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Per-user folder for Partab settings and logs (survives restarts and exe updates).
 */
export function getConfigDir(env = process.env) {
  if (env.PARTAB_CONFIG_DIR) return path.resolve(env.PARTAB_CONFIG_DIR);
  if (process.platform === 'win32' && env.APPDATA) return path.join(env.APPDATA, 'Partab');
  return path.join(os.homedir(), '.config', 'partab');
}

/**
 * Small JSON settings store ({ name, autostart, ... }) kept in the config dir.
 */
export class SettingsStore {
  constructor(dir = getConfigDir()) {
    this.dir = dir;
    this.file = path.join(dir, 'settings.json');
    this.data = {};
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (parsed && typeof parsed === 'object') this.data = parsed;
    } catch {
      // Missing or corrupt file: start with defaults.
    }
  }

  get(key) {
    return this.data[key];
  }

  /**
   * Merge values and write them atomically (temp file + rename).
   */
  update(patch) {
    this.data = { ...this.data, ...patch };
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
    return this.data;
  }
}
