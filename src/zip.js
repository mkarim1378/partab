import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { STREAM_HIGH_WATER_MARK } from './config.js';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/**
 * Update a running CRC-32 checksum with a Buffer chunk.
 */
export function crc32Update(crc, buf) {
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime = ((date.getHours() & 0x1f) << 11)
    | ((date.getMinutes() & 0x3f) << 5)
    | ((date.getSeconds() >> 1) & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9)
    | (((date.getMonth() + 1) & 0x0f) << 5)
    | (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

function writeChunk(res, buf) {
  if (res.destroyed) return Promise.reject(new Error('Client disconnected'));
  if (res.write(buf)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onDrain = () => { cleanup(); resolve(); };
    const onErr = (err) => { cleanup(); reject(err); };
    const onClose = () => { cleanup(); reject(new Error('Client disconnected')); };
    const cleanup = () => {
      res.off('drain', onDrain);
      res.off('error', onErr);
      res.off('close', onClose);
    };
    res.once('drain', onDrain);
    res.once('error', onErr);
    res.once('close', onClose);
  });
}

/**
 * Stream a collection of disk files as an uncompressed (Store) ZIP archive with UTF-8 names.
 * Note: uses 32-bit ZIP headers (suitable for individual files and archives under 4 GiB).
 */
export async function streamStoreZip(res, files) {
  const centralEntries = [];
  let offset = 0;

  for (const file of files) {
    const stat = await fsp.stat(file.diskPath);
    const nameBuf = Buffer.from(String(file.relativePath || file.name).replace(/\\/g, '/'), 'utf8');
    const { dosTime, dosDate } = toDosTimeDate(stat.mtime);

    // Local file header (30 bytes + filename) with Data Descriptor flag (0x0008) & UTF-8 flag (0x0800)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed: 2.0
    localHeader.writeUInt16LE(0x0808, 6); // flags: data descriptor + UTF-8
    localHeader.writeUInt16LE(0, 8); // method: 0 (store)
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(0, 14); // crc32 (deferred to data descriptor)
    localHeader.writeUInt32LE(0, 18); // compressed size (deferred)
    localHeader.writeUInt32LE(0, 22); // uncompressed size (deferred)
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    const localOffset = offset;
    await writeChunk(res, localHeader);
    await writeChunk(res, nameBuf);
    offset += localHeader.length + nameBuf.length;

    let crc = 0;
    let size = 0;
    const rs = fs.createReadStream(file.diskPath, { highWaterMark: STREAM_HIGH_WATER_MARK });
    try {
      for await (const chunk of rs) {
        crc = crc32Update(crc, chunk);
        size += chunk.length;
        await writeChunk(res, chunk);
      }
    } finally {
      rs.destroy();
    }
    offset += size;

    // 16-byte Data Descriptor
    const desc = Buffer.alloc(16);
    desc.writeUInt32LE(0x08074b50, 0);
    desc.writeUInt32LE(crc >>> 0, 4);
    desc.writeUInt32LE(size >>> 0, 8);
    desc.writeUInt32LE(size >>> 0, 12);
    await writeChunk(res, desc);
    offset += desc.length;

    centralEntries.push({
      nameBuf,
      dosTime,
      dosDate,
      crc: crc >>> 0,
      size: size >>> 0,
      localOffset,
    });
  }

  const centralDirStart = offset;
  let centralDirSize = 0;
  for (const entry of centralEntries) {
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4); // version made by
    cd.writeUInt16LE(20, 6); // version needed
    cd.writeUInt16LE(0x0808, 8); // flags
    cd.writeUInt16LE(0, 10); // method: store
    cd.writeUInt16LE(entry.dosTime, 12);
    cd.writeUInt16LE(entry.dosDate, 14);
    cd.writeUInt32LE(entry.crc, 16);
    cd.writeUInt32LE(entry.size, 20);
    cd.writeUInt32LE(entry.size, 24);
    cd.writeUInt16LE(entry.nameBuf.length, 28);
    cd.writeUInt16LE(0, 30); // extra len
    cd.writeUInt16LE(0, 32); // comment len
    cd.writeUInt16LE(0, 34); // disk start
    cd.writeUInt16LE(0, 36); // internal attrs
    cd.writeUInt32LE(0, 38); // external attrs
    cd.writeUInt32LE(entry.localOffset >>> 0, 42);
    await writeChunk(res, cd);
    await writeChunk(res, entry.nameBuf);
    centralDirSize += cd.length + entry.nameBuf.length;
  }

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(centralEntries.length, 8);
  eocd.writeUInt16LE(centralEntries.length, 10);
  eocd.writeUInt32LE(centralDirSize >>> 0, 12);
  eocd.writeUInt32LE(centralDirStart >>> 0, 16);
  eocd.writeUInt16LE(0, 20);
  await writeChunk(res, eocd);
  res.end();
}
