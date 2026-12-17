import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function findCscExe() {
  const candidates = [
    path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('Could not find .NET Framework csc.exe (required to build Windows binaries).');
}

/**
 * Generate a multi-size Windows .ico (16, 32, 48 BGRA DIB + 256 PNG) from icon-512.png
 * using built-in Windows .NET System.Drawing so csc.exe /win32icon and Explorer accept it cleanly.
 */
export function generateIcoFromPng(pngPath, icoPath) {
  const psScript = `
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Bitmap]::FromFile(${JSON.stringify(pngPath)})
try {
  $ms = New-Object System.IO.MemoryStream
  $bw = New-Object System.IO.BinaryWriter($ms)
  $dibSizes = @(16, 32, 48)
  $allCount = $dibSizes.Count + 1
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
    $ibw.Write([UInt32]40)
    $ibw.Write([Int32]$sz)
    $ibw.Write([Int32]($sz * 2))
    $ibw.Write([UInt16]1)
    $ibw.Write([UInt16]32)
    $ibw.Write([UInt32]0)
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

export function compileWindowHost({ rootDir, icoPath, outPath }) {
  const cscExe = findCscExe();
  execFileSync(
    cscExe,
    [
      '/nologo',
      '/codepage:65001',
      '/utf8output',
      '/target:winexe',
      '/optimize+',
      `/win32icon:${icoPath}`,
      `/out:${outPath}`,
      '/r:System.dll',
      '/r:System.Drawing.dll',
      '/r:System.Windows.Forms.dll',
      path.join(rootDir, 'scripts', 'window', 'PartabWindow.cs'),
    ],
    { stdio: 'inherit' }
  );
}
