import { execFileSync } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { inject } from 'postject';
import { PUBLIC_ASSETS } from '../src/assets.js';
import { codesignPath, compileMacWindowHost, removeCodeSignature } from './mac-build-utils.js';
import { compileWindowHost, generateIcoFromPng } from './win-build-utils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DEFAULT_DIST_DIR = path.join(ROOT, 'dist');
const DEFAULT_EXE_NAME = process.platform === 'win32' ? 'partab.exe' : 'partab';

/**
 * Switch the PE header subsystem from console (3) to Windows GUI (2) so the exe
 * starts without a console window. Logs go to %APPDATA%\Partab\partab.log instead.
 */
async function setWindowsGuiSubsystem(exePath) {
  const fh = await fsp.open(exePath, 'r+');
  try {
    const header = Buffer.alloc(4);
    await fh.read(header, 0, 4, 0x3c);
    const peOffset = header.readUInt32LE(0);
    const sig = Buffer.alloc(4);
    await fh.read(sig, 0, 4, peOffset);
    if (sig.readUInt32LE(0) !== 0x00004550) throw new Error('Not a PE executable'); // 'PE' + two zero bytes
    // Subsystem lives at offset 68 of the optional header, which follows the 20-byte COFF header.
    const subsystemOffset = peOffset + 4 + 20 + 68;
    const sub = Buffer.alloc(2);
    await fh.read(sub, 0, 2, subsystemOffset);
    if (sub.readUInt16LE(0) !== 3) throw new Error(`Unexpected PE subsystem ${sub.readUInt16LE(0)}`);
    sub.writeUInt16LE(2, 0);
    await fh.write(sub, 0, 2, subsystemOffset);
  } finally {
    await fh.close();
  }
}

export async function buildExe({
  outPath = path.join(DEFAULT_DIST_DIR, DEFAULT_EXE_NAME),
  workDir = path.dirname(outPath),
} = {}) {
  const bundlePath = path.join(workDir, 'partab.cjs');
  const seaConfigPath = path.join(workDir, 'sea-config.json');
  const blobPath = path.join(workDir, 'partab.blob');
  const icoPath = path.join(workDir, 'partab.ico');
  const uiHostPath = path.join(workDir, 'partab-ui.exe');
  const uiMacHostPath = path.join(workDir, 'partab-ui');

  await fsp.mkdir(path.dirname(outPath), { recursive: true });
  await fsp.mkdir(workDir, { recursive: true });

  const seaAssets = Object.fromEntries(
    Object.values(PUBLIC_ASSETS).map((rel) => [rel, path.join(ROOT, 'public', rel)])
  );

  if (process.platform === 'win32') {
    console.log('0/4 Building native Partab desktop window host (partab-ui.exe)...');
    generateIcoFromPng(path.join(ROOT, 'public', 'icons', 'icon-512.png'), icoPath);
    compileWindowHost({ rootDir: ROOT, icoPath, outPath: uiHostPath });
    seaAssets['partab.ico'] = icoPath;
    seaAssets['partab-ui.exe'] = uiHostPath;
  } else if (process.platform === 'darwin') {
    console.log('0/4 Building native macOS Partab desktop window host (partab-ui)...');
    compileMacWindowHost({ rootDir: ROOT, outPath: uiMacHostPath });
    seaAssets['partab-ui'] = uiMacHostPath;
  }

  console.log('1/4 Bundling Partab into single CommonJS entry...');
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'index.js')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    outfile: bundlePath,
    define: {
      'import.meta.url': 'undefined',
    },
  });

  console.log('2/4 Generating Node SEA blob with embedded UI assets...');
  const seaConfig = {
    main: bundlePath,
    output: blobPath,
    disableExperimentalSEAWarning: true,
    useCodeCache: true,
    assets: seaAssets,
  };
  await fsp.writeFile(seaConfigPath, JSON.stringify(seaConfig, null, 2));
  execFileSync(process.execPath, ['--experimental-sea-config', seaConfigPath], { stdio: 'inherit' });

  console.log(`3/4 Creating standalone binary ${path.basename(outPath)}...`);
  await fsp.copyFile(process.execPath, outPath);

  if (process.platform === 'darwin') {
    removeCodeSignature(outPath);
  }

  const blobData = await fsp.readFile(blobPath);
  await inject(outPath, 'NODE_SEA_BLOB', blobData, {
    sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
    machoSegmentName: process.platform === 'darwin' ? 'NODE_SEA' : undefined,
    overwrite: true,
  });

  if (process.platform === 'win32') {
    await setWindowsGuiSubsystem(outPath);
    console.log('    Marked as a windowed app (no console window).');
  } else if (process.platform === 'darwin') {
    await fsp.chmod(outPath, 0o755);
    codesignPath(outPath, { identity: process.env.APPLE_SIGNING_IDENTITY || '-' });
    console.log('    Signed standalone Mach-O binary for macOS.');
  }

  console.log('4/4 Cleaning temporary build artifacts...');
  await Promise.all([
    fsp.rm(bundlePath, { force: true }),
    fsp.rm(seaConfigPath, { force: true }),
    fsp.rm(blobPath, { force: true }),
    fsp.rm(icoPath, { force: true }),
    fsp.rm(uiHostPath, { force: true }),
    fsp.rm(uiMacHostPath, { force: true }),
  ]);

  const stat = await fsp.stat(outPath);
  console.log(`\n[OK] Standalone executable ready: ${outPath} (${(stat.size / (1024 * 1024)).toFixed(1)} MB)`);
  return outPath;
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) {
  buildExe().catch((err) => {
    console.error('Build failed:', err);
    process.exit(1);
  });
}
