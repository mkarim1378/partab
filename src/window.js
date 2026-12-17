import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sea from 'node:sea';

/**
 * Candidate Windows paths for Chromium-based browsers supporting `--app=<url>`.
 */
export function getWindowsBrowserCandidates(env = process.env) {
  const pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const pf = env.ProgramFiles || 'C:\\Program Files';
  const local = env.LocalAppData || env.LOCALAPPDATA || '';

  return {
    chrome: [
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      local ? path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    ].filter(Boolean),
    edge: [
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      local ? path.join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : '',
    ].filter(Boolean),
    brave: [
      path.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      local ? path.join(local, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe') : '',
    ].filter(Boolean),
  };
}

function getDefaultWindowsBrowserOrder() {
  try {
    const out = execFileSync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\http\\UserChoice', '/v', 'ProgId'],
      { encoding: 'utf8', windowsHide: true, timeout: 1000 }
    );
    if (/ChromeHTML/i.test(out)) return ['chrome', 'edge', 'brave'];
    if (/MSEdgeHTM/i.test(out)) return ['edge', 'chrome', 'brave'];
    if (/BraveHTML/i.test(out)) return ['brave', 'edge', 'chrome'];
  } catch {
    // Ignore registry read failure.
  }
  return ['edge', 'chrome', 'brave'];
}

/**
 * Locate an installed Chromium browser binary on Windows to launch a dedicated app window.
 */
export function findChromiumAppBrowser({
  platform = process.platform,
  env = process.env,
  existsFn = fs.existsSync,
  order = platform === 'win32' ? getDefaultWindowsBrowserOrder() : [],
} = {}) {
  if (platform !== 'win32') return null;
  const candidates = getWindowsBrowserCandidates(env);
  for (const family of order) {
    for (const exePath of candidates[family] || []) {
      if (existsFn(exePath)) return exePath;
    }
  }
  return null;
}

/**
 * Resolve native frameless WebView2 window host (`partab-ui.exe`) and icon on Windows.
 * Prefers the installed sibling binary, or extracts embedded SEA assets into `<configDir>/bin`.
 */
export function resolveNativeWindowHost({
  platform = process.platform,
  configDir,
  execPath = process.execPath,
  isSea = sea.isSea(),
  getAssetFn = (name) => Buffer.from(sea.getRawAsset(name)),
  existsFn = fs.existsSync,
} = {}) {
  if (platform !== 'win32') return null;

  const execDir = path.dirname(execPath);
  const siblingExe = path.join(execDir, 'partab-ui.exe');
  const siblingIcon = path.join(execDir, 'partab.ico');
  if (existsFn(siblingExe)) {
    return {
      executable: siblingExe,
      iconPath: existsFn(siblingIcon) ? siblingIcon : '',
      relaunchExe: execPath,
    };
  }

  if (!isSea || !configDir) return null;

  try {
    const binDir = path.join(configDir, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const extractedExe = path.join(binDir, 'partab-ui.exe');
    const extractedIcon = path.join(binDir, 'partab.ico');

    const exeBuf = getAssetFn('partab-ui.exe');
    if (!existsFn(extractedExe) || fs.statSync(extractedExe).size !== exeBuf.length) {
      fs.writeFileSync(extractedExe, exeBuf);
    }
    const icoBuf = getAssetFn('partab.ico');
    if (!existsFn(extractedIcon) || fs.statSync(extractedIcon).size !== icoBuf.length) {
      fs.writeFileSync(extractedIcon, icoBuf);
    }
    return {
      executable: extractedExe,
      iconPath: extractedIcon,
      relaunchExe: execPath,
    };
  } catch {
    return null;
  }
}

/**
 * Open Partab in a dedicated standalone desktop window (native WebView2 frameless host on Windows,
 * falling back to Chromium `--app` mode or the OS default browser).
 */
export function openAppWindow(url, { configDir } = {}) {
  if (process.platform === 'win32') {
    const nativeHost = resolveNativeWindowHost({ configDir });
    if (nativeHost) {
      const args = [`--url=${url}`, `--relaunch=${nativeHost.relaunchExe}`, '--launched-by-server'];
      if (configDir) {
        args.push(`--user-data-dir=${path.join(configDir, 'webview2-profile')}`);
      }
      if (nativeHost.iconPath) {
        args.push(`--icon=${nativeHost.iconPath}`);
      }
      const child = spawn(nativeHost.executable, args, { detached: true, stdio: 'ignore', windowsHide: true });
      child.on('error', () => {});
      child.unref();
      return { mode: 'native-webview', executable: nativeHost.executable };
    }

    const browserExe = findChromiumAppBrowser();
    if (browserExe) {
      const args = [`--app=${url}`, '--no-first-run', '--no-default-browser-check', '--window-size=1080,780'];
      if (configDir) {
        args.push(`--user-data-dir=${path.join(configDir, 'app-profile')}`);
      }
      const child = spawn(browserExe, args, { detached: true, stdio: 'ignore', windowsHide: true });
      child.on('error', () => {});
      child.unref();
      return { mode: 'app-window', executable: browserExe };
    }
    const child = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.on('error', () => {});
    child.unref();
    return { mode: 'browser', executable: 'rundll32.exe' };
  }

  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
  return { mode: 'browser', executable: cmd };
}
