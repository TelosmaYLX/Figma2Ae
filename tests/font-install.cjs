'use strict';

const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');

const {
  weightForStyle,
  parseFontFaceRules,
  collectFontFaceRules,
  findPython,
  resolveProviderJobs,
  installFontFaces,
} = require('../openpencil/fonts.cjs');

const execFileAsync = promisify(execFile);

function responseText(text) {
  return {
    ok: true,
    status: 200,
    arrayBuffer: async () => Buffer.from(text, 'utf8'),
    text: async () => text,
  };
}

async function main() {
  assert.equal(weightForStyle('Thin'), 100);
  assert.equal(weightForStyle('ExtraLight'), 200);
  assert.equal(weightForStyle('DemiLight'), 300);
  assert.equal(weightForStyle('Medium'), 500);
  assert.equal(weightForStyle('SemiBold'), 600);
  assert.equal(weightForStyle('ExtraBold'), 800);
  assert.equal(weightForStyle('Bold Italic'), 700);

  const parsed = parseFontFaceRules(`
    @font-face {
      font-family: 'Demo Sans';
      font-style: italic;
      font-weight: 700;
      src: local('Demo Sans'), url("/fonts/demo-bold-italic.woff2") format("woff2");
    }
  `, 'https://example.com/styles/fonts.css');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].family, 'Demo Sans');
  assert.equal(parsed[0].weight, 700);
  assert.equal(parsed[0].italic, true);
  assert.equal(parsed[0].sources[0].url, 'https://example.com/fonts/demo-bold-italic.woff2');

  const linkedCss = `@font-face { font-family: "Remote"; src: url("https://cdn.example.com/remote.woff2") format("woff2"); }`;
  const collected = await collectFontFaceRules(`
    <html><head>
      <link rel="stylesheet" href="https://example.com/fonts.css">
      <style>@font-face { font-family: "Inline"; src: url("https://cdn.example.com/inline.woff2") format("woff2"); }</style>
    </head></html>
  `, {
    baseUrl: 'https://example.com/',
    fetchImpl: async url => {
      assert.equal(url, 'https://example.com/fonts.css');
      return responseText(linkedCss);
    },
  });
  assert.deepEqual(collected.map(rule => rule.family).sort(), ['Inline', 'Remote']);

  const githubJob = await resolveProviderJobs([{ family: 'Inter', style: 'Bold' }], {
    fetchImpl: async url => {
      assert.match(url, /api\.github\.com\/repos\/google\/fonts\/contents\/ofl\/inter/);
      return {
        ok: true,
        status: 200,
        json: async () => [
          { name: 'Inter[wght].ttf', download_url: 'https://raw.example/Inter[wght].ttf' },
        ],
      };
    },
  });
  assert.equal(githubJob.length, 1);
  assert.equal(githubJob[0].provider, 'Google Fonts');
  assert.equal(githubJob[0].sources[0].url, 'https://raw.example/Inter[wght].ttf');

  let googleFallbackRequests = 0;
  const bunnyJob = await resolveProviderJobs([{ family: 'Inter', style: 'Regular' }], {
    fetchImpl: async url => {
      if (url.includes('api.github.com')) return { ok: false, status: 404 };
      if (url.includes('fonts.googleapis.com')) {
        googleFallbackRequests += 1;
        throw new Error('offline');
      }
      assert.match(url, /fonts\.bunny\.net/);
      return responseText(`
        @font-face {
          font-family: 'Inter';
          font-style: normal;
          font-weight: 400;
          src: url("https://fonts.bunny.net/inter/files/inter-latin-400-normal.woff2") format("woff2");
        }
      `);
    },
  });
  assert.equal(googleFallbackRequests, 1);
  assert.equal(bunnyJob.length, 1);
  assert.equal(bunnyJob[0].provider, 'Bunny Fonts');

  const fontPath = process.platform === 'win32'
    ? path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'arial.ttf')
    : '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
  try {
    await fs.access(fontPath);
  } catch {
    console.log('SKIP: no local TrueType font available for conversion check');
    console.log('PASS: font-face parsing and stylesheet collection');
    return;
  }

  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'f2a-font-test-'));
  const installDir = path.join(temp, 'installed');
  try {
    const woff2Path = path.join(temp, 'arial.woff2');
    await execFileAsync(findPython(), ['-c', [
      'import sys',
      'from fontTools.ttLib import TTFont',
      'font = TTFont(sys.argv[1])',
      "font.flavor = 'woff2'",
      'font.save(sys.argv[2])',
      'font.close()',
    ].join('\n'), fontPath, woff2Path], { windowsHide: true });
    const woff2Bytes = await fs.readFile(woff2Path);
    let googleRequests = 0;
    const install = () => installFontFaces({
      client: {
        async evalCode() {
          return {
            result: {
              faces: [{ family: 'Arial', style: 'Regular', nodes: 1 }],
              nodeCount: 1,
            },
          };
        },
      },
      target: {},
      cssText: `@font-face {
        font-family: "Arial";
        font-style: normal;
        font-weight: 400;
        src: url("data:font/woff2;base64,${woff2Bytes.toString('base64')}") format("woff2");
      }`,
      fetchImpl: async () => {
        googleRequests += 1;
        return { ok: false, status: 400, text: async () => '' };
      },
      convertOnly: true,
      installDir,
    });
    const result = await install();
    const repeated = await install();
    assert.equal(googleRequests, 0);
    assert.equal(result.ok, true);
    assert.equal(result.installed.length, 1);
    const installed = result.installed[0];
    assert.equal(installed.family, 'Arial');
    assert.equal(installed.style, 'Regular');
    assert.match(installed.file, /\.(?:ttf|otf)$/i);
    assert.equal(await fs.stat(installed.file).then(stat => stat.isFile()), true);
    assert.equal(repeated.ok, true);
    assert.equal(repeated.installed.length, 0, JSON.stringify({ result, repeated }));
    assert.equal(repeated.unchanged.length, 1, JSON.stringify({ result, repeated }));
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }

  console.log('PASS: @font-face parsing, linked stylesheet discovery, WOFF2/TTF conversion, and isolated font installation');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
