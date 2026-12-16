import crypto from 'node:crypto';
import dgram from 'node:dgram';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import { getLocalLanInterfaces, getPrimaryLanIp } from './network.js';

function ipToInt(ip) {
  const parts = String(ip || '').split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function scorePeerAddress(addr, localIfaces, advertisedIp) {
  const addrInt = ipToInt(addr);
  if (addrInt === null) return -1;
  let score = 0;
  if (addr === advertisedIp) score += 50;
  for (const iface of localIfaces) {
    const ifaceInt = ipToInt(iface.address);
    const maskInt = ipToInt(iface.netmask);
    if (ifaceInt !== null && maskInt !== null && ((addrInt & maskInt) === (ifaceInt & maskInt))) {
      score = Math.max(score, iface.score + (addr === advertisedIp ? 50 : 0));
    }
  }
  return score;
}

/**
 * UDP broadcast peer discovery service for same-subnet LAN peers.
 */
export class PeerDiscovery extends EventEmitter {
  constructor({ id, name, httpPort, discoveryPort, heartbeatMs = 3000, peerTtlMs = 10000, bindAddress = '0.0.0.0' }) {
    super();
    this.id = id || crypto.randomUUID();
    this.name = name || os.hostname();
    this.httpPort = httpPort;
    this.discoveryPort = discoveryPort;
    this.heartbeatMs = heartbeatMs;
    this.peerTtlMs = peerTtlMs;
    this.bindAddress = bindAddress;
    this.peers = new Map();
    this.socket = null;
    this.heartbeatTimer = null;
    this.cleanupTimer = null;
  }

  /**
   * Bind UDP socket and start periodic LAN announcements.
   */
  async start() {
    this.socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

    this.socket.on('message', (buf, rinfo) => {
      this._handleMessage(buf, rinfo);
    });

    this.socket.on('error', (err) => {
      this.emit('error', err);
    });

    await new Promise((resolve, reject) => {
      this.socket.once('error', reject);
      this.socket.bind(this.discoveryPort, this.bindAddress, () => {
        this.socket.removeListener('error', reject);
        try {
          this.socket.setBroadcast(true);
        } catch {
          // Ignore if socket closed immediately during test teardown
        }
        resolve();
      });
    });

    this.announce();
    this.heartbeatTimer = setInterval(() => this.announce(), this.heartbeatMs);
    this.cleanupTimer = setInterval(() => this._pruneExpired(), Math.max(1000, Math.floor(this.peerTtlMs / 2)));
  }

  /**
   * Broadcast presence packet across active LAN subnet broadcast addresses.
   */
  announce() {
    if (!this.socket) return;
    const payload = Buffer.from(JSON.stringify({
      type: 'partab:hello',
      id: this.id,
      name: this.name,
      hostname: os.hostname(),
      ip: getPrimaryLanIp(),
      port: this.httpPort,
      platform: process.platform,
    }));

    const targets = new Set(getLocalLanInterfaces().map((iface) => iface.broadcast));
    targets.add('255.255.255.255');

    for (const target of targets) {
      this.socket.send(payload, 0, payload.length, this.discoveryPort, target, () => {});
    }
  }

  /**
   * Return sorted list of currently active peers.
   */
  getPeers() {
    return Array.from(this.peers.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Broadcast departure notice and close discovery socket.
   */
  async stop() {
    clearInterval(this.heartbeatTimer);
    clearInterval(this.cleanupTimer);

    if (this.socket) {
      const byePayload = Buffer.from(JSON.stringify({ type: 'partab:bye', id: this.id }));
      const targets = new Set(getLocalLanInterfaces().map((iface) => iface.broadcast));
      targets.add('255.255.255.255');

      await Promise.all(
        Array.from(targets).map(
          (target) =>
            new Promise((resolve) => {
              try {
                this.socket.send(byePayload, 0, byePayload.length, this.discoveryPort, target, () => resolve());
              } catch {
                resolve();
              }
            })
        )
      );

      await new Promise((resolve) => {
        try {
          this.socket.close(() => resolve());
        } catch {
          resolve();
        }
      });
      this.socket = null;
    }
  }

  _handleMessage(buf, rinfo) {
    let msg;
    try {
      msg = JSON.parse(buf.toString('utf8'));
    } catch {
      return;
    }

    if (!msg || typeof msg.id !== 'string' || msg.id === this.id) return;

    if (msg.type === 'partab:bye') {
      if (this.peers.delete(msg.id)) {
        this.emit('peers', this.getPeers());
      }
      return;
    }

    if (msg.type !== 'partab:hello' || !msg.port) return;

    const incomingIp = rinfo.address || msg.ip;
    const now = Date.now();
    const existing = this.peers.get(msg.id);
    let chosenIp = incomingIp;
    let primaryIpSeenAt = now;

    if (existing && existing.ip !== incomingIp) {
      const localIfaces = getLocalLanInterfaces();
      const existingScore = scorePeerAddress(existing.ip, localIfaces, msg.ip);
      const incomingScore = scorePeerAddress(incomingIp, localIfaces, msg.ip);
      const staleThreshold = Math.max(2000, this.heartbeatMs * 2.5);
      const existingFresh = now - (existing._primaryIpSeenAt || existing.lastSeen) <= staleThreshold;
      if (existingFresh && existingScore > incomingScore) {
        chosenIp = existing.ip;
        primaryIpSeenAt = existing._primaryIpSeenAt || existing.lastSeen;
      }
    }

    const peer = {
      id: msg.id,
      name: String(msg.name || rinfo.address).slice(0, 64),
      hostname: String(msg.hostname || '').slice(0, 64),
      ip: chosenIp,
      port: Number(msg.port),
      platform: String(msg.platform || 'unknown'),
      lastSeen: now,
      _primaryIpSeenAt: primaryIpSeenAt,
    };

    const changed = !existing
      || existing.name !== peer.name
      || existing.ip !== peer.ip
      || existing.port !== peer.port;

    this.peers.set(msg.id, peer);
    if (changed) {
      this.emit('peers', this.getPeers());
    }
  }

  _pruneExpired() {
    const now = Date.now();
    let changed = false;
    for (const [id, peer] of this.peers.entries()) {
      if (now - peer.lastSeen > this.peerTtlMs) {
        this.peers.delete(id);
        changed = true;
      }
    }
    if (changed) {
      this.emit('peers', this.getPeers());
    }
  }
}
