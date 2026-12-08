import os from 'node:os';
import path from 'node:path';

export const DEFAULT_DISCOVERY_PORT = 41234;
export const DEFAULT_HTTP_PORT = 41235;
export const PEER_HEARTBEAT_MS = 3000;
export const PEER_TTL_MS = 10000;
export const STREAM_HIGH_WATER_MARK = 1024 * 1024; // 1 MiB chunks for high-throughput LAN streaming

/**
 * Resolve runtime configuration from environment variables and CLI flags.
 */
export function loadConfig(argv = process.argv.slice(2)) {
  const noOpen = argv.includes('--no-open');
  const noFirewall = argv.includes('--no-firewall') || process.env.PARTAB_NO_FIREWALL === '1';
  const httpPort = Number(process.env.PARTAB_PORT) || DEFAULT_HTTP_PORT;
  const discoveryPort = Number(process.env.PARTAB_DISCOVERY_PORT) || DEFAULT_DISCOVERY_PORT;
  const displayName = process.env.PARTAB_NAME || os.hostname();
  const downloadDir = process.env.PARTAB_DOWNLOAD_DIR
    || path.join(os.homedir(), 'Downloads', 'Partab');

  return {
    httpPort,
    discoveryPort,
    displayName,
    downloadDir,
    noOpen,
    noFirewall,
    heartbeatMs: PEER_HEARTBEAT_MS,
    peerTtlMs: PEER_TTL_MS,
  };
}
