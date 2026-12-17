import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildExe } from './build-exe.js';
import { codesignPath, compileMacWindowHost, generateIcnsFromPng } from './mac-build-utils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildInfoPlist({
  version = '0.1.0',
  bundleId = 'ir.partab.app',
  appName = 'Partab',
  executable = 'partab-ui',
  iconFile = 'partab.icns',
} = {}) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>CFBundleDevelopmentRegion</key>',
    '  <string>en</string>',
    '  <key>CFBundleDisplayName</key>',
    `  <string>${escapeXml(appName)}</string>`,
    '  <key>CFBundleExecutable</key>',
    `  <string>${escapeXml(executable)}</string>`,
    '  <key>CFBundleIconFile</key>',
    `  <string>${escapeXml(iconFile)}</string>`,
    '  <key>CFBundleIdentifier</key>',
    `  <string>${escapeXml(bundleId)}</string>`,
    '  <key>CFBundleInfoDictionaryVersion</key>',
    '  <string>6.0</string>',
    '  <key>CFBundleName</key>',
    `  <string>${escapeXml(appName)}</string>`,
    '  <key>CFBundlePackageType</key>',
    '  <string>APPL</string>',
    '  <key>CFBundleShortVersionString</key>',
    `  <string>${escapeXml(version)}</string>`,
    '  <key>CFBundleVersion</key>',
    `  <string>${escapeXml(version)}</string>`,
    '  <key>LSMinimumSystemVersion</key>',
    '  <string>12.0</string>',
    '  <key>NSHighResolutionCapable</key>',
    '  <true/>',
    '  <key>NSAppTransportSecurity</key>',
    '  <dict>',
    '    <key>NSAllowsLocalNetworking</key>',
    '    <true/>',
    '  </dict>',
    '  <key>NSLocalNetworkUsageDescription</key>',
    '  <string>پرتاب برای شناسایی سیستم‌های هم‌تیمی در شبکه داخلی (LAN) و انتقال مستقیم فایل به دسترسی شبکه محلی نیاز دارد.</string>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

export async function buildMacApp({
  distDir = DIST_DIR,
  arch = process.arch,
  identity = process.env.APPLE_SIGNING_IDENTITY || '-',
} = {}) {
  if (process.platform !== 'darwin') {
    throw new Error('macOS .app and .dmg packaging is only supported on macOS.');
  }

  const pkg = JSON.parse(await fsp.readFile(path.join(ROOT, 'package.json'), 'utf8'));
  const version = pkg.version || '0.1.0';

  const appPath = path.join(distDir, 'Partab.app');
  const contentsDir = path.join(appPath, 'Contents');
  const macosDir = path.join(contentsDir, 'MacOS');
  const resourcesDir = path.join(contentsDir, 'Resources');
  const workDir = path.join(distDir, '.mac-build-tmp');
  const dmgStageDir = path.join(workDir, 'dmg-stage');
  const dmgName = `Partab-${version}-macos-${arch}.dmg`;
  const dmgPath = path.join(distDir, dmgName);

  await fsp.rm(appPath, { recursive: true, force: true });
  await fsp.rm(workDir, { recursive: true, force: true });
  await fsp.rm(dmgPath, { force: true });

  await fsp.mkdir(macosDir, { recursive: true });
  await fsp.mkdir(resourcesDir, { recursive: true });
  await fsp.mkdir(dmgStageDir, { recursive: true });

  try {
    console.log('Step 1/5: Building standalone Partab server binary (SEA)...');
    const serverBinPath = path.join(macosDir, 'partab');
    await buildExe({ outPath: serverBinPath, workDir });

    console.log('Step 2/5: Compiling native WKWebView host (partab-ui)...');
    const uiBinPath = path.join(macosDir, 'partab-ui');
    compileMacWindowHost({ rootDir: ROOT, outPath: uiBinPath, arch });

    console.log('Step 3/5: Generating macOS .icns icon and Info.plist...');
    const icnsPath = path.join(resourcesDir, 'partab.icns');
    generateIcnsFromPng(path.join(ROOT, 'public', 'icons', 'icon-512.png'), icnsPath, workDir);
    await fsp.writeFile(path.join(contentsDir, 'Info.plist'), buildInfoPlist({ version }), 'utf8');

    console.log('Step 4/5: Signing Partab.app bundle...');
    codesignPath(serverBinPath, { identity });
    codesignPath(uiBinPath, { identity });
    codesignPath(appPath, { identity, deep: true });

    console.log(`Step 5/5: Creating ${dmgName}...`);
    const stagedApp = path.join(dmgStageDir, 'Partab.app');
    execFileSync('cp', ['-R', appPath, stagedApp], { stdio: 'inherit' });
    fs.symlinkSync('/Applications', path.join(dmgStageDir, 'Applications'));
    execFileSync(
      'hdiutil',
      ['create', '-volname', 'Partab', '-srcfolder', dmgStageDir, '-ov', '-format', 'UDZO', dmgPath],
      { stdio: 'inherit' }
    );

    const stat = await fsp.stat(dmgPath);
    console.log(`\n[OK] macOS app bundle: ${appPath}`);
    console.log(`[OK] macOS DMG ready : ${dmgPath} (${(stat.size / (1024 * 1024)).toFixed(1)} MB)`);
    return { appPath, dmgPath };
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) {
  buildMacApp().catch((err) => {
    console.error('macOS packaging failed:', err);
    process.exit(1);
  });
}
