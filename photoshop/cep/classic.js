/* Photoshop CC 2019 – 2022 (through 23.2) uses CEP and ExtendScript. */
(function () {
  'use strict';
  const cep = window.__adobe_cep__;
  const fs = require('fs');
  const path = require('path');
  const http = require('http');
  const {URL} = require('url');
  const {promisify} = require('util');
  const extension = decodeURI(cep.getSystemPath('extension')).replace(/^file:\/\/\/?/, '');
  const {selectionTree, linkedSelection} = require(path.join(extension, 'shared', 'selection.js'));
  const {planBlendRenames, planClearBlendRenames, formatBlendResult, formatClearBlendResult} = require(path.join(extension, 'shared', 'blendNames.js'));
  const mkdtemp = promisify(fs.mkdtemp), readFile = promisify(fs.readFile);
  const unlink = promisify(fs.unlink), rmdir = promisify(fs.rmdir);
  let current = null;

  function host(method, args) {
    const params = args.map(value => JSON.stringify(value).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'));
    return new Promise((resolve, reject) => {
      cep.evalScript('F2AClassicPS.' + method + '(' + params.join(',') + ')', function (result) {
        try {
          const response = JSON.parse(result);
          if (response.error) throw new Error(response.error);
          resolve(response.value);
        } catch (error) { reject(error); }
      });
    });
  }

  function request(url, options) {
    return new Promise((resolve, reject) => {
      const target = new URL(url);
      const call = http.request({hostname: target.hostname, port: target.port, family: 4, path: target.pathname + target.search,
        method: options.method || 'GET', headers: options.headers}, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () => resolve({ok: res.statusCode >= 200 && res.statusCode < 300,
          json: async () => JSON.parse(Buffer.concat(chunks).toString('utf8'))}));
      });
      call.on('error', reject);
      call.end(options.body);
    });
  }

  async function createFile(name) {
    const dir = await mkdtemp(path.join(require('os').tmpdir(), 'f2a-ps-'));
    const nativePath = path.join(dir, name);
    return {nativePath, read: () => readFile(nativePath), async delete() {
      try { await unlink(nativePath); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      finally { await rmdir(dir); }
    }};
  }

  function theme() {
    const color = JSON.parse(cep.getHostEnvironment()).appSkinInfo.panelBackgroundColor.color;
    document.body.style.backgroundColor = 'rgb(' + [color.red, color.green, color.blue].join(',') + ')';
    document.body.style.color = color.red > 160 ? '#202020' : '#eeeeee';
  }
  theme();
  cep.addEventListener('com.adobe.csxs.events.ThemeColorChanged', theme);
  window.F2AClassicPhotoshop = {
    fetch: request,
    entrypoints: {setup(options) {
      const panel = options.panels.photoshopToAe;
      const visibility = () => { if (document.hidden) panel.hide(); else panel.show(); };
      document.addEventListener('visibilitychange', visibility);
      window.addEventListener('unload', panel.hide);
      visibility();
    }},
    storage: {formats: {binary: 'binary'}, localFileSystem: {getTemporaryFolder: async () => ({createFile})}},
    selection: () => current,
    async refreshSelection() {
      current = await host('selection', []);
      return current;
    },
    localDocumentPath: state => state && state.file,
    async link(state, file) {
      const tree = await host('tree', [state.documentId, file]);
      return {file, selection: linkedSelection(tree, state.ids)};
    },
    async stage(state, file, layered, readGroupMasks, convertShapes) {
      const tree = await host('tree', [state.documentId, '']);
      await host('stage', [state.documentId, selectionTree(tree, state.ids), file.nativePath, layered, !!readGroupMasks, !!convertShapes]);
      return '';
    },
    async markBlends(state) {
      if (!state || !state.documentId) throw new Error('请先打开 Photoshop 文档。');
      const tree = await host('blendTree', [state.documentId]);
      const plan = planBlendRenames(tree);
      if (plan.renames.length) {
        await host('applyBlendRenames', [state.documentId, plan.renames, plan.unlockIds, '标注叠加模式']);
      }
      return {changed: plan.renames.length, message: formatBlendResult(plan.summary), summary: plan.summary};
    },
    async clearBlends(state) {
      if (!state || !state.documentId) throw new Error('请先打开 Photoshop 文档。');
      const tree = await host('blendTree', [state.documentId]);
      const plan = planClearBlendRenames(tree);
      if (plan.renames.length) {
        await host('applyBlendRenames', [state.documentId, plan.renames, plan.unlockIds, '清除叠加标注']);
      }
      return {changed: plan.renames.length, message: formatClearBlendResult(plan.summary), summary: plan.summary};
    },
  };
})();
