'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const markdown = require('../client/markdown.js');
const {createDocument, serializeChildren} = require('./fake-dom.cjs');

function renderClient(source) {
  const doc = createDocument();
  const container = doc.createElement('div');
  markdown.render(container, source);
  return serializeChildren(container);
}

const LINK = ' target="_blank" rel="noopener noreferrer"';

const cases = [
  {
    name: 'headings, paragraphs and inline formatting',
    source: '## 标题\n\n正文 **粗体** 和 *斜体* 以及 ~~删除~~ 与 `code`。',
    html: '<h2>标题</h2><p>正文 <strong>粗体</strong> 和 <em>斜体</em> 以及 <del>删除</del> 与 <code>code</code>。</p>'
  },
  {
    name: 'nested unordered and ordered lists',
    source: '- 一\n  - 二\n    1. 三\n- 四',
    html: '<ul><li><p>一</p><ul><li><p>二</p><ol><li><p>三</p></li></ol></li></ul></li><li><p>四</p></li></ul>'
  },
  {
    name: 'ordered list starting number',
    source: '3. 第三\n4. 第四',
    html: '<ol start="3"><li><p>第三</p></li><li><p>第四</p></li></ol>'
  },
  {
    name: 'fenced code block keeps literal characters',
    source: '```js\nconst a = 1 < 2;\n```',
    html: '<pre><code>const a = 1 &lt; 2;</code></pre>'
  },
  {
    name: 'inline code keeps literal HTML',
    source: '`<b>`',
    html: '<p><code>&lt;b&gt;</code></p>'
  },
  {
    name: 'markdown link with parentheses in the URL and a title',
    source: '[文档](https://example.com/a_(b) "标题")',
    html: '<p><a href="https://example.com/a_(b)"' + LINK + ' title="标题">文档</a></p>'
  },
  {
    name: 'unsafe link schemes render as plain label text',
    source: '[点击](javascript:alert(1)) 和 [数据](data:text/html,x) 和 [文件](file:///C:/x)',
    html: '<p>点击 和 数据 和 文件</p>'
  },
  {
    name: 'raw HTML stays literal text',
    source: '支持 <免 AE> 升级 <img src=x onerror=alert(1)> <script>alert(1)</script>',
    html: '<p>支持 &lt;免 AE&gt; 升级 &lt;img src=x onerror=alert(1)&gt; &lt;script&gt;alert(1)&lt;/script&gt;</p>'
  },
  {
    name: 'image',
    source: '![图](https://example.com/a.png "图题")',
    html: '<p><img src="https://example.com/a.png" alt="图" title="图题" loading="lazy" referrerpolicy="no-referrer"></p>'
  },
  {
    name: 'table alignment and inline cells',
    source: '| 名称 | 说明 |\n| --- | :---: |\n| `a` | 内容 |',
    html: '<table><thead><tr><th>名称</th><th class="md-align-center">说明</th></tr></thead><tbody><tr><td><code>a</code></td><td class="md-align-center">内容</td></tr></tbody></table>'
  },
  {
    name: 'blockquote and horizontal rule',
    source: '> 引用\n\n---',
    html: '<blockquote><p>引用</p></blockquote><hr>'
  },
  {
    name: 'hard line breaks from trailing spaces and backslash',
    source: '一行  \n二行\\\n三行',
    html: '<p>一行<br>二行<br>三行</p>'
  },
  {
    name: 'underscores inside identifiers stay literal',
    source: 'export_html 与 a_b_c 和 _斜体_',
    html: '<p>export_html 与 a_b_c 和 <em>斜体</em></p>'
  },
  {
    name: 'bold spanning inline code followed by full-width punctuation',
    source: '- **Photoshop 扩展升级至 `v1.0.19`**：新增 **「保留斜切变换」**（可选）',
    html: '<ul><li><p><strong>Photoshop 扩展升级至 <code>v1.0.19</code></strong>：新增 <strong>「保留斜切变换」</strong>（可选）</p></li></ul>'
  },
  {
    name: 'bare URL autolink trims Chinese punctuation',
    source: '见 https://example.com/path）。',
    html: '<p>见 <a href="https://example.com/path"' + LINK + '>https://example.com/path</a>）。</p>'
  },
  {
    name: 'angle-bracket autolink',
    source: '<https://example.com/a?b=1&c=2>',
    html: '<p><a href="https://example.com/a?b=1&amp;c=2"' + LINK + '>https://example.com/a?b=1&amp;c=2</a></p>'
  },
  {
    name: 'backslash escapes',
    source: '\\*不是斜体\\* 与 \\`反引号\\`',
    html: '<p>*不是斜体* 与 `反引号`</p>'
  },
  {
    name: 'CRLF input and empty notes',
    source: '## 标题\r\n\r\n- 项',
    html: '<h2>标题</h2><ul><li><p>项</p></li></ul>'
  },
  {name: 'empty input', source: '', html: ''}
];

for (const item of cases) {
  assert.equal(renderClient(item.source), item.html, item.name);
}

// The Figma plugin is a single HTML file, so ui.html embeds a minified copy of client/markdown.js.
// Verify the embedded copy produces exactly the same markup for every fixture.
const html = fs.readFileSync(path.join(__dirname, '../figma-plugin/ui.html'), 'utf8');
const start = html.indexOf('/* BEGIN release notes Markdown renderer');
const end = html.indexOf('/* END release notes Markdown renderer */');
assert.ok(start !== -1 && end > start, 'ui.html contains the generated Markdown renderer block');
const snippet = html.slice(start, end).replace(/\/\* BEGIN[^\n]*\*\/\s*/, '');
const windowObj = {};
vm.runInNewContext(snippet, {window: windowObj});
assert.equal(typeof windowObj.F2AMarkdown.render, 'function', 'The embedded renderer exposes window.F2AMarkdown');

function renderFigma(source) {
  const doc = createDocument();
  const container = doc.createElement('div');
  windowObj.F2AMarkdown.render(container, source);
  return serializeChildren(container);
}

for (const item of cases) {
  assert.equal(renderFigma(item.source), item.html, 'Figma renderer parity: ' + item.name);
}

console.log('PASS: release notes render Markdown safely and the AE panel and Figma plugin renderers stay in sync');
