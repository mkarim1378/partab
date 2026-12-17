import os from 'node:os';

const VIRTUAL_NAME_PATTERN = /(loopback|tap|tun|utun|openvpn|anyconnect|vmware|virtualbox|vbox|vethernet|hyper-v|wsl|docker|zerotier|tailscale|hamachi|awdl|llw|bridge|anpi|^gif\d*$|^stf\d*$)/i;

/**
 * Compute IPv4 directed broadcast address from IP and subnet mask.
 */
export function computeBroadcast(address, netmask) {
  const ipParts = address.split('.').map(Number);
  const maskParts = netmask.split('.').map(Number);
  return ipParts.map((oct, i) => (oct | (~maskParts[i] & 0xff)) >>> 0).join('.');
}

/**
 * Score network interface priority so physical LAN adapters beat virtual/VPN ones.
 */
function scoreInterface(name, address) {
  let score = 0;
  if (!VIRTUAL_NAME_PATTERN.test(name)) score += 100;
  if (/ethernet/i.test(name) || /^en0$/i.test(name)) score += 20;
  else if (/^en\d+$/i.test(name)) score += 15;
  if (/wi-fi|wlan/i.test(name)) score += 10;
  if (address.startsWith('192.168.') || address.startsWith('10.') || /^172\.(1[6-9]|2\d|3[01])\./.test(address)) {
    score += 30;
  }
  return score;
}

/**
 * Return active non-internal IPv4 LAN interfaces sorted by preference.
 */
export function getLocalLanInterfaces(interfacesMap = os.networkInterfaces()) {
  const results = [];

  for (const [name, addrs] of Object.entries(interfacesMap)) {
    if (!addrs) continue;
    for (const info of addrs) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (info.address.startsWith('169.254.')) continue; // Ignore APIPA link-local
      results.push({
        name,
        address: info.address,
        netmask: info.netmask,
        broadcast: computeBroadcast(info.address, info.netmask),
        mac: info.mac,
        score: scoreInterface(name, info.address),
      });
    }
  }

  return results.sort((a, b) => b.score - a.score);
}

/**
 * Return the preferred primary LAN IPv4 address, falling back to 127.0.0.1.
 */
export function getPrimaryLanIp(interfacesMap) {
  const list = getLocalLanInterfaces(interfacesMap);
  return list[0]?.address || '127.0.0.1';
}
