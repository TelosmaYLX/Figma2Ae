'use strict';

// Keep the Figma plugin's inline release-notes Markdown renderer in sync with client/markdown.js.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const sourceFile = path.join(root, 'client/markdown.js');
const uiFile = path.join(root, 'figma-plugin/ui.html');
const start = '  /* BEGIN release notes Markdown renderer (generated from client/markdown.js) */\n';
const end = '\n  /* END release notes Markdown renderer */\n';

function sync() {
  const esbuild = require(path.join(root, 'mcp/node_modules/esbuild'));
  const source = fs.readFileSync(sourceFile, 'utf8');
  const minified = esbuild.transformSync(source, {
    minify: true, legalComments: 'none', target: 'es2018', charset: 'utf8'
  }).code.trim();
  const html = fs.readFileSync(uiFile, 'utf8');
  let next;
  if (html.includes(start) && html.includes(end)) {
    const from = html.indexOf(start) + start.length;
    const to = html.indexOf(end, from);
    next = html.slice(0, from) + '  ' + minified + '\n' + html.slice(to);
  } else {
    const anchor = '<script>\n';
    const at = html.indexOf(anchor);
    if (at === -1) throw new Error('Cannot find the ui.html <script> block.');
    const insert = at + anchor.length;
    next = html.slice(0, insert) + start + '  ' + minified + '\n' + end + html.slice(insert);
  }
  fs.writeFileSync(uiFile, next, 'utf8');
  console.log('Synced ' + path.relative(root, uiFile));
}

if (require.main === module) sync();
module.exports = {sync};
