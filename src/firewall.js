import { execFile } from 'node:child_process';

/**
 * Execute a system command asynchronously and return exit status and output.
 */
export function defaultExec(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
        stdout: stdout || '',
        stderr: stderr || '',
      });
    });
  });
}

/**
 * Build the required Windows Firewall rule descriptors for Partab ports.
 */
export function getRequiredRules({ discoveryPort, httpPort }) {
  return [
    { name: `Partab Discovery (UDP ${discoveryPort})`, protocol: 'UDP', port: Number(discoveryPort) },
    { name: `Partab Transfer (TCP ${httpPort})`, protocol: 'TCP', port: Number(httpPort) },
  ];
}

/**
 * Check which Partab inbound rules are already present in Windows Firewall.
 */
export async function checkFirewallRules({ discoveryPort, httpPort }, execFn = defaultExec) {
  if (process.platform !== 'win32') {
    return { supported: false, ok: true, missing: [] };
  }

  const rules = getRequiredRules({ discoveryPort, httpPort });
  const missing = [];

  for (const rule of rules) {
    const res = await execFn('netsh', ['advfirewall', 'firewall', 'show', 'rule', `name=${rule.name}`]);
    if (!res.ok) {
      missing.push(rule);
    }
  }

  return {
    supported: true,
    ok: missing.length === 0,
    missing,
  };
}

/**
 * Ensure Windows Firewall allows inbound traffic for Partab discovery and HTTP transfer.
 * Requests a single UAC elevation prompt only when rules are missing and process is not admin.
 */
export async function ensureWindowsFirewall({ discoveryPort, httpPort }, execFn = defaultExec) {
  const status = await checkFirewallRules({ discoveryPort, httpPort }, execFn);
  if (!status.supported || status.ok) {
    return { ...status, configuredNow: false };
  }

  const adminCheck = await execFn('net', ['session']);
  if (adminCheck.ok) {
    for (const rule of status.missing) {
      await execFn('netsh', [
        'advfirewall',
        'firewall',
        'add',
        'rule',
        `name=${rule.name}`,
        'dir=in',
        'action=allow',
        `protocol=${rule.protocol}`,
        `localport=${rule.port}`,
        'profile=any',
      ]);
    }
  } else {
    const scriptLines = status.missing.map(
      (rule) =>
        `netsh advfirewall firewall add rule name="${rule.name}" dir=in action=allow protocol=${rule.protocol} localport=${rule.port} profile=any | Out-Null`
    );
    const encoded = Buffer.from(scriptLines.join('\n'), 'utf16le').toString('base64');
    await execFn('powershell.exe', [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      `Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand ${encoded}' -Verb RunAs -Wait`,
    ]);
  }

  const after = await checkFirewallRules({ discoveryPort, httpPort }, execFn);
  return {
    ...after,
    configuredNow: after.ok,
  };
}
