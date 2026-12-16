import assert from 'node:assert/strict';
import test from 'node:test';
import { checkFirewallRules, ensureWindowsFirewall, getRequiredRules, isProcessElevated } from '../src/firewall.js';

test('getRequiredRules builds UDP discovery and TCP transfer rules', () => {
  const rules = getRequiredRules({ discoveryPort: 41234, httpPort: 41235 });
  assert.equal(rules.length, 2);
  assert.deepEqual(rules[0], { name: 'Partab Discovery (UDP 41234)', protocol: 'UDP', port: 41234 });
  assert.deepEqual(rules[1], { name: 'Partab Transfer (TCP 41235)', protocol: 'TCP', port: 41235 });
});

test('ensureWindowsFirewall skips elevation when rules already exist', { skip: process.platform !== 'win32' }, async () => {
  const calls = [];
  const execMock = async (file, args) => {
    calls.push([file, args]);
    return { ok: true, code: 0, stdout: '', stderr: '' };
  };

  const res = await ensureWindowsFirewall({ discoveryPort: 41234, httpPort: 41235 }, execMock);
  assert.equal(res.ok, true);
  assert.equal(res.configuredNow, false);
  assert.equal(calls.length, 2); // Only the two netsh show rule checks
});

test('ensureWindowsFirewall requests single UAC run when non-admin and rules missing', { skip: process.platform !== 'win32' }, async () => {
  const added = new Set();
  const calls = [];

  const execMock = async (file, args) => {
    calls.push([file, args]);
    if (file === 'netsh' && args[2] === 'show') {
      const nameArg = args.find((a) => a.startsWith('name='));
      const ruleName = nameArg.slice(5);
      return { ok: added.has(ruleName), code: added.has(ruleName) ? 0 : 1 };
    }
    if (file === 'net' && args[0] === 'session') {
      return { ok: false, code: 5 };
    }
    if (file === 'powershell.exe') {
      added.add('Partab Discovery (UDP 41234)');
      added.add('Partab Transfer (TCP 41235)');
      return { ok: true, code: 0 };
    }
    return { ok: false, code: 1 };
  };

  const res = await ensureWindowsFirewall({ discoveryPort: 41234, httpPort: 41235 }, execMock);
  assert.equal(res.ok, true);
  assert.equal(res.configuredNow, true);
  assert.equal(calls.filter(([f]) => f === 'powershell.exe').length, 1);
});

test('checkFirewallRules reports missing rules when netsh returns non-zero', { skip: process.platform !== 'win32' }, async () => {
  const execMock = async () => ({ ok: false, code: 1 });
  const res = await checkFirewallRules({ discoveryPort: 41234, httpPort: 41235 }, execMock);
  assert.equal(res.ok, false);
  assert.equal(res.missing.length, 2);
});

test('isProcessElevated falls back to fltmc when net session fails', { skip: process.platform !== 'win32' }, async () => {
  const execAdminNoLanman = async (file) => ({ ok: file === 'fltmc', code: file === 'fltmc' ? 0 : 1 });
  assert.equal(await isProcessElevated(execAdminNoLanman), true);

  const execNonAdmin = async () => ({ ok: false, code: 5 });
  assert.equal(await isProcessElevated(execNonAdmin), false);
});
