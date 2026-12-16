import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { buildExe } from './build-exe.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const TMP_DIR = path.join(DIST_DIR, '.installer-tmp');
const SETUP_EXE = path.join(DIST_DIR, 'Partab-Setup.exe');

function findCscExe() {
  const candidates = [
    path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('Could not find .NET Framework csc.exe (required to build Windows installer).');
}

/**
 * Generate a multi-size Windows .ico (16, 32, 48 BGRA DIB + 256 PNG) from icon-512.png
 * using built-in Windows .NET System.Drawing so csc.exe /win32icon and Explorer accept it cleanly.
 */
function generateIcoFromPng(pngPath, icoPath) {
  const psScript = `
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Bitmap]::FromFile(${JSON.stringify(pngPath)})
try {
  $ms = New-Object System.IO.MemoryStream
  $bw = New-Object System.IO.BinaryWriter($ms)
  $dibSizes = @(16, 32, 48)
  $allCount = $dibSizes.Count + 1
  # ICONDIR (6 bytes)
  $bw.Write([UInt16]0)
  $bw.Write([UInt16]1)
  $bw.Write([UInt16]$allCount)

  $entries = New-Object System.Collections.ArrayList
  foreach ($sz in $dibSizes) {
    $bmp = New-Object System.Drawing.Bitmap($sz, $sz, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.DrawImage($src, 0, 0, $sz, $sz)
    $g.Dispose()

    $imgStream = New-Object System.IO.MemoryStream
    $ibw = New-Object System.IO.BinaryWriter($imgStream)
    $andRowBytes = [int]([Math]::Ceiling($sz / 32.0) * 4)
    $andSize = $andRowBytes * $sz
    # BITMAPINFOHEADER (40 bytes)
    $ibw.Write([UInt32]40)
    $ibw.Write([Int32]$sz)
    $ibw.Write([Int32]($sz * 2)) # height * 2 for XOR + AND masks
    $ibw.Write([UInt16]1)
    $ibw.Write([UInt16]32)
    $ibw.Write([UInt32]0) # BI_RGB
    $ibw.Write([UInt32]($sz * $sz * 4 + $andSize))
    $ibw.Write([Int32]0)
    $ibw.Write([Int32]0)
    $ibw.Write([UInt32]0)
    $ibw.Write([UInt32]0)
    for ($y = $sz - 1; $y -ge 0; $y--) {
      for ($x = 0; $x -lt $sz; $x++) {
        $px = $bmp.GetPixel($x, $y)
        $ibw.Write([Byte]$px.B)
        $ibw.Write([Byte]$px.G)
        $ibw.Write([Byte]$px.R)
        $ibw.Write([Byte]$px.A)
      }
    }
    $ibw.Write((New-Object Byte[] $andSize))
    $ibw.Flush()
    [void]$entries.Add(@{ Size = $sz; Data = $imgStream.ToArray() })
    $ibw.Dispose()
    $bmp.Dispose()
  }

  # 256x256 PNG frame
  $bmp256 = New-Object System.Drawing.Bitmap(256, 256, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g256 = [System.Drawing.Graphics]::FromImage($bmp256)
  $g256.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g256.DrawImage($src, 0, 0, 256, 256)
  $g256.Dispose()
  $pngStream = New-Object System.IO.MemoryStream
  $bmp256.Save($pngStream, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp256.Dispose()
  [void]$entries.Add(@{ Size = 0; Data = $pngStream.ToArray() })

  $offset = 6 + (16 * $allCount)
  foreach ($e in $entries) {
    $bw.Write([Byte]$e.Size)
    $bw.Write([Byte]$e.Size)
    $bw.Write([Byte]0)
    $bw.Write([Byte]0)
    $bw.Write([UInt16]1)
    $bw.Write([UInt16]32)
    $bw.Write([UInt32]$e.Data.Length)
    $bw.Write([UInt32]$offset)
    $offset += $e.Data.Length
  }
  foreach ($e in $entries) {
    $bw.Write($e.Data)
  }
  $bw.Flush()
  [System.IO.File]::WriteAllBytes(${JSON.stringify(icoPath)}, $ms.ToArray())
  $bw.Dispose()
} finally {
  $src.Dispose()
}
`;
  const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
  execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
    stdio: 'inherit',
  });
}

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

    console.log('Step 2/5: Generating Windows .ico icon...');
    const icoPath = path.join(TMP_DIR, 'partab.ico');
    generateIcoFromPng(path.join(ROOT, 'public', 'icons', 'icon-512.png'), icoPath);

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
