'use strict';

const fs = require('../client/cepFiles.js');
const os = require('os');
const path = require('path');
const {execFile} = require('child_process');
const {promisify} = require('util');
const {decodePngRgba, detectImageExt} = require('./png.cjs');
const run = promisify(execFile);

async function decodeImageRgba(raw, ext) {
  const actualExt = detectImageExt(raw);
  if (actualExt === 'png') {
    try { return decodePngRgba(raw); }
    catch (error) { /* System.Drawing also reads interlaced and 16-bit PNGs. */ }
  }
  if (process.platform !== 'win32') throw new Error('暂不支持无头解码该图片格式：' + (ext || actualExt));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-psd-img-'));
  try {
    const inFile = path.join(dir, 'input'), outFile = path.join(dir, 'out.png');
    await fs.writeFile(inFile, raw);
    const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const cmd = [
      'Add-Type -AssemblyName System.Drawing;',
      '$src = [System.Drawing.Image]::FromFile($env:F2A_IMG_IN);',
      'try {',
      '  $bmp = New-Object System.Drawing.Bitmap($src.Width, $src.Height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb);',
      '  try {',
      '    $g = [System.Drawing.Graphics]::FromImage($bmp);',
      '    try { $g.DrawImage($src, 0, 0, $src.Width, $src.Height); } finally { $g.Dispose(); }',
      '    $bmp.Save($env:F2A_IMG_OUT, [System.Drawing.Imaging.ImageFormat]::Png);',
      '  } finally { $bmp.Dispose(); }',
      '} finally { $src.Dispose(); }',
    ].join(' ');
    await run(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', cmd], {
      windowsHide: true, timeout: 30000, env: Object.assign({}, process.env, {F2A_IMG_IN: inFile, F2A_IMG_OUT: outFile}),
    });
    return decodePngRgba(await fs.readFile(outFile));
  } finally {
    for (const name of await fs.readdir(dir)) await fs.unlink(path.join(dir, name));
    await fs.rmdir(dir);
  }
}

module.exports = {decodeImageRgba};
