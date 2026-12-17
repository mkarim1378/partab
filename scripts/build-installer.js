import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { buildExe } from './build-exe.js';
import { compileWindowHost, findCscExe, generateIcoFromPng } from './win-build-utils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const TMP_DIR = path.join(DIST_DIR, '.installer-tmp');
const SETUP_EXE = path.join(DIST_DIR, 'Partab-Setup.exe');

async function main() {
  if (process.platform !== 'win32') {
    throw new Error('Windows installer build is only supported on Windows.');
  }

  const cscExe = findCscExe();
  await fsp.rm(TMP_DIR, { recursive: true, force: true });
  await fsp.mkdir(TMP_DIR, { recursive: true });

  try {
    console.log('Step 1/5: Building fresh standalone partab.exe...');
    const stagedExe = path.join(TMP_DIR, 'partab.exe');
    await buildExe({ outPath: stagedExe, workDir: TMP_DIR });

    console.log('Step 2/5: Generating Windows .ico icon and native window host...');
    const icoPath = path.join(TMP_DIR, 'partab.ico');
    generateIcoFromPng(path.join(ROOT, 'public', 'icons', 'icon-512.png'), icoPath);
    const uiHostExe = path.join(TMP_DIR, 'partab-ui.exe');
    compileWindowHost({ rootDir: ROOT, icoPath, outPath: uiHostExe });

    console.log('Step 3/5: Compressing partab.exe payload...');
    const gzPath = path.join(TMP_DIR, 'partab.exe.gz');
    await pipeline(
      fs.createReadStream(stagedExe),
      zlib.createGzip({ level: 6 }),
      fs.createWriteStream(gzPath)
    );

    console.log('Step 4/5: Compiling uninstaller...');
    const uninstallExe = path.join(TMP_DIR, 'uninstall.exe');
    execFileSync(
      cscExe,
      [
        '/nologo',
        '/codepage:65001',
        '/utf8output',
        '/target:winexe',
        '/optimize+',
        `/win32icon:${icoPath}`,
        `/out:${uninstallExe}`,
        '/r:System.dll',
        '/r:System.Windows.Forms.dll',
        path.join(ROOT, 'scripts', 'installer', 'PartabUninstall.cs'),
      ],
      { stdio: 'inherit' }
    );

    console.log('Step 5/5: Compiling Partab-Setup.exe...');
    const fontRegular = path.join(ROOT, 'scripts', 'installer', 'Vazirmatn-Regular.ttf');
    const fontBold = path.join(ROOT, 'scripts', 'installer', 'Vazirmatn-Bold.ttf');
    const icon512 = path.join(ROOT, 'public', 'icons', 'icon-512.png');
    execFileSync(
      cscExe,
      [
        '/nologo',
        '/codepage:65001',
        '/utf8output',
        '/target:winexe',
        '/optimize+',
        `/win32icon:${icoPath}`,
        `/out:${SETUP_EXE}`,
        `/resource:${gzPath},partab.exe.gz`,
        `/resource:${icoPath},partab.ico`,
        `/resource:${icon512},icon-512.png`,
        `/resource:${uiHostExe},partab-ui.exe`,
        `/resource:${uninstallExe},uninstall.exe`,
        `/resource:${fontRegular},Vazirmatn-Regular.ttf`,
        `/resource:${fontBold},Vazirmatn-Bold.ttf`,
        '/r:System.dll',
        '/r:System.Drawing.dll',
        '/r:System.Windows.Forms.dll',
        path.join(ROOT, 'scripts', 'installer', 'PartabSetup.cs'),
      ],
      { stdio: 'inherit' }
    );

    const stat = await fsp.stat(SETUP_EXE);
    console.log(`\n[OK] Windows Installer ready: ${SETUP_EXE} (${(stat.size / (1024 * 1024)).toFixed(1)} MB)`);
  } finally {
    await fsp.rm(TMP_DIR, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error('Installer build failed:', err);
  process.exit(1);
});
