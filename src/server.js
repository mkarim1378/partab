import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import sea from 'node:sea';
import { Transform } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { MIME_TYPES, PUBLIC_ASSETS } from './assets.js';
import { isAutostartSupported, setAutostart } from './autostart.js';
import { STREAM_HIGH_WATER_MARK } from './config.js';
import { ensureWindowsFirewall } from './firewall.js';
import { getLocalLanInterfaces, getPrimaryLanIp } from './network.js';
import { requestJson, serveFileWithRange } from './transfer.js';
import { streamStoreZip } from './zip.js';

const PUBLIC_DIR = import.meta.url
  ? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public')
  : path.resolve(process.cwd(), 'public');

/**
 * Load a static UI asset from embedded SEA bundle or local public directory.
 */
async function loadPublicAsset(relFile) {
  if (sea.isSea()) {
    return Buffer.from(sea.getRawAsset(relFile));
  }
  return fsp.readFile(path.join(PUBLIC_DIR, relFile));
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

async function readJsonBody(req, limitBytes = 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limitBytes) throw new Error('JSON body too large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function normalizeRemoteIp(req) {
  const addr = req.socket?.remoteAddress || '';
  return addr.replace(/^::ffff:/, '');
}

/**
 * True when a request comes from this machine (loopback or one of its own LAN addresses).
 */
export function isLocalRequest(remoteIp, ownAddresses = getLocalLanInterfaces().map((i) => i.address)) {
  const ip = String(remoteIp || '').replace(/^::ffff:/, '');
  if (ip === '::1' || ip.startsWith('127.')) return true;
  return ownAddresses.includes(ip);
}

/**
 * Open the OS file manager with the given file selected (never executes the file).
 */
function revealInFileManager(filePath) {
  const opts = { detached: true, stdio: 'ignore' };
  let child;
  if (process.platform === 'win32') {
    child = spawn('explorer.exe', [`/select,"${filePath}"`], { ...opts, windowsVerbatimArguments: true });
  } else if (process.platform === 'darwin') {
    child = spawn('open', ['-R', filePath], opts);
  } else {
    child = spawn('xdg-open', [path.dirname(filePath)], opts);
  }
  child.on('error', () => {});
  child.unref();
}

/**
 * Open a directory in the OS file manager (never executes files).
 */
function openDirectoryInFileManager(dirPath) {
  const opts = { detached: true, stdio: 'ignore' };
  const cmd = process.platform === 'win32'
    ? 'explorer.exe'
    : process.platform === 'darwin'
      ? 'open'
      : 'xdg-open';
  const child = spawn(cmd, [dirPath], opts);
  child.on('error', () => {});
  child.unref();
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

/**
 * Create the Partab HTTP server handling UI, P2P streaming, SSE, and share links.
 */
export function createPartabServer({ config, discovery, transfers, firewallState = { ok: true }, settings = null, onShutdown = null }) {
  const sseClients = new Set();
  const hostname = os.hostname();

  const buildState = () => ({
    self: {
      id: discovery.id,
      name: discovery.name,
      hostname,
      ip: getPrimaryLanIp(),
      port: config.httpPort,
      platform: process.platform,
      needsName: Boolean(settings && !settings.get('name') && !process.env.PARTAB_NAME),
      requireConfirm: settings ? settings.get('requireConfirm') === true : true,
      needsConfirmChoice: Boolean(settings && settings.get('confirmPromptAnswered') !== true),
      autostart: isAutostartSupported() ? settings?.get('autostart') !== false : null,
      firewallOk: firewallState.ok !== false,
      interfaces: getLocalLanInterfaces(),
    },
    peers: discovery.getPeers(),
    transfers: transfers.getSnapshot(),
  });

  const broadcastState = () => {
    if (sseClients.size === 0) return;
    const frame = `event: state\ndata: ${JSON.stringify(buildState())}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(frame);
      } catch {
        sseClients.delete(res);
      }
    }
  };

  discovery.on('peers', broadcastState);
  transfers.on('state', broadcastState);

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;

      // Static UI assets
      if (req.method === 'GET' && Object.hasOwn(PUBLIC_ASSETS, pathname)) {
        const relFile = PUBLIC_ASSETS[pathname];
        const ext = path.extname(relFile);
        const content = await loadPublicAsset(relFile);
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Content-Length': content.length,
          // Revalidate so a rebuilt exe's UI shows up immediately; fonts/icons rarely change.
          'Cache-Control': ext === '.woff2' || ext === '.png' ? 'public, max-age=86400' : 'no-cache',
        });
        res.end(content);
        return;
      }

      // Identity & State
      if (req.method === 'GET' && pathname === '/api/info') {
        sendJson(res, 200, {
          app: 'partab',
          id: discovery.id,
          name: discovery.name,
          hostname,
          ip: getPrimaryLanIp(),
          port: config.httpPort,
          platform: process.platform,
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/state') {
        sendJson(res, 200, buildState());
        return;
      }

      if (req.method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        res.write(`event: state\ndata: ${JSON.stringify(buildState())}\n\n`);
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }

      if (req.method === 'POST' && pathname === '/api/settings') {
        if (!isLocalRequest(req.socket?.remoteAddress)) {
          sendJson(res, 403, { error: 'Only available on this computer' });
          return;
        }
        const body = await readJsonBody(req);
        if (Object.hasOwn(body, 'name')) {
          const trimmed = typeof body.name === 'string' ? body.name.trim().slice(0, 64) : '';
          if (!trimmed) {
            sendJson(res, 400, { error: 'Name is required' });
            return;
          }
          discovery.name = trimmed;
          settings?.update({ name: discovery.name });
          discovery.announce();
        }
        if (typeof body.autostart === 'boolean' && isAutostartSupported()) {
          await setAutostart(body.autostart);
          settings?.update({ autostart: body.autostart });
        }
        if (typeof body.requireConfirm === 'boolean') {
          settings?.update({ requireConfirm: body.requireConfirm });
        }
        if (typeof body.confirmPromptAnswered === 'boolean') {
          settings?.update({ confirmPromptAnswered: body.confirmPromptAnswered });
        }
        broadcastState();
        sendJson(res, 200, { ok: true, name: discovery.name });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/shutdown') {
        if (!isLocalRequest(req.socket?.remoteAddress)) {
          sendJson(res, 403, { error: 'Only available on this computer' });
          return;
        }
        sendJson(res, 200, { ok: true });
        if (onShutdown) setTimeout(onShutdown, 100);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/firewall/fix') {
        if (!isLocalRequest(req.socket?.remoteAddress)) {
          sendJson(res, 403, { error: 'Only available on this computer' });
          return;
        }
        const fw = await ensureWindowsFirewall({
          discoveryPort: config.discoveryPort,
          httpPort: config.httpPort,
        });
        firewallState.ok = fw.ok;
        broadcastState();
        sendJson(res, 200, { ok: fw.ok });
        return;
      }

      // Sender browser -> proxy offer/wait/upload to peer (avoids browser CORS/PNA limits)
      if (req.method === 'POST' && pathname === '/api/peers/send-offer') {
        if (!isLocalRequest(req.socket?.remoteAddress)) {
          sendJson(res, 403, { error: 'Only available on this computer' });
          return;
        }
        const body = await readJsonBody(req);
        const { peerIp, peerPort, files } = body;
        const knownPeer = discovery.getPeers().find((p) => p.ip === peerIp && Number(p.port) === Number(peerPort));
        if (!peerIp || !peerPort || !Array.isArray(files) || files.length === 0) {
          sendJson(res, 400, { error: 'peerIp, peerPort, and files are required' });
          return;
        }

        const transfer = transfers.createOutgoingTransfer({
          peer: { ip: peerIp, port: Number(peerPort), name: knownPeer?.name || '', hostname: '' },
          files,
        });

        try {
          const offerRes = await requestJson(`http://${peerIp}:${peerPort}/api/offers`, {
            method: 'POST',
            body: {
              offerId: transfer.id,
              sender: { name: discovery.name, hostname, port: config.httpPort },
              files: transfer.files.map((f) => ({
                name: f.name,
                relativePath: f.relativePath,
                size: f.size,
              })),
            },
          });
          if (offerRes.receiver) {
            transfer.peer.name = String(offerRes.receiver.name || transfer.peer.name);
            transfer.peer.hostname = String(offerRes.receiver.hostname || '');
            broadcastState();
          }
          sendJson(res, 200, { transferId: transfer.id, offerId: offerRes.offerId });
        } catch (err) {
          transfer.status = 'failed';
          transfer.error = err.message;
          transfer.completedAt = Date.now();
          broadcastState();
          sendJson(res, 502, { error: `Peer unreachable: ${err.message}` });
        }
        return;
      }

      if (req.method === 'GET' && pathname === '/api/peers/wait-offer') {
        if (!isLocalRequest(req.socket?.remoteAddress)) {
          sendJson(res, 403, { error: 'Only available on this computer' });
          return;
        }
        const peerIp = url.searchParams.get('peerIp');
        const peerPort = url.searchParams.get('peerPort');
        const offerId = url.searchParams.get('offerId');
        const transferId = url.searchParams.get('transferId') || offerId;
        if (!peerIp || !peerPort || !offerId) {
          sendJson(res, 400, { error: 'Missing query parameters' });
          return;
        }

        const transfer = transfers.outgoingTransfers.get(transferId);
        let result;
        try {
          result = await requestJson(`http://${peerIp}:${peerPort}/api/offers/${offerId}/wait`, {
            timeoutMs: 65000,
          });
        } catch (err) {
          if (transfer && transfer.status === 'waiting_accept') {
            transfer.status = 'failed';
            transfer.error = err.message;
            transfer.completedAt = Date.now();
            broadcastState();
          }
          sendJson(res, 502, { error: err.message || 'Peer wait failed' });
          return;
        }

        if (transfer && transfer.status === 'waiting_accept' && result.status !== 'accepted') {
          if (result.status === 'canceled') {
            transfers.cancelOutgoing(transferId, 'receiver');
          } else {
            transfer.status = result.status === 'rejected' ? 'rejected' : 'expired';
            transfer.completedAt = Date.now();
            broadcastState();
          }
        }
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/peers/proxy-upload') {
        if (!isLocalRequest(req.socket?.remoteAddress)) {
          sendJson(res, 403, { error: 'Only available on this computer' });
          return;
        }
        const peerIp = url.searchParams.get('peerIp');
        const peerPort = Number(url.searchParams.get('peerPort'));
        const offerId = url.searchParams.get('offerId');
        const transferId = url.searchParams.get('transferId') || offerId;
        const fileIndex = Number(url.searchParams.get('fileIndex'));
        const size = req.headers['content-length'];

        if (!peerIp || !peerPort || !offerId || Number.isNaN(fileIndex)) {
          sendJson(res, 400, { error: 'Missing proxy upload parameters' });
          return;
        }

        const proxied = transfers.outgoingTransfers.get(transferId);
        if (proxied && proxied.status === 'canceled') {
          sendJson(res, 409, { error: 'Transfer canceled' });
          req.resume();
          return;
        }

        try {
          await new Promise((resolve, reject) => {
            let settled = false;
            let meter = null;
            const fail = (err) => {
              if (settled) return;
              settled = true;
              if (meter) {
                req.unpipe(meter);
                meter.unpipe(upstream);
                if (!meter.destroyed) meter.destroy();
              } else {
                req.unpipe(upstream);
              }
              req.resume();
              if (!upstream.destroyed) upstream.destroy();
              reject(err);
            };

            const headers = { 'Content-Type': 'application/octet-stream' };
            if (size !== undefined) headers['Content-Length'] = size;

            const upstream = http.request(
              {
                hostname: peerIp,
                port: peerPort,
                path: `/api/upload/${offerId}/${fileIndex}`,
                method: 'POST',
                headers,
              },
              (upRes) => {
                const chunks = [];
                upRes.on('data', (c) => chunks.push(c));
                upRes.on('end', () => {
                  const raw = Buffer.concat(chunks).toString('utf8');
                  let parsed = {};
                  try {
                    parsed = raw ? JSON.parse(raw) : {};
                  } catch {
                    parsed = { raw };
                  }
                  if (upRes.statusCode >= 400) {
                    fail(new Error(parsed.error || `Upstream HTTP ${upRes.statusCode}`));
                    return;
                  }
                  if (settled) return;
                  settled = true;
                  transfers.recordOutgoingProxyBytes(transferId, fileIndex, 0, true);
                  sendJson(res, 200, parsed);
                  resolve();
                });
              }
            );

            meter = new Transform({
              highWaterMark: STREAM_HIGH_WATER_MARK,
              transform(chunk, _enc, cb) {
                transfers.recordOutgoingProxyBytes(transferId, fileIndex, chunk.length, false);
                cb(null, chunk);
              },
            });

            transfers.trackOutgoingRequest(transferId, upstream);
            upstream.on('error', fail);
            meter.on('error', fail);
            req.on('close', () => {
              if (!req.complete) fail(new Error('Upload aborted by browser'));
            });
            req.on('error', fail);
            req.pipe(meter).pipe(upstream);
          });
        } catch (err) {
          if (proxied && !proxied._canceling && proxied.status !== 'canceled' && proxied.status !== 'completed') {
            proxied.status = 'failed';
            proxied.error = err.message;
            proxied.completedAt = Date.now();
            broadcastState();
          }
          if (!res.headersSent) {
            const status = proxied?.status === 'canceled' || proxied?._canceling ? 409 : 502;
            sendJson(res, status, { error: err.message || 'Upload failed' });
          } else {
            res.destroy();
          }
        }
        return;
      }

      // Receiver P2P routes
      if (req.method === 'POST' && pathname === '/api/offers') {
        const body = await readJsonBody(req);
        if (!Array.isArray(body?.files) || body.files.length === 0) {
          sendJson(res, 400, { error: 'Offer must include at least one file' });
          return;
        }
        const offer = transfers.createIncomingOffer({
          offerId: body.offerId,
          sender: {
            name: body.sender?.name || 'Peer',
            hostname: body.sender?.hostname || '',
            ip: normalizeRemoteIp(req),
            port: body.sender?.port,
          },
          files: body.files,
        });
        const requireConfirm = settings ? settings.get('requireConfirm') === true : true;
        if (!requireConfirm) {
          transfers.respondToOffer(offer.id, true);
        }
        sendJson(res, 200, { offerId: offer.id, status: offer.status, receiver: { name: discovery.name, hostname } });
        return;
      }

      const waitMatch = /^\/api\/offers\/([^/]+)\/wait$/.exec(pathname);
      if (req.method === 'GET' && waitMatch) {
        const status = await transfers.waitForDecision(waitMatch[1], 60000);
        sendJson(res, 200, { status });
        return;
      }

      const respondMatch = /^\/api\/offers\/([^/]+)\/respond$/.exec(pathname);
      if (req.method === 'POST' && respondMatch) {
        if (!isLocalRequest(req.socket?.remoteAddress)) {
          sendJson(res, 403, { error: 'Only available on this computer' });
          return;
        }
        const body = await readJsonBody(req);
        const offer = transfers.respondToOffer(respondMatch[1], Boolean(body.accepted));
        sendJson(res, 200, { ok: true, status: offer.status });
        return;
      }

      // Cancel an incoming offer: from this machine's UI (receiver) or from the sender's server.
      const cancelOfferMatch = /^\/api\/offers\/([^/]+)\/cancel$/.exec(pathname);
      if (req.method === 'POST' && cancelOfferMatch) {
        const body = await readJsonBody(req);
        const offer = transfers.incomingOffers.get(cancelOfferMatch[1]);
        if (!offer) {
          sendJson(res, 404, { error: 'Offer not found' });
          return;
        }
        const remoteIp = normalizeRemoteIp(req);
        if (body.by === 'sender' && remoteIp === offer.sender.ip) {
          transfers.cancelIncoming(offer.id, 'sender');
        } else if (isLocalRequest(remoteIp)) {
          // Tell the sender first so it shows "canceled by receiver" rather than a network error.
          if (offer.sender.port) {
            await requestJson(`http://${offer.sender.ip}:${offer.sender.port}/api/transfers/${encodeURIComponent(offer.id)}/peer-canceled`, {
              method: 'POST',
              timeoutMs: 3000,
            }).catch(() => {});
          }
          transfers.cancelIncoming(offer.id, 'receiver');
        } else {
          sendJson(res, 403, { error: 'Not allowed' });
          return;
        }
        sendJson(res, 200, { ok: true, status: offer.status });
        return;
      }

      // Cancel an outgoing transfer from this machine's UI (sender).
      const cancelTransferMatch = /^\/api\/transfers\/([^/]+)\/cancel$/.exec(pathname);
      if (req.method === 'POST' && cancelTransferMatch) {
        if (!isLocalRequest(req.socket?.remoteAddress)) {
          sendJson(res, 403, { error: 'Only available on this computer' });
          return;
        }
        const transfer = transfers.outgoingTransfers.get(cancelTransferMatch[1]);
        if (!transfer) {
          sendJson(res, 404, { error: 'Transfer not found' });
          return;
        }
        // Tell the receiver first; aborting the stream before that would make it look like a failure there.
        transfer._canceling = true;
        await requestJson(`http://${transfer.peer.ip}:${transfer.peer.port}/api/offers/${encodeURIComponent(transfer.id)}/cancel`, {
          method: 'POST',
          body: { by: 'sender' },
          timeoutMs: 3000,
        }).catch(() => {});
        transfers.cancelOutgoing(transfer.id, 'sender');
        sendJson(res, 200, { ok: true, status: transfer.status });
        return;
      }

      // The receiver canceled: called by the receiver's server.
      const peerCanceledMatch = /^\/api\/transfers\/([^/]+)\/peer-canceled$/.exec(pathname);
      if (req.method === 'POST' && peerCanceledMatch) {
        const transfer = transfers.outgoingTransfers.get(peerCanceledMatch[1]);
        if (!transfer) {
          sendJson(res, 404, { error: 'Transfer not found' });
          return;
        }
        const remoteIp = normalizeRemoteIp(req);
        if (remoteIp !== transfer.peer.ip && !isLocalRequest(remoteIp)) {
          sendJson(res, 403, { error: 'Not allowed' });
          return;
        }
        transfers.cancelOutgoing(transfer.id, 'receiver');
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/transfers/clear-history') {
        if (!isLocalRequest(req.socket?.remoteAddress)) {
          sendJson(res, 403, { error: 'Only available on this computer' });
          return;
        }
        transfers.clearCompletedHistory();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/open-downloads') {
        if (!isLocalRequest(req.socket?.remoteAddress)) {
          sendJson(res, 403, { error: 'Only available on this computer' });
          return;
        }
        await fsp.mkdir(transfers.downloadDir, { recursive: true });
        openDirectoryInFileManager(transfers.downloadDir);
        sendJson(res, 200, { ok: true });
        return;
      }

      const uploadMatch = /^\/api\/upload\/([^/]+)\/(\d+)$/.exec(pathname);
      if (req.method === 'POST' && uploadMatch) {
        const offer = transfers.incomingOffers.get(uploadMatch[1]);
        const remoteIp = normalizeRemoteIp(req);
        if (offer?.sender?.ip && remoteIp !== offer.sender.ip && !isLocalRequest(remoteIp)) {
          sendJson(res, 403, { error: 'Not allowed' });
          req.resume();
          return;
        }
        const saved = await transfers.receiveFileStream(uploadMatch[1], Number(uploadMatch[2]), req);
        sendJson(res, 200, { ok: true, sha256: saved.sha256, size: saved.receivedBytes });
        return;
      }

      // Receiver UI: save a received file via the browser, or reveal it in the file manager.
      // Local-only so other LAN machines cannot pull files this machine received.
      const receivedMatch = /^\/api\/received\/([^/]+)\/(\d+)(\/reveal)?$/.exec(pathname);
      if (receivedMatch && (req.method === 'GET' || req.method === 'POST')) {
        if (!isLocalRequest(req.socket?.remoteAddress)) {
          sendJson(res, 403, { error: 'Only available on this computer' });
          return;
        }
        const file = transfers.getReceivedFile(receivedMatch[1], Number(receivedMatch[2]));
        if (!file) {
          sendJson(res, 404, { error: 'Received file not found' });
          return;
        }
        try {
          await fsp.access(file.savedPath);
        } catch {
          sendJson(res, 404, { error: 'File no longer exists on disk' });
          return;
        }
        if (receivedMatch[3] && req.method === 'POST') {
          revealInFileManager(file.savedPath);
          sendJson(res, 200, { ok: true });
          return;
        }
        if (!receivedMatch[3] && req.method === 'GET') {
          await serveFileWithRange(req, res, file.savedPath, file.name);
          return;
        }
      }

      // Share link routes
      if (req.method === 'POST' && pathname === '/api/shares') {
        if (!isLocalRequest(req.socket?.remoteAddress)) {
          sendJson(res, 403, { error: 'Only available on this computer' });
          return;
        }
        const body = await readJsonBody(req);
        const share = await transfers.createShare({
          filesMeta: body.files || [],
          staged: true,
        });
        const lanIp = getPrimaryLanIp();
        sendJson(res, 200, {
          token: share.token,
          url: `http://${lanIp}:${config.httpPort}/d/${share.token}`,
        });
        return;
      }

      const stageMatch = /^\/api\/shares\/([^/]+)\/files\/(\d+)$/.exec(pathname);
      if (req.method === 'POST' && stageMatch) {
        if (!isLocalRequest(req.socket?.remoteAddress)) {
          sendJson(res, 403, { error: 'Only available on this computer' });
          return;
        }
        const file = await transfers.stageShareFile(stageMatch[1], Number(stageMatch[2]), req);
        sendJson(res, 200, { ok: true, size: file.size });
        return;
      }

      const delShareMatch = /^\/api\/shares\/([^/]+)$/.exec(pathname);
      if (req.method === 'DELETE' && delShareMatch) {
        if (!isLocalRequest(req.socket?.remoteAddress)) {
          sendJson(res, 403, { error: 'Only available on this computer' });
          return;
        }
        const deleted = await transfers.deleteShare(delShareMatch[1]);
        sendJson(res, deleted ? 200 : 404, { ok: deleted });
        return;
      }

      const sharePageMatch = /^\/d\/([^/]+)$/.exec(pathname);
      if (req.method === 'GET' && sharePageMatch) {
        const share = transfers.shares.get(sharePageMatch[1]);
        if (!share) {
          res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><body style="background:#080d1a;color:#e2e8f0;font-family:system-ui,sans-serif;text-align:center;padding:64px 16px;"><h2>لینک منقضی شده یا وجود ندارد</h2></body></html>');
          return;
        }
        const totalSize = share.files.reduce((acc, f) => acc + (Number(f.size) || 0), 0);
        const readyCount = share.files.filter((f) => f.ready).length;
        const allReady = share.files.length > 0 && readyCount === share.files.length;
        const rows = share.files
          .map(
            (f) =>
              `<li style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 14px;border-bottom:1px solid rgba(180,155,240,.16);">
                <div style="min-width:0;overflow-wrap:anywhere;"><strong dir="ltr">${escapeHtml(f.relativePath)}</strong><div style="font-size:12px;color:#9aa6c0">${formatBytes(f.size)}</div></div>
                ${f.ready
                  ? `<a href="/d/${escapeHtml(share.token)}/${f.index}" style="flex-shrink:0;background:linear-gradient(135deg,#d5b8eb,#8f6ae8);color:#180c2e;padding:8px 14px;border-radius:9px;text-decoration:none;font-weight:700;font-size:13px;">دانلود</a>`
                  : `<span style="flex-shrink:0;color:#fbbf24;font-size:12px;">در حال آماده‌سازی...</span>`
                }
              </li>`
          )
          .join('');
        const zipBtn = allReady && share.files.length > 1
          ? `<a href="/d/${escapeHtml(share.token)}/zip" style="display:inline-block;margin-bottom:14px;background:#34d399;color:#052e22;padding:10px 16px;border-radius:10px;text-decoration:none;font-weight:700;font-size:13px;">دانلود همه به‌صورت ZIP (${formatBytes(totalSize)})</a>`
          : '';
        const pendingNotice = !allReady
          ? `<p style="margin:0 0 14px;padding:10px 12px;border-radius:10px;background:rgba(251,191,36,.12);border:1px solid rgba(251,191,36,.3);color:#fde68a;font-size:13px;">فایل‌ها در حال آماده‌سازی توسط فرستنده هستند (${readyCount}/${share.files.length})...</p>`
          : '';
        const html = `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${!allReady ? '<meta http-equiv="refresh" content="2">' : ''}<title>پرتاب — دانلود فایل</title>
        <style>@font-face{font-family:'Vazirmatn';src:url('/fonts/Vazirmatn-wght.woff2') format('woff2-variations'),url('/fonts/Vazirmatn-wght.woff2') format('woff2');font-weight:100 900;font-display:swap}</style></head>
        <body style="margin:0;background:linear-gradient(135deg,#0b0f1c,#121024);min-height:100vh;color:#f1f5f9;font-family:Vazirmatn,system-ui,Segoe UI,sans-serif;display:flex;justify-content:center;align-items:flex-start;padding:32px 16px;">
          <div style="width:100%;max-width:640px;background:rgba(16,21,38,.9);border:1px solid rgba(180,155,240,.24);border-radius:18px;padding:24px;">
            <div style="display:flex;align-items:center;gap:12px;margin-bottom:10px;">
              <img src="/icons/icon-192.png" alt="" width="40" height="40" />
              <div>
                <h1 style="margin:0;font-size:20px;">پرتاب</h1>
                <p style="margin:2px 0 0;color:#9aa6c0;font-size:12px;">انتقال مستقیم در شبکه داخلی • ${share.files.length} فایل (${formatBytes(totalSize)})</p>
              </div>
            </div>
            ${pendingNotice}${zipBtn}
            <ul style="list-style:none;margin:0;padding:0;border:1px solid rgba(180,155,240,.2);border-radius:12px;overflow:hidden;">${rows}</ul>
          </div>
        </body></html>`;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      const shareZipMatch = /^\/d\/([^/]+)\/zip$/.exec(pathname);
      if (req.method === 'GET' && shareZipMatch) {
        const share = transfers.shares.get(shareZipMatch[1]);
        if (!share || share.files.length === 0 || !share.files.every((f) => f.ready)) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Share archive not ready or not found');
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="partab-${share.token}.zip"`,
          'Cache-Control': 'no-store',
        });
        await streamStoreZip(res, share.files);
        return;
      }

      const shareDlMatch = /^\/d\/([^/]+)\/(\d+)$/.exec(pathname);
      if (req.method === 'GET' && shareDlMatch) {
        await transfers.serveShareFile(req, res, shareDlMatch[1], Number(shareDlMatch[2]));
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      if (!res.headersSent) {
        const status = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
        sendJson(res, status, { error: err.message || 'Internal server error' });
      } else {
        res.destroy();
      }
    }
  });

  // Disable request timeout so multi-GB LAN transfers never time out mid-stream
  server.requestTimeout = 0;
  server.headersTimeout = 60000;

  const keepAlive = setInterval(() => {
    for (const client of sseClients) {
      try {
        client.write(': ping\n\n');
      } catch {
        sseClients.delete(client);
      }
    }
  }, 15000);
  keepAlive.unref();

  server.on('close', () => clearInterval(keepAlive));

  return server;
}
