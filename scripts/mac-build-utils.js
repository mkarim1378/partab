import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const ICONSET_SPECS = [
  ['icon_16x16.png', 16],
  ['icon_16x16@2x.png', 32],
  ['icon_32x32.png', 32],
  ['icon_32x32@2x.png', 64],
  ['icon_128x128.png', 128],
  ['icon_128x128@2x.png', 256],
  ['icon_256x256.png', 256],
  ['icon_256x256@2x.png', 512],
  ['icon_512x512.png', 512],
  ['icon_512x512@2x.png', 1024],
];

export function getSwiftTarget(arch = process.arch) {
  if (arch === 'arm64') return 'arm64-apple-macos12.0';
  if (arch === 'x64' || arch === 'x86_64') return 'x86_64-apple-macos12.0';
  throw new Error(`Unsupported macOS architecture: ${arch}`);
}

/**
 * Generate a macOS .icns icon bundle from a 512x512 PNG using built-in `sips` and `iconutil`.
 */
export function generateIcnsFromPng(pngPath, icnsPath, workDir = path.dirname(icnsPath)) {
  const iconsetDir = path.join(workDir, 'Partab.iconset');
  fs.rmSync(iconsetDir, { recursive: true, force: true });
  fs.mkdirSync(iconsetDir, { recursive: true });

  try {
    for (const [filename, size] of ICONSET_SPECS) {
      execFileSync('sips', ['-z', String(size), String(size), pngPath, '--out', path.join(iconsetDir, filename)], {
        stdio: 'ignore',
      });
    }
    execFileSync('iconutil', ['-c', 'icns', iconsetDir, '-o', icnsPath], { stdio: 'inherit' });
  } finally {
    fs.rmSync(iconsetDir, { recursive: true, force: true });
  }
}

/**
 * Compile the native WKWebView host (`PartabWindow.swift`) with `swiftc`.
 * Supports `arm64`, `x64`, or `universal` (combines both slices with `lipo`).
 */
export function compileMacWindowHost({ rootDir, outPath, arch = process.arch }) {
  const swiftSrc = path.join(rootDir, 'scripts', 'window', 'PartabWindow.swift');
  const compileSingle = (targetArch, dest) => {
    execFileSync(
      'swiftc',
      [
        '-O',
        '-target',
        getSwiftTarget(targetArch),
        '-framework',
        'AppKit',
        '-framework',
        'WebKit',
        '-o',
        dest,
        swiftSrc,
      ],
      { stdio: 'inherit' }
    );
  };

  if (arch === 'universal') {
    const armOut = `${outPath}.arm64`;
    const x64Out = `${outPath}.x64`;
    try {
      compileSingle('arm64', armOut);
      compileSingle('x64', x64Out);
      execFileSync('lipo', ['-create', '-output', outPath, armOut, x64Out], { stdio: 'inherit' });
    } finally {
      fs.rmSync(armOut, { force: true });
      fs.rmSync(x64Out, { force: true });
    }
  } else {
    compileSingle(arch, outPath);
  }
  fs.chmodSync(outPath, 0o755);
}

export function removeCodeSignature(binaryPath) {
  execFileSync('codesign', ['--remove-signature', binaryPath], { stdio: 'inherit' });
}

export function codesignPath(targetPath, { identity = '-', deep = false, entitlementsPath = '' } = {}) {
  const args = ['--force', '--sign', identity];
  if (deep) args.push('--deep');
  if (identity !== '-') {
    args.push('--options', 'runtime', '--timestamp');
  }
  if (entitlementsPath) {
    args.push('--entitlements', entitlementsPath);
  }
  args.push(targetPath);
  execFileSync('codesign', args, { stdio: 'inherit' });
}
