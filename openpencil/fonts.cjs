'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);
const GOOGLE_FONT_USER_AGENT = 'Mozilla/5.0 (Windows NT 6.1; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/27.0.1453.93 Safari/537.36';
const MAX_CSS_BYTES = 4 * 1024 * 1024;
const MAX_FONT_BYTES = 96 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 20000;
const CONCURRENCY = 4;

const COLLECT_FONTS_SCRIPT = `
await figma.loadAllPagesAsync();
const faces = new Map();
const fontFaceTexts = [];
const seenFontFaceTexts = new Set();
const stack = [];
for (const page of figma.root.children) {
  if (page.type === 'PAGE') stack.push(...page.children);
}
let nodeCount = 0;
function add(fontName) {
  if (!fontName || fontName === figma.mixed || !fontName.family) return;
  const family = String(fontName.family).trim();
  const style = String(fontName.style || 'Regular').trim();
  if (!family) return;
  const key = family.toLowerCase() + '\\0' + style.toLowerCase();
  const current = faces.get(key);
  if (current) current.nodes += 1;
  else faces.set(key, { family, style, nodes: 1 });
}
while (stack.length) {
  const node = stack.pop();
  if (!node || node.removed) continue;
  nodeCount += 1;
  if (node.type === 'TEXT') {
    try {
      const characters = String(node.characters || '');
      if (/@font-face\\s*\\{/i.test(characters) && !seenFontFaceTexts.has(characters)) {
        seenFontFaceTexts.add(characters);
        fontFaceTexts.push(characters);
      }
    } catch {}
    try { add(node.fontName); } catch {}
    try {
      if (typeof node.getStyledTextSegments === 'function') {
        for (const segment of node.getStyledTextSegments(['fontName'])) add(segment.fontName);
      }
    } catch {}
  }
  try {
    if (node.children && node.children.length) stack.push(...node.children);
  } catch {}
}
return { faces: [...faces.values()].sort((a, b) => a.family.localeCompare(b.family) || a.style.localeCompare(b.style)), fontFaceTexts, nodeCount };
`;

function faceKey(face) {
  return String(face.family || '').toLowerCase() + '\0' + String(face.style || '').toLowerCase();
}

function weightForStyle(style) {
  const value = String(style || '');
  if (/thin|hairline/i.test(value)) return 100;
  if (/extra\s*light|ultra\s*light/i.test(value)) return 200;
  if (/demi\s*light/i.test(value)) return 300;
  if (/(^|\s)light/i.test(value)) return 300;
  if (/medium/i.test(value)) return 500;
  if (/semi\s*bold|demi\s*bold|demibold|semibold/i.test(value)) return 600;
  if (/extra\s*bold|ultra\s*bold|extrabold|ultrabold/i.test(value)) return 800;
  if (/black|heavy/i.test(value)) return 900;
  if (/bold/i.test(value)) return 700;
  return 400;
}

function isItalicStyle(style) {
  return /italic|oblique/i.test(String(style || ''));
}

function styleForWeight(weight, italic) {
  const names = {
    100: 'Thin',
    200: 'ExtraLight',
    300: 'Light',
    400: 'Regular',
    500: 'Medium',
    600: 'SemiBold',
    700: 'Bold',
    800: 'ExtraBold',
    900: 'Black',
  };
  const base = names[weight] || 'Regular';
  return italic ? base + ' Italic' : base;
}

function uniqueFaces(faces) {
  const unique = new Map();
  for (const face of Array.isArray(faces) ? faces : []) {
    if (!face || !face.family) continue;
    const normalized = {
      family: String(face.family).trim(),
      style: String(face.style || 'Regular').trim() || 'Regular',
      nodes: Number(face.nodes) || 1,
    };
    if (!normalized.family) continue;
    const key = faceKey(normalized);
    const current = unique.get(key);
    if (current) current.nodes += normalized.nodes;
    else unique.set(key, normalized);
  }
  return [...unique.values()];
}

async function mapLimit(items, limit, mapper) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await mapper(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function cleanFamilyName(value) {
  return String(value || '').trim().replace(/^['"]|['"]$/g, '').trim();
}

function parseDeclarations(block) {
  const declarations = new Map();
  let start = 0;
  let quote = '';
  let depth = 0;
  const text = String(block || '');
  const add = end => {
    const declaration = text.slice(start, end);
    const colon = declaration.indexOf(':');
    if (colon > 0) {
      declarations.set(
        declaration.slice(0, colon).trim().toLowerCase(),
        declaration.slice(colon + 1).trim()
      );
    }
    start = end + 1;
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === quote && text[index - 1] !== '\\') quote = '';
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '(') depth += 1;
    else if (char === ')' && depth > 0) depth -= 1;
    else if (char === ';' && depth === 0) add(index);
  }
  add(text.length);
  return declarations;
}

function parseFontSources(src) {
  const sources = [];
  const pattern = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)(?:\s*format\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\))?/gi;
  let match;
  while ((match = pattern.exec(src))) {
    const url = String(match[1] || match[2] || match[3] || '').trim();
    if (!url) continue;
    sources.push({
      url,
      format: String(match[4] || match[5] || match[6] || '').trim().toLowerCase(),
    });
  }
  return sources;
}

function sourceRank(source) {
  const format = String(source.format || '').toLowerCase();
  const url = String(source.url || '').toLowerCase();
  if (/truetype|ttf/.test(format) || /\.ttf(?:[?#]|$)/.test(url)) return 4;
  if (/opentype|otf/.test(format) || /\.otf(?:[?#]|$)/.test(url)) return 3;
  if (/woff2/.test(format) || /\.woff2(?:[?#]|$)/.test(url)) return 2;
  if (/woff/.test(format) || /\.woff(?:[?#]|$)/.test(url)) return 1;
  return 0;
}

function parseFontFaceRules(cssText, baseUrl) {
  const text = String(cssText || '');
  const rules = [];
  const pattern = /@font-face\s*\{([^}]*)\}/gi;
  let match;
  while ((match = pattern.exec(text))) {
    const block = match[1];
    const declarations = parseDeclarations(block);
    const family = cleanFamilyName(declarations.get('font-family'));
    if (!family) continue;
    const weightValue = declarations.get('font-weight') || '';
    const weightMatch = weightValue.match(/\b(\d{3})\b/);
    const styleValue = declarations.get('font-style') || '';
    const weight = weightMatch ? Number(weightMatch[1]) : (/\bbold\b/i.test(weightValue) ? 700 : 400);
    const italic = /italic|oblique/i.test(styleValue);
    const unicodeRange = declarations.get('unicode-range') || '';
    const sources = parseFontSources(declarations.get('src') || '').map(source => ({
      ...source,
      url: absoluteUrl(source.url, baseUrl),
    })).filter(source => source.url);
    if (!sources.length) continue;
    sources.sort((a, b) => sourceRank(b) - sourceRank(a));
    rules.push({
      family,
      style: styleForWeight(weight, italic),
      weight,
      italic,
      unicodeRange,
      sources,
    });
  }
  return rules;
}

function absoluteUrl(value, baseUrl) {
  const url = String(value || '').trim();
  if (!url) return '';
  if (/^(?:https?:|data:)/i.test(url)) return url;
  if (!baseUrl) return '';
  try {
    return new URL(url, baseUrl).toString();
  } catch {
    return '';
  }
}

function decodeHtml(value) {
  return String(value || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function htmlAttribute(tag, name) {
  const match = String(tag || '').match(new RegExp(name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", 'i'));
  return decodeHtml(match ? (match[1] ?? match[2] ?? match[3] ?? '') : '');
}

async function fetchText(url, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: { 'User-Agent': GOOGLE_FONT_USER_AGENT },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_CSS_BYTES) throw new Error('样式表超过 4 MB');
  return bytes.toString('utf8');
}

async function collectFontFaceRules(text, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const visited = options.visited || new Set();
  const depth = options.depth || 0;
  const baseUrl = options.baseUrl || '';
  const source = String(text || '');
  const rules = [];
  if (depth > 8) return rules;

  const isHtml = /<html\b|<style\b|<link\b/i.test(source);
  if (isHtml) {
    const stylePattern = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
    let styleMatch;
    while ((styleMatch = stylePattern.exec(source))) {
      rules.push(...parseFontFaceRules(styleMatch[1], baseUrl));
    }
    const linkPattern = /<link\b[^>]*>/gi;
    let linkMatch;
    while ((linkMatch = linkPattern.exec(source))) {
      const tag = linkMatch[0];
      if (!/stylesheet/i.test(htmlAttribute(tag, 'rel'))) continue;
      const href = absoluteUrl(htmlAttribute(tag, 'href'), baseUrl);
      if (!href || visited.has(href)) continue;
      visited.add(href);
      try {
        const css = await fetchText(href, fetchImpl);
        rules.push(...await collectFontFaceRules(css, { ...options, baseUrl: href, depth: depth + 1, visited }));
      } catch {}
    }
    return rules;
  }

  rules.push(...parseFontFaceRules(source, baseUrl));
  const importPattern = /@import\s+(?:url\()?['"]?([^'")\s;]+)['"]?\)?/gi;
  let importMatch;
  while ((importMatch = importPattern.exec(source))) {
    const url = absoluteUrl(importMatch[1], baseUrl);
    if (!url || visited.has(url)) continue;
    visited.add(url);
    try {
      const css = await fetchText(url, fetchImpl);
      rules.push(...await collectFontFaceRules(css, { ...options, baseUrl: url, depth: depth + 1, visited }));
    } catch {}
  }
  return rules;
}

async function scanDocumentFonts(client, target) {
  const response = await client.evalCode(COLLECT_FONTS_SCRIPT, target, { timeoutMs: 90000 });
  const result = response && response.result ? response.result : {};
  return {
    faces: uniqueFaces(result.faces),
    fontFaceTexts: Array.isArray(result.fontFaceTexts) ? result.fontFaceTexts : [],
    nodeCount: Number(result.nodeCount) || 0,
  };
}

function googleCssUrl(family, weight, italic) {
  const encoded = encodeURIComponent(family).replace(/%20/g, '+');
  const axes = italic ? 'ital,wght@1,' + weight : 'wght@' + weight;
  return 'https://fonts.googleapis.com/css2?family=' + encoded + ':' + axes + '&display=swap';
}

async function resolveGoogleFont(face, options = {}) {
  if (options.disabledProviders && options.disabledProviders.has('google')) return null;
  const fetchImpl = options.fetchImpl || fetch;
  const weight = weightForStyle(face.style);
  const italic = isItalicStyle(face.style);
  const urls = [
    googleCssUrl(face.family, weight, italic),
    'https://fonts.googleapis.com/css2?family=' + encodeURIComponent(face.family).replace(/%20/g, '+') + '&display=swap',
  ];
  for (const url of urls) {
    let response;
    try {
      response = await fetchImpl(url, {
        headers: { 'User-Agent': GOOGLE_FONT_USER_AGENT },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      options.onProviderError?.('google');
      return null;
    }
    if (!response.ok) continue;
    const css = await response.text();
    const rules = parseFontFaceRules(css, 'https://fonts.googleapis.com/');
    const matching = rules.filter(rule =>
      rule.family.toLowerCase() === face.family.toLowerCase() &&
      rule.weight === weight &&
      rule.italic === italic
    );
    const candidates = matching.length ? matching : rules.filter(rule =>
      rule.family.toLowerCase() === face.family.toLowerCase()
    );
    const full = candidates.find(rule => !rule.unicodeRange && rule.sources.length);
    const sources = full ? [full.sources[0]] : [];
    if (!sources.length) {
      const seen = new Set();
      for (const rule of candidates) {
        for (const source of rule.sources) {
          if (seen.has(source.url)) continue;
          seen.add(source.url);
          sources.push(source);
        }
      }
    }
    if (sources.length) {
      return {
        family: face.family,
        style: face.style,
        weight,
        italic,
        sources,
        provider: 'Google Fonts',
      };
    }
  }
  return null;
}

function githubFamilySlug(family) {
  return String(family || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function githubFontFile(files, face) {
  const italic = isItalicStyle(face.style);
  const weight = weightForStyle(face.style);
  const weightNames = {
    100: /thin/i,
    200: /extra.?light/i,
    300: /light/i,
    400: /regular|book/i,
    500: /medium/i,
    600: /semi.?bold|demi.?bold/i,
    700: /bold/i,
    800: /extra.?bold|ultra.?bold/i,
    900: /black|heavy/i,
  };
  const candidates = files.filter(file =>
    /\.ttf$/i.test(file.name || '') &&
    (italic ? /italic/i.test(file.name) : !/italic/i.test(file.name))
  );
  const score = file => {
    let value = 0;
    if (/\[[^\]]+\]/.test(file.name)) value += 3;
    if (weightNames[weight]?.test(file.name)) value += 2;
    if (weight === 400 && !/thin|light|medium|semi.?bold|demi.?bold|bold|black|heavy/i.test(file.name)) {
      value += 2;
    }
    return value;
  };
  if (candidates.length === 1) {
    const only = candidates[0];
    return score(only) > 0 || weight === 400 ? only : null;
  }
  const best = candidates.sort((a, b) => score(b) - score(a))[0];
  return best && score(best) > 0 ? best : null;
}

async function resolveGoogleGithubFont(face, options = {}) {
  if (options.disabledProviders && options.disabledProviders.has('github')) return null;
  const fetchImpl = options.fetchImpl || fetch;
  const slug = githubFamilySlug(face.family);
  if (!slug) return null;
  const cache = options.providerCache || new Map();
  let files = cache.get(face.family.toLowerCase());
  if (!files) {
    let response;
    try {
      response = await fetchImpl('https://api.github.com/repos/google/fonts/contents/ofl/' + slug, {
        headers: {
          'User-Agent': 'F2A',
          'Accept': 'application/vnd.github+json',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      options.onProviderError?.('github');
      return null;
    }
    if (response.status === 404) {
      cache.set(face.family.toLowerCase(), []);
      return null;
    }
    if (!response.ok) {
      if (response.status === 403 || response.status === 429 || response.status >= 500) {
        options.onProviderError?.('github');
      }
      return null;
    }
    try {
      files = await response.json();
    } catch {
      return null;
    }
    cache.set(face.family.toLowerCase(), files);
  }
  if (!Array.isArray(files)) return null;
  const file = githubFontFile(files, face);
  if (!file || !file.download_url) return null;
  return {
    family: face.family,
    style: face.style,
    weight: weightForStyle(face.style),
    italic: isItalicStyle(face.style),
    sources: [{ url: file.download_url, format: 'truetype' }],
    provider: 'Google Fonts',
  };
}

function bunnyFamilySlug(family) {
  return String(family || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function resolveBunnyFont(face, options = {}) {
  if (options.disabledProviders && options.disabledProviders.has('bunny')) return null;
  const fetchImpl = options.fetchImpl || fetch;
  const weight = weightForStyle(face.style);
  const italic = isItalicStyle(face.style);
  const slug = bunnyFamilySlug(face.family);
  if (!slug) return null;
  const url = 'https://fonts.bunny.net/css?family=' + encodeURIComponent(slug + ':' + weight + (italic ? 'i' : ''));
  let response;
  try {
    response = await fetchImpl(url, {
      headers: { 'User-Agent': GOOGLE_FONT_USER_AGENT },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    options.onProviderError?.('bunny');
    return null;
  }
  if (!response.ok) return null;
  const css = await response.text();
  const rules = parseFontFaceRules(css, url);
  const matching = rules.filter(rule =>
    rule.family.toLowerCase() === face.family.toLowerCase() &&
    rule.weight === weight &&
    rule.italic === italic
  );
  if (!matching.length) return null;
  const sources = [];
  const seen = new Set();
  for (const rule of matching) {
    const source = rule.sources[0];
    if (!source || seen.has(source.url)) continue;
    seen.add(source.url);
    sources.push(source);
  }
  return sources.length ? {
    family: face.family,
    style: face.style,
    weight,
    italic,
    sources,
    provider: 'Bunny Fonts',
  } : null;
}

async function resolveProviderJobs(faces, options = {}) {
  const disabledProviders = new Set();
  const providerCache = new Map();
  const attemptOptions = {
    ...options,
    disabledProviders,
    providerCache,
    onProviderError(provider) {
      disabledProviders.add(provider);
      options.onProviderError?.(provider);
    },
  };
  const resolved = await mapLimit(uniqueFaces(faces), CONCURRENCY, async face => {
    try {
      const googleGithub = await resolveGoogleGithubFont(face, attemptOptions);
      if (googleGithub) return googleGithub;
      const googleCss = await resolveGoogleFont(face, attemptOptions);
      if (googleCss) return googleCss;
      return await resolveBunnyFont(face, attemptOptions);
    } catch {
      return null;
    }
  });
  return resolved.filter(Boolean);
}

function rulesToJobs(rules, faces) {
  const wanted = uniqueFaces(faces);
  const groups = new Map();
  for (const rule of rules) {
    const matched = wanted.length === 0 || wanted.some(face =>
      face.family.toLowerCase() === rule.family.toLowerCase() &&
      weightForStyle(face.style) === rule.weight &&
      isItalicStyle(face.style) === rule.italic
    );
    if (!matched) continue;
    const key = rule.family.toLowerCase() + '\0' + rule.weight + '\0' + String(rule.italic);
    let group = groups.get(key);
    if (!group) {
      const matchedFace = wanted.find(face =>
        face.family.toLowerCase() === rule.family.toLowerCase() &&
        weightForStyle(face.style) === rule.weight &&
        isItalicStyle(face.style) === rule.italic
      );
      group = {
        family: rule.family,
        style: matchedFace ? matchedFace.style : styleForWeight(rule.weight, rule.italic),
        weight: rule.weight,
        italic: rule.italic,
        sources: [],
      };
      groups.set(key, group);
    }
    const source = rule.sources[0];
    if (source && !group.sources.some(existing => existing.url === source.url)) {
      group.sources.push(source);
    }
  }

  const unresolved = [];
  for (const face of wanted) {
    const found = [...groups.values()].some(group =>
      group.family.toLowerCase() === face.family.toLowerCase() &&
      group.weight === weightForStyle(face.style) &&
      group.italic === isItalicStyle(face.style)
    );
    if (!found) unresolved.push({ family: face.family, style: face.style, reason: '未找到匹配的 @font-face' });
  }

  return {
    jobs: [...groups.values()].filter(group => group.sources.length).map(group => ({
      family: group.family,
      style: group.style,
      weight: group.weight,
      italic: group.italic,
      sources: group.sources,
    })),
    unresolved,
  };
}

function isGoogleFontSource(source) {
  try {
    return new URL(source.url).hostname === 'fonts.gstatic.com';
  } catch {
    return false;
  }
}

function detectFontFormat(bytes, fallbackFormat) {
  if (!bytes || bytes.length < 4) return '';
  const tag = bytes.subarray(0, 4).toString('latin1');
  if (tag === 'wOF2') return 'woff2';
  if (tag === 'wOFF') return 'woff';
  if (tag === 'OTTO') return 'otf';
  if (tag === 'ttcf') return 'ttc';
  if (tag === '\x00\x01\x00\x00' || tag === 'true') return 'ttf';
  const format = String(fallbackFormat || '').toLowerCase();
  if (/truetype|ttf/.test(format)) return 'ttf';
  if (/opentype|otf/.test(format)) return 'otf';
  if (/woff2/.test(format)) return 'woff2';
  if (/woff/.test(format)) return 'woff';
  return '';
}

async function readSourceBytes(source, fetchImpl) {
  if (String(source.url).startsWith('data:')) {
    const match = String(source.url).match(/^data:([^;,]+)?(;base64)?,([\s\S]*)$/i);
    if (!match) throw new Error('无法读取 data URL 字体');
    const bytes = match[2]
      ? Buffer.from(match[3], 'base64')
      : Buffer.from(decodeURIComponent(match[3]), 'latin1');
    if (bytes.length > MAX_FONT_BYTES) throw new Error('字体文件超过 96 MB');
    return { bytes, contentType: match[1] || '' };
  }
  if (!/^https?:/i.test(String(source.url))) throw new Error('字体地址不是 http(s) 或 data URL');
  const response = await fetchImpl(source.url, {
    headers: { 'User-Agent': GOOGLE_FONT_USER_AGENT },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_FONT_BYTES) throw new Error('字体文件超过 96 MB');
  return { bytes, contentType: response.headers.get('content-type') || '' };
}

function findPython() {
  const root = path.resolve(__dirname, '..');
  const candidates = [
    path.join(root, 'runtime', 'python', process.platform === 'win32' ? 'python.exe' : 'bin/python3'),
    path.join(root, '.venv-aep', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'),
  ];
  const found = candidates.find(file => fs.existsSync(file));
  return process.env.F2A_PYTHON || found || (process.platform === 'win32' ? 'python.exe' : 'python3');
}

async function convertAndInstall(jobs, options = {}) {
  const tempDir = options.tempDir;
  const manifestPath = path.join(tempDir, 'fonts.json');
  await fsp.writeFile(manifestPath, JSON.stringify({ jobs }, null, 2), 'utf8');
  const args = [path.join(__dirname, 'font_install.py'), '--manifest', manifestPath];
  if (options.convertOnly) args.push('--convert-only');
  const env = { ...process.env };
  if (options.installDir) env.F2A_FONT_INSTALL_DIR = options.installDir;
  let stdout;
  try {
    const child = await execFileAsync(findPython(), args, {
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
      env,
    });
    stdout = child.stdout;
    if (child.stderr) options.onLog?.(child.stderr.trim());
  } catch (error) {
    const detail = String(error.stderr || error.stdout || error.message || '').trim();
    throw new Error('字体转换或安装失败' + (detail ? '：' + detail.split(/\r?\n/).slice(-4).join(' ') : ''));
  }
  try {
    return JSON.parse(String(stdout || '{}'));
  } catch {
    throw new Error('字体安装组件返回了无法识别的结果');
  }
}

async function downloadJobs(jobs, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const tempDir = options.tempDir;
  const cache = new Map();
  function read(source) {
    if (!cache.has(source.url)) {
      const sequence = cache.size + 1;
      const promise = (async () => {
        const resource = await readSourceBytes(source, fetchImpl);
        const format = detectFontFormat(resource.bytes, source.format);
        if (!format) throw new Error('返回内容不是 TTF / OTF / WOFF / WOFF2 字体');
        if (format === 'ttc') throw new Error('暂不支持 TTC 字体集合');
        const file = path.join(tempDir, `font-source-${sequence}.${format}`);
        await fsp.writeFile(file, resource.bytes);
        return { path: file, format };
      })();
      cache.set(source.url, promise);
    }
    return cache.get(source.url);
  }
  return mapLimit(jobs, CONCURRENCY, async job => {
    const reads = await mapLimit(job.sources, Math.min(4, job.sources.length), async source => {
      try {
        const resource = await read(source);
        return {
          file: {
            path: resource.path,
            url: source.url,
            format: resource.format,
            unicodeRange: source.unicodeRange || '',
          },
        };
      } catch (error) {
        return { error: error && error.message ? error.message : String(error) };
      }
    });
    const files = reads.filter(item => item.file).map(item => item.file);
    const failures = reads.filter(item => item.error);
    return {
      family: job.family,
      style: job.style,
      weight: job.weight,
      italic: job.italic,
      files,
      error: files.length ? '' : (failures[0]?.error || '字体文件下载失败'),
      partial: files.length > 0 && failures.length > 0,
    };
  });
}

async function installDocumentFonts(options) {
  const { client, target } = options;
  const scanned = await scanDocumentFonts(client, target);
  if (!scanned.faces.length) throw new Error('当前文档没有文字图层');
  const embeddedRules = scanned.fontFaceTexts.flatMap(text => parseFontFaceRules(text, ''));
  const embedded = rulesToJobs(embeddedRules, scanned.faces);
  const embeddedKeys = new Set(embedded.jobs.map(job => faceKey(job)));
  const remainingFaces = scanned.faces.filter(face => !embeddedKeys.has(faceKey(face)));
  if (remainingFaces.length) options.onProgress?.('正在匹配在线字体…');
  const providerJobs = remainingFaces.length ? await resolveProviderJobs(remainingFaces, options) : [];
  const jobs = [...embedded.jobs, ...providerJobs];
  const matchedKeys = new Set(jobs.map(job => faceKey(job)));
  const unresolved = scanned.faces
    .filter(face => !matchedKeys.has(faceKey(face)))
    .map(face => ({ family: face.family, style: face.style, reason: '文档 @font-face 与在线字体源中都未找到' }));
  if (!jobs.length) {
    return {
      ok: false,
      source: 'document',
      scanned: scanned.faces.length,
      fontFaces: embeddedRules.length,
      installed: [],
      unchanged: [],
      unresolved,
      message: scanned.fontFaceTexts.length
        ? '文档 @font-face 与在线字体源中都没有可下载字体'
        : '没有找到可下载的在线字体源',
    };
  }
  options.onProgress?.('正在下载并转换字体…');
  const result = await installResolvedJobs(jobs, { ...options, unresolved });
  return { ...result, source: 'document', scanned: scanned.faces.length, fontFaces: embeddedRules.length };
}

async function installFontFaces(options) {
  const { cssText, baseUrl } = options;
  const rules = await collectFontFaceRules(cssText, { baseUrl, fetchImpl: options.fetchImpl || fetch });
  if (!rules.length) throw new Error('文件中没有 @font-face 字体链接');
  let documentFaces = [];
  if (options.client) {
    try {
      documentFaces = (await scanDocumentFonts(options.client, options.target)).faces;
    } catch {}
  }
  const converted = rulesToJobs(rules, documentFaces);
  if (!converted.jobs.length) {
    return {
      ok: false,
      source: 'font-face',
      scanned: documentFaces.length,
      installed: [],
      unchanged: [],
      unresolved: converted.unresolved,
      message: '文件中的 @font-face 没有匹配当前文档字体',
    };
  }

  const providerCandidates = converted.jobs.filter(job => job.sources.length > 1 && job.sources.every(isGoogleFontSource));
  const providerMatched = documentFaces.length
    ? await resolveProviderJobs(providerCandidates, options)
    : [];
  const providerKeys = new Set(providerMatched.map(job => faceKey({ family: job.family, style: job.style })));
  const jobs = converted.jobs.map(job => providerKeys.has(faceKey(job)) ? providerMatched.find(item => faceKey(item) === faceKey(job)) : job);
  options.onProgress?.('正在下载并转换字体…');
  const result = await installResolvedJobs(jobs, { ...options, unresolved: converted.unresolved });
  return { ...result, source: 'font-face', scanned: documentFaces.length, fontFaces: rules.length };
}

async function installResolvedJobs(jobs, options = {}) {
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'f2a-fonts-'));
  try {
    const attempted = await downloadJobs(jobs, { ...options, tempDir });
    const downloaded = attempted.filter(job => job.files.length > 0);
    const downloadFailures = attempted
      .filter(job => !job.files.length)
      .map(job => ({ family: job.family, style: job.style, reason: job.error || '字体文件下载失败' }));
    const partialDownloads = attempted
      .filter(job => job.partial)
      .map(job => ({ family: job.family, style: job.style, reason: '部分字体分片下载失败' }));
    if (!downloaded.length) {
      return {
        ok: false,
        installed: [],
        unchanged: [],
        unresolved: [...(options.unresolved || []), ...downloadFailures, ...partialDownloads],
        message: '字体文件下载失败',
      };
    }
    const converted = await convertAndInstall(downloaded, { ...options, tempDir });
    const installed = converted.results?.filter(item => item.status === 'installed') || [];
    const unchanged = converted.results?.filter(item => item.status === 'unchanged') || [];
    const failed = converted.results?.filter(item => item.status === 'error') || [];
    const unresolved = [
      ...(options.unresolved || []),
      ...downloadFailures,
      ...partialDownloads,
      ...failed.map(item => ({ family: item.family, style: item.style, reason: item.error || '转换失败' })),
    ];
    const message = installed.length
      ? '已安装 ' + installed.length + ' 个字体文件' + (unresolved.length ? '，' + unresolved.length + ' 个字体没有可安装文件' : '')
      : (unchanged.length ? '字体已安装，无需重复写入' : '没有安装新字体');
    return {
      ok: installed.length > 0 || unchanged.length > 0,
      installed,
      unchanged,
      unresolved,
      installDir: converted.installDir || null,
      message,
    };
  } finally {
    await fsp.rm(tempDir, { recursive: true, force: true });
  }
}

module.exports = {
  COLLECT_FONTS_SCRIPT,
  GOOGLE_FONT_USER_AGENT,
  weightForStyle,
  isItalicStyle,
  styleForWeight,
  parseFontFaceRules,
  collectFontFaceRules,
  scanDocumentFonts,
  resolveGoogleFont,
  resolveGoogleGithubFont,
  resolveBunnyFont,
  resolveProviderJobs,
  rulesToJobs,
  detectFontFormat,
  findPython,
  convertAndInstall,
  downloadJobs,
  installDocumentFonts,
  installFontFaces,
};
