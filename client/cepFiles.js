'use strict';

const fs = require('fs');
const path = require('path');
const {promisify} = require('util');

// File operations shared by the AE receiver and updater on CEP 9 (Node 8.6) and later.
if (fs.promises) {
  module.exports = fs.promises;
} else {
  const files = {};
  for (const name of ['copyFile', 'mkdtemp', 'readdir', 'readFile', 'writeFile', 'stat', 'unlink', 'rmdir', 'rename']) {
    files[name] = promisify(fs[name]);
  }
  const mkdir = promisify(fs.mkdir);
  files.mkdir = async function ensureDirectory(directory) {
    try { await mkdir(directory); }
    catch (error) {
      if (error.code === 'EEXIST' && (await files.stat(directory)).isDirectory()) return;
      const parent = path.dirname(directory);
      if (error.code !== 'ENOENT' || parent === directory) throw error;
      await ensureDirectory(parent);
      await ensureDirectory(directory);
    }
  };
  const open = promisify(fs.open), close = promisify(fs.close), stat = promisify(fs.fstat);
  const read = promisify(fs.read), write = promisify(fs.write);
  files.open = async function (file, flags) {
    const fd = await open(file, flags);
    return {
      stat: () => stat(fd), close: () => close(fd),
      read: (buffer, offset, length, position) => read(fd, buffer, offset, length, position),
      write: (buffer, offset, length, position) => write(fd, buffer, offset, length, position),
      async writeFile(data) {
        // Node 8's fs.writeFile(fd, ...) starts at byte zero on each call.
        // A null position advances the same descriptor across chunks.
        let offset = 0;
        while (offset < data.length) {
          const result = await write(fd, data, offset, data.length - offset, null);
          if (!result.bytesWritten) throw Error('PSD 写入不完整。');
          offset += result.bytesWritten;
        }
      },
    };
  };
  module.exports = files;
}
