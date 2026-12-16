#!/usr/bin/env node
'use strict';

// Verify an F2A static HTML export directory: a single page, or a batch export with pages.json.
// Zero dependencies; exits non-zero when a required file is missing or the manifest is invalid.
// Usage: node check_html_export.cjs <export-directory> [--json]

const fs = require('node:fs');
const path = require('node:path');

const PAGE_FILES = ['index.html', 'style.css', 'main.js', 'layers.json', 'report.json'];

function readJson(file, errors) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    errors.push(path.basename(file) + ': ' + error.message);
    return null;
  }
}

function checkPage(directory, label, errors) {
  const missing = [];
  for (const name of PAGE_FILES) {
    const file = path.join(directory, name);
    let stat = null;
    try { stat = fs.statSync(file); } catch { /* reported below */ }
    if (!stat || !stat.isFile() || stat.size === 0) missing.push(name);
  }
  const layersFile = path.join(directory, 'layers.json');
  let layerCount = null;
  if (fs.existsSync(layersFile)) {
    const layers = readJson(layersFile, errors);
    if (layers) {
      if (Array.isArray(layers.layers)) layerCount = layers.layers.length;
      else errors.push(label + ' layers.json: missing "layers" array');
    }
  }
  for (const name of missing) errors.push(label + ': missing or empty ' + name);
  return {label, directory, ok: missing.length === 0, missing, layerCount};
}

function checkExport(target) {
  const directory = path.resolve(target);
  const errors = [];
  let stat = null;
  try { stat = fs.statSync(directory); } catch { /* reported below */ }
  if (!stat || !stat.isDirectory()) {
    return {ok: false, directory, mode: 'unknown', pages: [], errors: ['export directory not found: ' + directory]};
  }
  const manifestFile = path.join(directory, 'pages.json');
  if (fs.existsSync(manifestFile)) {
    const manifest = readJson(manifestFile, errors);
    const pages = [];
    if (manifest) {
      if (manifest.format !== 'f2a-web' || !Array.isArray(manifest.pages)) {
        errors.push('pages.json: expected {format:"f2a-web", pages:[...]}');
      } else if (manifest.pages.length === 0) {
        errors.push('pages.json: no pages');
      } else {
        for (const [index, page] of manifest.pages.entries()) {
          const label = 'page[' + index + '] ' + (page.name || page.folder || '');
          if (!page.entry || typeof page.entry !== 'string') {
            errors.push(label + ': missing entry');
            continue;
          }
          const entry = path.resolve(directory, page.entry);
          const root = path.resolve(directory);
          if (entry !== root && !entry.startsWith(root + path.sep)) {
            errors.push(label + ': entry escapes export directory');
            continue;
          }
          const pageDir = path.dirname(entry);
          if (!fs.existsSync(entry)) errors.push(label + ': entry not found: ' + page.entry);
          pages.push(checkPage(pageDir, label, errors));
        }
      }
    }
    return {ok: errors.length === 0, directory, mode: 'batch', entry: null, manifest: manifestFile,
      pageCount: pages.length, pages, errors};
  }
  const page = checkPage(directory, 'single', errors);
  return {ok: errors.length === 0, directory, mode: 'single', entry: path.join(directory, 'index.html'),
    pageCount: 1, pages: [page], errors};
}

function main(argv) {
  const target = argv.slice(2).find(arg => arg !== '--json');
  if (!target) {
    console.error('Usage: node check_html_export.cjs <export-directory> [--json]');
    process.exitCode = 2;
    return;
  }
  const result = checkExport(target);
  if (argv.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log((result.ok ? 'OK' : 'FAILED') + ' · ' + result.mode + ' HTML export · ' + result.directory);
    if (result.entry) console.log('entry: ' + result.entry);
    if (result.manifest) console.log('manifest: ' + result.manifest);
    for (const page of result.pages) {
      console.log('  - ' + page.label + ': ' + (page.ok ? 'ok' : 'missing ' + page.missing.join(', ')) +
        (page.layerCount === null ? '' : ' · ' + page.layerCount + ' top-level layers'));
    }
    for (const error of result.errors) console.log('  ! ' + error);
  }
  if (!result.ok) process.exitCode = 1;
}

if (require.main === module) main(process.argv);
module.exports = {checkExport};
