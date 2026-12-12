const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..'), output = path.join(root, 'artifacts/undo/client', String(process.pid));
let testId = 0;
function harness({rememberFolder = true, failImages = false, lockedImageName, shadowRenderer, nativeFolder, activeCompId = 101, tempSuffix = '', probeResult, outputDir = output} = {}) {
  const dir = path.join(outputDir, String(++testId) + tempSuffix), assets = path.join(dir, 'assets');
  fs.mkdirSync(assets, {recursive: true});
  const native = [], pending = [], pickers = [], messages = [], folderCalls = [], elements = {}, launchCalls=[];
  let callbacks, active = 0, svgId = 0;
  const storage = new Map(rememberFolder ? [['f2a.imageFolder', assets]] : []);
  const disk = Object.create(fs);
  disk.writeFileSync = (file, data, encoding) => {
    if (path.dirname(path.resolve(file)) === assets) {
      if (failImages) { const e = new Error('ENOSPC'); e.code = 'ENOSPC'; throw e; }
      if (path.basename(file) === lockedImageName) { const e = new Error('EBUSY'); e.code = 'EBUSY'; throw e; }
    }
    return fs.writeFileSync(file, data, encoding);
  };
  const bridge = {start(opts) { callbacks = opts; return {stop(callback) { if (callback) callback(); }}; }, saveTemp(svg) { const file = path.join(dir, 'source-' + (++svgId) + '.svg'); fs.writeFileSync(file, svg); return file; }};
  const window = {addEventListener() {}, MKReport(m) { messages.push(m); }, __adobe_cep__: {
    getSystemPath() { return root.replaceAll('\\', '/'); },
    evalScript(script, callback) {
      if (script.startsWith('runImportBatch(')) {
        assert.equal(active, 0, 'Only one mutating native evaluation may run at a time'); active++;
        assert.doesNotMatch(script, /[^\x00-\x7f]/, 'CEP script arguments are ASCII literals');
        const file = JSON.parse(script.slice('runImportBatch('.length, -1));
        const job = JSON.parse(fs.readFileSync(file, 'utf8'));
        native.push({file, job, id: JSON.parse(fs.readFileSync(job.nodesPath, 'utf8'))[0]?.id}); pending.push(callback);
      } else if (script === 'mkFigmaTargetCompId()') callback(String(activeCompId));
      else if (script.indexOf('F2A 调色插件检测') !== -1) callback(probeResult || 'NO:probe');
      else if (/itemByID\(\d+\);return c\.duration/.test(script)) callback('2,24');
      else if (script.startsWith('mkChooseImageFolder(')) pickers.push(callback);
      else { assert.ok(!/^runImport\(|^runImportImages\(|^runOrganize\(/.test(script), 'Old split import entry must not be called'); if (callback) callback('loaded'); }
    }
  }};
  if (nativeFolder) window.cep={fs:{showOpenDialogEx(...args){folderCalls.push(args);return nativeFolder();}}};
  class Clock extends Date { static now() { return 123456789; } }
  const result={launchCalls,launchError:null};
  const launcherModule={exports:{}};
  vm.runInNewContext(fs.readFileSync(path.join(root,'client/aepLauncher.js'),'utf8'),{module:launcherModule,process:{platform:'win32',env:{SystemRoot:'C:/Windows'}},require(name){
    if(name==='child_process')return{execFile(file,args,options,callback){launchCalls.push({file,args,options});callback(result.launchError,'',result.launchError?result.launchError.message:'');}};
    return require(name);
  }});
  vm.runInNewContext(fs.readFileSync(path.join(root, 'client/figmaBridge.js'), 'utf8'), {
    window, Buffer, Date: Clock, process: {platform: 'linux'},
    document: {getElementById(id) { return elements[id] ||= {}; }}, setTimeout() {}, clearTimeout() {},
    localStorage: {getItem(k) { return storage.get(k) || ''; }, setItem(k, v) { storage.set(k, v); }, removeItem(k) { storage.delete(k); }},
    require(name) { if (name === 'fs') return disk; if (name === 'os') return {tmpdir: () => dir}; if(name.endsWith('/client/aepLauncher.js'))return launcherModule.exports; if (name.endsWith('/client/figmaRasterEffects.js') && shadowRenderer) return shadowRenderer; if (name.endsWith('/client/mkBridgeServer.js')) return bridge; return require(name); }
  });
  return Object.assign(result,{native, pending, pickers, messages, elements, storage, window, folderCalls, assets, get callbacks(){return callbacks;},
    setActiveComp(id) { activeCompId = id; },
    start(id, imageCount, compSize, batchId) { return callbacks.onSvg('<svg width="10" height="10"></svg>', {name: id, nodes: [{id, fills: [], strokes: []}], texts: [], effects: [], imageCount, compSize, batchId}); },
    images(id, reference = false, shadow = false, extra = {}) { callbacks.onImages(id ? [{name: id, ext: 'png', data: Buffer.from(id).toString('base64'), z: 3, reference, hidden: reference, external: shadow, shadowBase: shadow ? {data:'clean'} : null, ...extra}] : []); },
    abort(message){callbacks.onAbort(message);},
    finish() { assert.equal(active, 1); active--; pending.shift()('OK'); }
  });
}
module.exports={harness};
if(require.main===module){
const h = harness();
h.start('A', 1); h.start('B', 0);
assert.equal(h.native.length, 0, 'Wait for images before touching AE');
h.images('A'); assert.deepEqual(h.native.map(n => n.id), ['A']);
h.start('C', 1); h.images('C', false, false, {flipY:true});
assert.equal(h.native.length, 1, 'Later jobs stay queued during the native import');
h.finish(); assert.deepEqual(h.native.map(n => n.id), ['A', 'B']);
h.finish(); assert.deepEqual(h.native.map(n => n.id), ['A', 'B', 'C']);
assert.notEqual(h.native[0].file, h.native[1].file, 'Frozen timestamps must not overwrite queued metadata');
assert.notEqual(h.native[0].job.nodesPath, h.native[1].job.nodesPath);
assert.equal(h.native[0].job.compId, 101);
assert.equal(h.native[0].job.name, 'A', 'The frame name travels to AE so the import folders carry it');
assert.equal(JSON.parse(fs.readFileSync(h.native[2].job.imagesPath, 'utf8'))[0].name, 'C');
assert.equal(JSON.parse(fs.readFileSync(h.native[2].job.imagesPath, 'utf8'))[0].flipY, true, 'The live job passes the signed image orientation to AE');
h.finish();
const overlap = harness();
const pictures = name => [{name, ext:'png', data:Buffer.from(name).toString('base64')}];
overlap.start('A', 1, null, 'first');
overlap.setActiveComp(202);
overlap.start('B', 1, null, 'second');
assert.equal(overlap.callbacks.onImages(pictures('乙'), 'second').ok, true);
assert.equal(overlap.native.length, 0, 'B completes first but may not supply pictures to A');
assert.equal(overlap.callbacks.onImages(pictures('甲'), 'first').ok, true);
overlap.finish(); overlap.finish();
assert.deepEqual(overlap.native.map(n => [n.id, n.job.compId, JSON.parse(fs.readFileSync(n.job.imagesPath, 'utf8'))[0].name]),
  [['A', 101, '甲'], ['B', 202, '乙']]);
overlap.start('C', 1, null, 'third');
overlap.start('D', 1, null, 'fourth');
overlap.callbacks.onAbort('取消 D', 'fourth');
assert.equal(overlap.callbacks.onImages(pictures('丁'), 'fourth').ok, false);
assert.equal(overlap.callbacks.onImages(pictures('丙'), 'third').ok, true);
assert.deepEqual(overlap.native.map(n => n.id), ['A', 'B', 'C']);
overlap.finish();
const newFrame = harness({activeCompId: 0});
const frameSize = {width: 810.25, height: 432};
const existingFrame = harness({activeCompId: 202});
existingFrame.start('frame into current comp', 1, frameSize);
existingFrame.setActiveComp(303);
existingFrame.images('frame artwork');
assert.equal(existingFrame.native[0].job.compId, 202, 'A frame targets the composition active when it was sent');
assert.equal(existingFrame.native[0].job.compSize, undefined, 'An active composition takes precedence over creating one');
existingFrame.finish();
newFrame.start('new frame', 1, frameSize);
assert.equal(newFrame.native.length, 0, 'Wait for the image before creating a composition');
newFrame.images('frame artwork');
assert.deepEqual(newFrame.native[0].job.compSize, frameSize);
assert.equal(newFrame.native[0].job.compId, undefined);
newFrame.finish();
const canceled = harness({rememberFolder: false});
canceled.start('cancel images', 1, frameSize); canceled.images('image'); canceled.start('next', 0);
assert.equal(canceled.native.length, 0, 'A folder picker is outside the native transaction');
canceled.pickers.shift()('');
assert.equal(canceled.native.length,1);assert.equal(canceled.native[0].id,'next');canceled.finish();
assert.ok(canceled.messages.some(m=>/已取消导入/.test(m)));
const failed = harness({failImages: true});
failed.start('disk failure', 1); failed.start('after failure', 0); failed.images('image');
assert.deepEqual(failed.native.map(n => n.id), ['after failure']);
assert.ok(failed.messages.some(m => /图片保存失败/.test(m))); failed.finish();
const empty = harness(); empty.start('all PNGs failed', 2); empty.images();
assert.equal(empty.native.length,0);assert.ok(empty.messages.some(m=>/图片数据不完整/.test(m)));
empty.start('after incomplete batch',0);assert.equal(empty.native.length,1);empty.finish();
const aborted=harness();aborted.start('aborted PNG',1);aborted.start('after aborted PNG',0);
aborted.abort('图片「broken」导出失败');assert.equal(aborted.native.length,1);assert.equal(aborted.native[0].id,'after aborted PNG');aborted.finish();
const reference = harness();reference.start('reference job',1);reference.images('original PNG',true);
const savedReference=JSON.parse(fs.readFileSync(reference.native[0].job.imagesPath,'utf8'))[0];
assert.equal(savedReference.reference,true);assert.equal(savedReference.hidden,true);reference.finish();
const mask = 'shape/shape-17-1_蒙版';
const safeMask = 'shape_shape-17-1_蒙版';
const filenames = harness({tempSuffix: " %20 # & ' 路径\u2028"});
const names = [mask, safeMask + '_2', safeMask, 'shape\\shape-17-1_蒙版', 'CON', '卡片:亮度？?',
  "字面 %20 %2F # + [汉字] 'A&B' 💡", 'COM¹', 'LPT³.backup', 'CONOUT$', '图<>:"/\\|?*', '图层.  ', '...'];
filenames.start('mask paths', names.length);
filenames.callbacks.onImages(names.map(name => ({name, ext:'png', data:Buffer.from(name).toString('base64')})));
assert.equal(filenames.native.length, 1, filenames.messages.at(-1));
const savedImages = JSON.parse(fs.readFileSync(filenames.native[0].job.imagesPath, 'utf8'));
assert.deepEqual(savedImages.map(image => image.name), names, 'AE receives the original layer names');
assert.equal(savedImages[0].file, safeMask + '.png');
assert.equal(savedImages[4].file, '_CON.png');
assert.equal(savedImages[5].file, '卡片_亮度？_.png');
assert.equal(savedImages[6].file, "字面 _20 _2F # + [汉字] 'A&B' 💡.png");
assert.deepEqual(savedImages.slice(7).map(image => image.file),
  ['_COM¹.png', '_LPT³.backup.png', '_CONOUT$.png', '图_________.png', '图层.png', 'image.png']);
assert.equal(new Set(savedImages.map(image => image.file.toLowerCase())).size, names.length);
for (const image of savedImages) {
  const file = path.resolve(filenames.assets, image.file);
  assert.equal(path.dirname(file), filenames.assets, 'Images are written directly to the chosen folder');
  assert.equal(fs.readFileSync(file, 'utf8'), image.name, 'Similar names do not overwrite each other');
}
filenames.finish();
{
  const {encodePngRgba} = require('../openpencil/png.cjs');
  const batch = harness();
  function png(rgba) {
    return encodePngRgba(1, 1, Buffer.from(rgba)).toString('base64');
  }
  const name = '简中slogan';
  const outer = {name, data: png([219, 31, 49, 255]), z: 1};
  const inner = {name, data: png([23, 71, 211, 255]), path: ['group'], maskId: 'mask', z: 30};
  const matte = {name, data: png([255, 255, 255, 255]), path: ['group'], maskSource: 'mask', z: 11};
  const texture = {name: '纹理', data: png([9, 163, 81, 255]), path: ['group'], z: 20};
  function send(images) {
    batch.start('duplicate image names', images.length);
    batch.callbacks.onImages(images);
    const job = batch.native.at(-1).job;
    const records = JSON.parse(fs.readFileSync(job.imagesPath, 'utf8'));
    batch.finish();
    return records;
  }
  function checkSources(records, images) {
    assert.equal(records.length, images.length);
    for (const [index, record] of records.entries()) {
      const bytes = fs.readFileSync(path.join(batch.assets, record.file));
      assert.equal(bytes.toString('base64'), images[index].data,
        'Linked footage changed for ' + record.file + ' (z=' + record.z + ')');
    }
  }
  const first = [outer, matte, inner, texture], reordered = [matte, texture, inner, outer];
  const previous = send(first);
  checkSources(previous, first);
  const swappedSlogans = [inner, matte, outer, texture];
  checkSources(send(swappedSlogans), swappedSlogans);
  checkSources(previous, first);
  const current = send(reordered);
  checkSources(current, reordered);
  checkSources(previous, first);
  assert.deepEqual(send(reordered), current, 'Identical imports reuse the same footage paths');
}
const locked = harness({lockedImageName: safeMask + '.png'});
locked.start('locked mask', 1); locked.images(mask);
assert.equal(locked.native.length, 1, locked.messages.at(-1));
const savedLockedImage = JSON.parse(fs.readFileSync(locked.native[0].job.imagesPath, 'utf8'))[0];
assert.equal(savedLockedImage.name, mask);
assert.match(savedLockedImage.file, /^shape_shape-17-1_蒙版_123456789_\d+\.png$/);
assert.equal(fs.readFileSync(path.join(locked.assets, savedLockedImage.file), 'utf8'), mask);
locked.finish();
console.log('PASS: FIFO imports, safe image filenames and locked-file retries, picker cancellation, disk failure and empty batches');
(async()=>{
  let resolveShadow;
  const h=harness({shadowRenderer:{renderShadow(){return new Promise(resolve=>{resolveShadow=resolve;});}}});
  h.start('shadow',1);h.images('full render',false,true);h.start('next',0);
  await Promise.resolve();assert.equal(h.native.length,0,'Wait for the shadow PNG before importing any part of this job');
  resolveShadow(Buffer.from('shadow only').toString('base64'));
  await new Promise(setImmediate);assert.equal(h.native.length,1);
  const im=JSON.parse(fs.readFileSync(h.native[0].job.imagesPath,'utf8'))[0];
  assert.equal(im.external,true);assert.equal(fs.readFileSync(path.join(h.native[0].job.imageFolder,im.file),'utf8'),'shadow only');
  h.finish();assert.equal(h.native.length,2);h.finish();
  const bad=harness({shadowRenderer:{renderShadow(){return Promise.reject(new Error('forced decode failure'));}}});
  bad.start('bad shadow',1);bad.images('bad render',false,true);bad.start('after shadow failure',0);
  await new Promise(setImmediate);assert.deepEqual(bad.native.map(n=>n.id),['after shadow failure']);
  assert.ok(bad.messages.some(m=>/投影图片处理失败/.test(m)));bad.finish();
  console.log('PASS: asynchronous shadow extraction finishes before the single AE import and preserves FIFO ordering');
})().catch(e=>{console.error(e);process.exitCode=1;});
}
