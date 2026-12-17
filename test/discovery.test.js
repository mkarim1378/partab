import dgram from 'node:dgram';
import assert from 'node:assert/strict';
import test from 'node:test';
import { PeerDiscovery } from '../src/discovery.js';
import { computeBroadcast, getLocalLanInterfaces } from '../src/network.js';

test('computeBroadcast calculates directed broadcast correctly', () => {
  assert.equal(computeBroadcast('172.20.20.26', '255.255.255.0'), '172.20.20.255');
  assert.equal(computeBroadcast('10.0.1.5', '255.255.0.0'), '10.0.255.255');
});

test('getLocalLanInterfaces prioritizes physical Ethernet over virtual/VPN adapters', () => {
  const mockIfaces = {
    'OpenVPN Connect DCO Adapter': [
      { family: 'IPv4', internal: false, address: '10.8.0.2', netmask: '255.255.255.0', mac: '00:ff:00:00:00:01' },
    ],
    Ethernet: [
      { family: 'IPv4', internal: false, address: '172.20.20.26', netmask: '255.255.255.0', mac: '34:5a:60:3c:e0:b2' },
    ],
    Loopback: [
      { family: 'IPv4', internal: true, address: '127.0.0.1', netmask: '255.0.0.0', mac: '00:00:00:00:00:00' },
    ],
  };

  const ranked = getLocalLanInterfaces(mockIfaces);
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].name, 'Ethernet');
  assert.equal(ranked[0].broadcast, '172.20.20.255');
});

test('getLocalLanInterfaces prioritizes macOS en0 over awdl/utun/bridge virtual interfaces', () => {
  const mockIfaces = {
    awdl0: [
      { family: 'IPv4', internal: false, address: '192.168.50.1', netmask: '255.255.255.0', mac: '00:11:22:33:44:01' },
    ],
    utun4: [
      { family: 'IPv4', internal: false, address: '10.9.0.2', netmask: '255.255.255.0', mac: '00:11:22:33:44:02' },
    ],
    bridge0: [
      { family: 'IPv4', internal: false, address: '192.168.64.1', netmask: '255.255.255.0', mac: '00:11:22:33:44:03' },
    ],
    en0: [
      { family: 'IPv4', internal: false, address: '192.168.1.42', netmask: '255.255.255.0', mac: '00:11:22:33:44:04' },
    ],
  };

  const ranked = getLocalLanInterfaces(mockIfaces);
  assert.equal(ranked[0].name, 'en0');
  assert.equal(ranked[0].address, '192.168.1.42');
});

test('PeerDiscovery discovers peers and removes them on bye', async () => {
  const port = 49234;
  const peerA = new PeerDiscovery({
    id: 'peer-a',
    name: 'Alpha',
    httpPort: 49235,
    discoveryPort: port,
    heartbeatMs: 60000,
    peerTtlMs: 5000,
    bindAddress: '127.0.0.1',
  });
  const sender = dgram.createSocket('udp4');

  const sendPacket = (obj) =>
    new Promise((resolve) => {
      const buf = Buffer.from(JSON.stringify(obj));
      sender.send(buf, 0, buf.length, port, '127.0.0.1', resolve);
    });

  try {
    await peerA.start();

    await sendPacket({
      type: 'partab:hello',
      id: 'peer-b',
      name: 'Beta',
      ip: '127.0.0.1',
      port: 49236,
      platform: 'win32',
    });

    await new Promise((resolve) => setTimeout(resolve, 60));
    const discovered = peerA.getPeers();
    assert.equal(discovered.length, 1);
    assert.equal(discovered[0].name, 'Beta');
    assert.equal(discovered[0].port, 49236);

    await sendPacket({ type: 'partab:bye', id: 'peer-b' });
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(peerA.getPeers().length, 0);
  } finally {
    sender.close();
    await peerA.stop();
  }
});

test('PeerDiscovery keeps preferred primary IP when secondary NIC packets arrive for same peer', () => {
  const discovery = new PeerDiscovery({
    id: 'self-id',
    name: 'Self',
    httpPort: 41235,
    discoveryPort: 41234,
    heartbeatMs: 3000,
    peerTtlMs: 10000,
  });
  const payload = Buffer.from(JSON.stringify({
    type: 'partab:hello',
    id: 'peer-multi',
    name: 'MultiNicPeer',
    ip: '192.168.1.50',
    port: 41235,
    platform: 'win32',
  }));
  // First packet arrives from the peer's advertised primary IP
  discovery._handleMessage(payload, { address: '192.168.1.50' });
  assert.equal(discovery.getPeers()[0].ip, '192.168.1.50');

  // Second packet arrives from a secondary/VPN IP — should not oscillate away from primary IP
  discovery._handleMessage(payload, { address: '10.8.0.50' });
  assert.equal(discovery.getPeers()[0].ip, '192.168.1.50');
});
