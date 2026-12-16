import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { STREAM_HIGH_WATER_MARK } from './config.js';

const INVALID_WIN_CHARS = /[<>:"|?*\x00-\x1f]/g;
const ACTIVE_INCOMING = new Set(['pending', 'accepted', 'transferring']);
const ACTIVE_OUTGOING = new Set(['waiting_accept', 'transferring']);
const PART_FILE_SUFFIX_RE = /\.partab-[^.]+\.part$/;
const MAX_ENDED_HISTORY = 50;

/**
 * Find a non-colliding file path by appending " (1)", " (2)", ... if target already exists.
 */
async function resolveUniquePath(targetPath) {
  const parsed = path.parse(targetPath);
  for (let i = 0; ; i++) {
    const candidate = i === 0
      ? targetPath
      : path.join(parsed.dir, `${parsed.name} (${i})${parsed.ext}`);
    try {
      await fsp.lstat(candidate);
    } catch (err) {
      if (err && err.code === 'ENOENT') return candidate;
      throw err;
    }
  }
}

/**
 * Remove orphaned *.partab-*.part temp files inside downloadDir from crashed runs.
 */
async function removeOrphanedPartFiles(dir) {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await removeOrphanedPartFiles(full);
    } else if (entry.isFile() && PART_FILE_SUFFIX_RE.test(entry.name)) {
      await fsp.rm(full, { force: true }).catch(() => {});
    }
  }
}

/**
 * Sanitize a relative file path to prevent directory traversal and illegal characters.
 */
export function sanitizeRelativePath(relPath) {
  if (typeof relPath !== 'string' || !relPath.trim()) {
    throw new Error('Empty file path');
  }
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length === 0) {
    throw new Error('Invalid file path');
  }

  const cleaned = [];
  for (const part of parts) {
    if (part === '.' || part === '..') {
      throw new Error(`Unsafe path segment: ${part}`);
    }
    const safePart = part.replace(INVALID_WIN_CHARS, '_').trim();
    if (!safePart || safePart === '.' || safePart === '..') {
      throw new Error('Invalid filename segment');
    }
    cleaned.push(safePart);
  }
  return cleaned.join('/');
}

/**
 * Resolve a relative path inside baseDir and verify containment.
 */
export function resolveSafeDestination(baseDir, relPath) {
  const safeRel = sanitizeRelativePath(relPath);
  const root = path.resolve(baseDir);
  const target = path.resolve(root, safeRel);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error('Path escapes download directory');
  }
  return { safeRel, target };
}

/**
 * Perform a JSON HTTP request against a LAN peer.
 */
export function requestJson(urlStr, { method = 'GET', body = null, timeoutMs = 10000 } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method,
        timeout: timeoutMs,
        headers: payload
          ? {
              'Content-Type': 'application/json',
              'Content-Length': payload.length,
            }
          : {},
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try {
            parsed = text ? JSON.parse(text) : {};
          } catch {
            parsed = { raw: text };
          }
          if (res.statusCode >= 400) {
            const err = new Error(parsed.error || `HTTP ${res.statusCode}`);
            err.statusCode = res.statusCode;
            reject(err);
            return;
          }
          resolve(parsed);
        });
      }
    );

    req.on('timeout', () => req.destroy(new Error('Request timeout')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

/**
 * Stream a readable source to an HTTP POST endpoint on a LAN peer.
 */
export function streamUpload(urlStr, readable, contentLength, onBytes) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const headers = { 'Content-Type': 'application/octet-stream' };
    if (Number.isFinite(contentLength) && contentLength >= 0) {
      headers['Content-Length'] = String(contentLength);
    }

    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method: 'POST',
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed = {};
          try {
            parsed = text ? JSON.parse(text) : {};
          } catch {
            parsed = { raw: text };
          }
          if (res.statusCode >= 400) {
            reject(new Error(parsed.error || `Upload failed with HTTP ${res.statusCode}`));
            return;
          }
          resolve(parsed);
        });
      }
    );

    req.on('error', reject);

    readable.on('data', (chunk) => {
      if (onBytes) onBytes(chunk.length);
    });
    readable.on('error', (err) => req.destroy(err));
    readable.pipe(req);
  });
}

/**
 * Stream a disk file as an attachment download with HTTP Range support.
 */
export async function serveFileWithRange(req, res, diskPath, fileName) {
  const stat = await fsp.stat(diskPath);
  const total = stat.size;
  const encodedName = encodeURIComponent(fileName);
  const range = req.headers.range;

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match || (!match[1] && !match[2])) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    let start;
    let end;
    if (!match[1]) {
      const suffixLength = Number(match[2]);
      if (suffixLength === 0 || total === 0) {
        res.writeHead(416, { 'Content-Range': `bytes */${total}` });
        res.end();
        return;
      }
      start = Math.max(0, total - suffixLength);
      end = total - 1;
    } else {
      start = Number(match[1]);
      end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
    }
    if (total === 0 || start > end || start >= total) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }

    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(end - start + 1),
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodedName}`,
    });
    await pipeline(fs.createReadStream(diskPath, { start, end, highWaterMark: STREAM_HIGH_WATER_MARK }), res);
    return;
  }

  res.writeHead(200, {
    'Accept-Ranges': 'bytes',
    'Content-Length': String(total),
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodedName}`,
  });
  await pipeline(fs.createReadStream(diskPath, { highWaterMark: STREAM_HIGH_WATER_MARK }), res);
}

/**
 * Manages incoming offers, outgoing transfers, and LAN share links.
 */
export class TransferManager extends EventEmitter {
  constructor({ downloadDir }) {
    super();
    this.downloadDir = path.resolve(downloadDir);
    this.incomingOffers = new Map();
    this.outgoingTransfers = new Map();
    this.shares = new Map();
    this._waiters = new Map();
    this._incomingStreams = new Map(); // offerId -> Set<Readable> being written to disk
    this._outgoingRequests = new Map(); // transferId -> Set<ClientRequest> streaming to the peer
  }

  _resolveWaiters(offerId, status) {
    const waiters = this._waiters.get(offerId) || [];
    for (const resolve of waiters) resolve(status);
    this._waiters.delete(offerId);
  }

  /**
   * Cancel an incoming offer (before or during transfer) and abort any upload in progress.
   * `by` is 'receiver' or 'sender'. Files already fully received are kept.
   */
  cancelIncoming(offerId, by) {
    const offer = this.incomingOffers.get(offerId);
    if (!offer) throw new Error('Offer not found');
    if (!ACTIVE_INCOMING.has(offer.status)) return offer;

    offer.status = 'canceled';
    offer.canceledBy = by;
    offer.completedAt = Date.now();
    this._resolveWaiters(offerId, 'canceled');
    for (const stream of this._incomingStreams.get(offerId) || []) {
      stream.destroy(new Error('Transfer canceled'));
    }
    this.emit('state', this.getSnapshot());
    return offer;
  }

  /**
   * Cancel an outgoing transfer and abort any request currently streaming to the peer.
   * `by` is 'sender' or 'receiver'.
   */
  cancelOutgoing(transferId, by) {
    const transfer = this.outgoingTransfers.get(transferId);
    if (!transfer) throw new Error('Transfer not found');
    if (!ACTIVE_OUTGOING.has(transfer.status)) return transfer;

    transfer.status = 'canceled';
    transfer.canceledBy = by;
    transfer.completedAt = Date.now();
    for (const req of this._outgoingRequests.get(transferId) || []) {
      req.destroy(new Error('Transfer canceled'));
    }
    this.emit('state', this.getSnapshot());
    return transfer;
  }

  /**
   * Track a request streaming file data to a peer so cancelOutgoing can abort it.
   */
  trackOutgoingRequest(transferId, req) {
    const set = this._outgoingRequests.get(transferId) || new Set();
    set.add(req);
    this._outgoingRequests.set(transferId, set);
    req.on('close', () => {
      set.delete(req);
      if (set.size === 0) this._outgoingRequests.delete(transferId);
    });
  }

  /**
   * Ensure the target download folder exists and clean orphaned staging/temp files.
   */
  async init() {
    await fsp.mkdir(this.downloadDir, { recursive: true });
    await fsp.rm(path.join(this.downloadDir, '.partab-shares'), { recursive: true, force: true }).catch(() => {});
    await removeOrphanedPartFiles(this.downloadDir);
  }

  /**
   * Remove all staged share directories on graceful shutdown.
   */
  async cleanup() {
    const tokens = Array.from(this.shares.keys());
    await Promise.all(tokens.map((token) => this.deleteShare(token).catch(() => {})));
  }

  _pruneMap(map, activeSet, maxEnded = MAX_ENDED_HISTORY) {
    const ended = [];
    for (const [id, item] of map.entries()) {
      if (!activeSet.has(item.status)) {
        ended.push([id, item.completedAt || item.createdAt || 0]);
      }
    }
    if (ended.length <= maxEnded) return;
    ended.sort((a, b) => a[1] - b[1]);
    const excess = ended.length - maxEnded;
    for (let i = 0; i < excess; i++) {
      map.delete(ended[i][0]);
    }
  }

  /**
   * Remove completed/canceled/failed/rejected/expired transfer history entries.
   */
  clearCompletedHistory() {
    let changed = false;
    for (const [id, offer] of this.incomingOffers.entries()) {
      if (!ACTIVE_INCOMING.has(offer.status)) {
        this.incomingOffers.delete(id);
        changed = true;
      }
    }
    for (const [id, transfer] of this.outgoingTransfers.entries()) {
      if (!ACTIVE_OUTGOING.has(transfer.status)) {
        this.outgoingTransfers.delete(id);
        changed = true;
      }
    }
    if (changed) this.emit('state', this.getSnapshot());
    return changed;
  }

  /**
   * Register an incoming transfer offer from a peer.
   */
  createIncomingOffer({ offerId, sender, files }) {
    if (!Array.isArray(files) || files.length === 0) {
      throw new Error('Offer must include at least one file');
    }

    const id = offerId || crypto.randomUUID();
    if (this.incomingOffers.has(id)) {
      const err = new Error('Offer already exists');
      err.statusCode = 409;
      throw err;
    }
    const normalizedFiles = files.map((file, index) => {
      const rel = sanitizeRelativePath(file.relativePath || file.name);
      return {
        index,
        name: path.posix.basename(rel),
        relativePath: rel,
        size: Math.max(0, Number(file.size) || 0),
        receivedBytes: 0,
        status: 'pending',
        sha256: null,
        savedPath: null,
      };
    });

    const totalBytes = normalizedFiles.reduce((acc, f) => acc + f.size, 0);
    const offer = {
      id,
      direction: 'incoming',
      sender: {
        name: String(sender?.name || 'Unknown'),
        hostname: String(sender?.hostname || ''),
        ip: String(sender?.ip || ''),
        port: Number(sender?.port) || null,
      },
      canceledBy: null,
      files: normalizedFiles,
      totalBytes,
      transferredBytes: 0,
      speedBps: 0,
      status: 'pending',
      createdAt: Date.now(),
      startedAt: null,
      completedAt: null,
      error: null,
    };

    this.incomingOffers.set(id, offer);
    this._pruneMap(this.incomingOffers, ACTIVE_INCOMING);
    this.emit('state', this.getSnapshot());
    return offer;
  }

  /**
   * Accept or reject a pending incoming offer.
   */
  respondToOffer(offerId, accepted) {
    const offer = this.incomingOffers.get(offerId);
    if (!offer) throw new Error('Offer not found');
    if (offer.status !== 'pending') return offer;

    offer.status = accepted ? 'accepted' : 'rejected';
    if (accepted) {
      offer.startedAt = Date.now();
    } else {
      offer.completedAt = Date.now();
    }

    this._resolveWaiters(offerId, offer.status);
    this.emit('state', this.getSnapshot());
    return offer;
  }

  /**
   * Wait for receiver decision on an incoming offer (long-poll support).
   */
  waitForDecision(offerId, timeoutMs = 60000) {
    const offer = this.incomingOffers.get(offerId);
    if (!offer) return Promise.reject(new Error('Offer not found'));
    if (offer.status !== 'pending') return Promise.resolve(offer.status);

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const list = this._waiters.get(offerId) || [];
        const remaining = list.filter((fn) => fn !== onDone);
        if (remaining.length > 0) {
          this._waiters.set(offerId, remaining);
        } else {
          this._waiters.delete(offerId);
        }
        if (offer.status === 'pending') {
          offer.status = 'expired';
          offer.completedAt = Date.now();
          this.emit('state', this.getSnapshot());
        }
        resolve(offer.status);
      }, timeoutMs);
      timer.unref?.();

      const onDone = (status) => {
        clearTimeout(timer);
        resolve(status);
      };

      const list = this._waiters.get(offerId) || [];
      list.push(onDone);
      this._waiters.set(offerId, list);
    });
  }

  /**
   * Stream an incoming file payload straight to disk with SHA-256 and speed tracking.
   */
  async receiveFileStream(offerId, fileIndex, readable) {
    const offer = this.incomingOffers.get(offerId);
    if (!offer) throw new Error('Offer not found');
    if (offer.status === 'completed') {
      const err = new Error('Offer already completed');
      err.statusCode = 409;
      throw err;
    }
    if (offer.status !== 'accepted' && offer.status !== 'transferring') {
      throw new Error(`Offer is not accepted (status: ${offer.status})`);
    }

    const fileEntry = offer.files[fileIndex];
    if (!fileEntry) throw new Error('Invalid file index');
    if (fileEntry.status === 'completed' || fileEntry.status === 'transferring') {
      const err = new Error(`File ${fileIndex} is already ${fileEntry.status}`);
      err.statusCode = 409;
      throw err;
    }

    offer.status = 'transferring';
    fileEntry.status = 'transferring';

    const { target } = resolveSafeDestination(this.downloadDir, fileEntry.relativePath);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    const tempSuffix = crypto.randomBytes(4).toString('hex');
    const tempPath = `${target}.partab-${tempSuffix}.part`;

    const hash = crypto.createHash('sha256');
    let lastEmit = Date.now();

    const meter = new Transform({
      transform(chunk, _enc, cb) {
        hash.update(chunk);
        fileEntry.receivedBytes += chunk.length;
        offer.transferredBytes += chunk.length;

        const now = Date.now();
        const elapsedSec = Math.max(0.001, (now - (offer.startedAt || now)) / 1000);
        offer.speedBps = Math.round(offer.transferredBytes / elapsedSec);

        if (now - lastEmit >= 120) {
          lastEmit = now;
          this.emitProgress?.();
        }
        cb(null, chunk);
      },
    });
    meter.emitProgress = () => this.emit('state', this.getSnapshot());

    const streams = this._incomingStreams.get(offerId) || new Set();
    streams.add(readable);
    this._incomingStreams.set(offerId, streams);

    const writeStream = fs.createWriteStream(tempPath, { highWaterMark: STREAM_HIGH_WATER_MARK });
    try {
      await pipeline(readable, meter, writeStream);
    } catch (err) {
      // Drop only the partial temp file; never touch an existing completed file with the same name.
      await fsp.rm(tempPath, { force: true }).catch(() => {});
      if (offer.status === 'canceled') {
        fileEntry.status = 'canceled';
        throw new Error('Transfer canceled');
      }
      fileEntry.status = 'failed';
      offer.status = 'failed';
      offer.error = err.message;
      offer.completedAt = Date.now();
      this.emit('state', this.getSnapshot());
      throw err;
    } finally {
      streams.delete(readable);
      if (streams.size === 0) this._incomingStreams.delete(offerId);
    }

    const finalPath = await resolveUniquePath(target);
    await fsp.rename(tempPath, finalPath);

    fileEntry.status = 'completed';
    fileEntry.sha256 = hash.digest('hex');
    fileEntry.savedPath = finalPath;
    fileEntry.name = path.basename(finalPath);
    fileEntry.relativePath = path.relative(this.downloadDir, finalPath).replace(/\\/g, '/');

    const allDone = offer.files.every((f) => f.status === 'completed');
    if (allDone && offer.status === 'transferring') {
      offer.status = 'completed';
      offer.completedAt = Date.now();
      const elapsedSec = Math.max(0.001, (offer.completedAt - (offer.startedAt || offer.completedAt)) / 1000);
      offer.speedBps = Math.round(offer.transferredBytes / elapsedSec);
    }

    this.emit('state', this.getSnapshot());
    return fileEntry;
  }

  /**
   * Create and track an outgoing transfer record.
   */
  createOutgoingTransfer({ id, peer, files }) {
    const transferId = id || crypto.randomUUID();
    const totalBytes = files.reduce((acc, f) => acc + (Number(f.size) || 0), 0);
    const record = {
      id: transferId,
      direction: 'outgoing',
      peer,
      files: files.map((f, index) => ({
        index,
        name: f.name,
        relativePath: f.relativePath || f.name,
        size: Number(f.size) || 0,
        sentBytes: 0,
        status: 'pending',
      })),
      totalBytes,
      transferredBytes: 0,
      speedBps: 0,
      status: 'waiting_accept',
      canceledBy: null,
      createdAt: Date.now(),
      startedAt: null,
      completedAt: null,
      error: null,
    };
    this.outgoingTransfers.set(transferId, record);
    this._pruneMap(this.outgoingTransfers, ACTIVE_OUTGOING);
    this.emit('state', this.getSnapshot());
    return record;
  }

  /**
   * Send files from disk/streams to a peer using Offer/Accept + raw streaming.
   */
  async sendToPeer({ peerIp, peerPort, senderName, files, openStream }) {
    const transfer = this.createOutgoingTransfer({
      peer: { ip: peerIp, port: peerPort },
      files,
    });

    try {
      const baseUrl = `http://${peerIp}:${peerPort}`;
      const offerRes = await requestJson(`${baseUrl}/api/offers`, {
        method: 'POST',
        body: {
          offerId: transfer.id,
          sender: { name: senderName },
          files: transfer.files.map((f) => ({
            name: f.name,
            relativePath: f.relativePath,
            size: f.size,
          })),
        },
      });

      const decisionRes = await requestJson(`${baseUrl}/api/offers/${offerRes.offerId}/wait`, {
        method: 'GET',
        timeoutMs: 65000,
      });

      if (decisionRes.status !== 'accepted') {
        transfer.status = decisionRes.status === 'rejected' ? 'rejected' : 'expired';
        transfer.completedAt = Date.now();
        this.emit('state', this.getSnapshot());
        return transfer;
      }

      transfer.status = 'transferring';
      transfer.startedAt = Date.now();
      this.emit('state', this.getSnapshot());

      let lastEmit = Date.now();
      for (let i = 0; i < transfer.files.length; i++) {
        const fileMeta = transfer.files[i];
        fileMeta.status = 'transferring';
        const stream = await openStream(files[i], i);

        await streamUpload(
          `${baseUrl}/api/upload/${offerRes.offerId}/${i}`,
          stream,
          fileMeta.size,
          (bytes) => {
            fileMeta.sentBytes += bytes;
            transfer.transferredBytes += bytes;
            const now = Date.now();
            const elapsedSec = Math.max(0.001, (now - transfer.startedAt) / 1000);
            transfer.speedBps = Math.round(transfer.transferredBytes / elapsedSec);
            if (now - lastEmit >= 120) {
              lastEmit = now;
              this.emit('state', this.getSnapshot());
            }
          }
        );

        fileMeta.status = 'completed';
      }

      transfer.status = 'completed';
      transfer.completedAt = Date.now();
      const elapsedSec = Math.max(0.001, (transfer.completedAt - transfer.startedAt) / 1000);
      transfer.speedBps = Math.round(transfer.transferredBytes / elapsedSec);
      this.emit('state', this.getSnapshot());
      return transfer;
    } catch (err) {
      transfer.status = 'failed';
      transfer.error = err.message;
      transfer.completedAt = Date.now();
      this.emit('state', this.getSnapshot());
      throw err;
    }
  }

  /**
   * Update progress when proxying a browser upload to a peer (throttled for SSE efficiency).
   */
  recordOutgoingProxyBytes(transferId, fileIndex, bytes, done = false) {
    const transfer = this.outgoingTransfers.get(transferId);
    if (!transfer || !ACTIVE_OUTGOING.has(transfer.status)) return;
    const wasWaiting = transfer.status === 'waiting_accept';
    if (!transfer.startedAt) transfer.startedAt = Date.now();
    transfer.status = 'transferring';

    const f = transfer.files[fileIndex];
    if (f) {
      f.sentBytes += bytes;
      f.status = done ? 'completed' : 'transferring';
    }
    transfer.transferredBytes += bytes;
    const now = Date.now();
    const elapsedSec = Math.max(0.001, (now - transfer.startedAt) / 1000);
    transfer.speedBps = Math.round(transfer.transferredBytes / elapsedSec);

    if (done && transfer.files.every((entry) => entry.status === 'completed')) {
      transfer.status = 'completed';
      transfer.completedAt = now;
    }

    if (done || wasWaiting || !transfer._lastProxyEmit || now - transfer._lastProxyEmit >= 120) {
      transfer._lastProxyEmit = now;
      this.emit('state', this.getSnapshot());
    }
  }

  /**
   * Create a local share link backed by staged or existing disk files.
   */
  async createShare({ filesMeta, staged = true }) {
    const token = crypto.randomBytes(4).toString('hex');
    const stageDir = path.join(this.downloadDir, '.partab-shares', token);
    if (staged) {
      await fsp.mkdir(stageDir, { recursive: true });
    }

    const files = filesMeta.map((f, index) => {
      const safeRel = sanitizeRelativePath(f.relativePath || f.name);
      return {
        index,
        name: path.posix.basename(safeRel),
        relativePath: safeRel,
        size: Math.max(0, Number(f.size) || 0),
        diskPath: f.diskPath || path.join(stageDir, safeRel),
        ready: Boolean(f.diskPath),
      };
    });

    const share = {
      token,
      staged,
      stageDir: staged ? stageDir : null,
      files,
      createdAt: Date.now(),
    };
    this.shares.set(token, share);
    this.emit('state', this.getSnapshot());
    return share;
  }

  /**
   * Stream uploaded browser file into a share's staging directory.
   */
  async stageShareFile(token, fileIndex, readable) {
    const share = this.shares.get(token);
    if (!share) throw new Error('Share not found');
    const file = share.files[fileIndex];
    if (!file) throw new Error('Share file not found');

    await fsp.mkdir(path.dirname(file.diskPath), { recursive: true });
    const writeStream = fs.createWriteStream(file.diskPath, { highWaterMark: STREAM_HIGH_WATER_MARK });
    let bytes = 0;
    const counter = new Transform({
      transform(chunk, _enc, cb) {
        bytes += chunk.length;
        cb(null, chunk);
      },
    });
    await pipeline(readable, counter, writeStream);
    file.size = bytes;
    file.ready = true;
    this.emit('state', this.getSnapshot());
    return file;
  }

  /**
   * Serve a shared file with HTTP Range support for high-speed browser/mobile downloads.
   */
  async serveShareFile(req, res, token, fileIndex) {
    const share = this.shares.get(token);
    const file = share?.files[fileIndex];
    if (!file || !file.ready) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('File not found');
      return;
    }
    await serveFileWithRange(req, res, file.diskPath, file.name);
  }

  /**
   * Look up a fully received incoming file; returns null unless it finished saving.
   */
  getReceivedFile(offerId, fileIndex) {
    const file = this.incomingOffers.get(offerId)?.files[fileIndex];
    if (!file || file.status !== 'completed' || !file.savedPath) return null;
    return file;
  }

  /**
   * Remove a share link and clean up any staged temporary files.
   */
  async deleteShare(token) {
    const share = this.shares.get(token);
    if (!share) return false;
    this.shares.delete(token);
    if (share.staged && share.stageDir) {
      await fsp.rm(share.stageDir, { recursive: true, force: true });
    }
    this.emit('state', this.getSnapshot());
    return true;
  }

  /**
   * Return a serializable snapshot of active transfers and shares for UI state.
   */
  getSnapshot() {
    return {
      downloadDir: this.downloadDir,
      incoming: Array.from(this.incomingOffers.values()).sort((a, b) => b.createdAt - a.createdAt),
      outgoing: Array.from(this.outgoingTransfers.values()).sort((a, b) => b.createdAt - a.createdAt),
      shares: Array.from(this.shares.values()).map((s) => ({
        token: s.token,
        createdAt: s.createdAt,
        files: s.files.map((f) => ({
          index: f.index,
          name: f.name,
          relativePath: f.relativePath,
          size: f.size,
          ready: f.ready,
        })),
      })),
    };
  }
}
