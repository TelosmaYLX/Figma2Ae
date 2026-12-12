const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {EventEmitter, once} = require('node:events');
const {shipToAeBridge} = require('../scripts/openpencil-export.cjs');
const {connectRawWebSocket} = require('../openpencil/bridge.cjs');
const {group, node, harness} = require('./export-options.cjs');
const root = path.join(__dirname, '..');

function bridgeHarness(handlers = {}) {
  let request, nextTimer = 0;
  const batches = [], batchIds = [], imports = [], aborts = [], timers = new Map();
  const context = vm.createContext({
    module: {exports: {}}, Buffer,
    require(name) {
      if (name !== 'http') return require(name);
      return {createServer(handler) { request = handler; return {on() {}, listen() {}}; }};
    },
    setTimeout(fn, ms) { timers.set(++nextTimer, {fn, ms}); return nextTimer; },
    clearTimeout(id) { timers.delete(id); }
  });
  vm.runInContext(fs.readFileSync(path.join(root, 'client/mkBridgeServer.js'), 'utf8'), context);
  context.module.exports.start({
    onSvg(svg, meta) { imports.push({svg, meta}); },
    onImages(images, id) { batches.push(images); batchIds.push(id); },
    onAbort(message, id) { aborts.push({message, id}); },
    ...handlers
  });
  function send(message, expected = message.type !== 'export-abort', split = false) {
    const req = new EventEmitter(); req.method = 'POST';
    let response;
    request(req, {writeHead() {}, end(body) { response = JSON.parse(body); }});
    const bytes = Buffer.from(JSON.stringify(message));
    if (split) for (const byte of bytes) req.emit('data', Buffer.from([byte]));
    else req.emit('data', bytes);
    req.emit('end');
    assert.equal(response.ok, expected, response.error);
    return response;
  }
  return {send, batches, batchIds, imports, timers, aborts};
}
function uiHarness(bridge, main, httpPost) {
  const html = fs.readFileSync(path.join(root, 'figma-plugin/ui.html'), 'utf8'), elements = {};
  for (const m of html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) elements[m[1]] = {checked: /\bchecked\b/.test(m[0]), disabled: /\bdisabled\b/.test(m[0])};
  elements['raster-scale'].value='1';
  elements['text-mode'].value=html.match(/<select id="text-mode"[^>]*>[\s\S]*?<option value="([^"]+)" selected/)[1];
  elements['native-image-masks'].value='separate';
  let socket;
  function WebSocket(url) {
    if (url.endsWith('/plugin')) return;
    socket = this; this.readyState = 1;
    this.send = text => this.onmessage({data:JSON.stringify(bridge.send(JSON.parse(text)))});
  }
  const window = {};
  vm.runInNewContext(html.match(/<script>([\s\S]*)<\/script>/)[1], {
    window, WebSocket, document: {getElementById: id => elements[id]},
    fetch:async(url,opts)=>httpPost && opts?.method === 'POST' ? httpPost(JSON.parse(opts.body)) :
      {ok:true,json:async()=>({directory:'D:/Figma Assets',singleLayerLabel:true})},
    parent: {postMessage(m) { main.figma.ui.onmessage(m.pluginMessage); }}, setTimeout() {}
  });
  main.figma.ui.postMessage = m => window.onmessage({data: {pluginMessage: m}});
  socket.onopen();
  main.context.reportSelection();
  return {elements, socket};
}
(async () => {
  const bridge = bridgeHarness();
  const svg = '<svg width="100" height="60"></svg>';
  bridge.send({svg, imageCount: 3, imageBatch: true, nodes: []});
  bridge.send({type: 'image', total: 3, image: {name: 'first'}});
  assert.equal(bridge.batches.length, 0); assert.equal(bridge.timers.size, 0, 'A slow PNG must not cause a timeout flush');
  bridge.send({type: 'image', total: 3, image: {name: 'third'}}); // one PNG failed in Figma
  bridge.send({type: 'images-complete'}, false);
  assert.equal(bridge.batches.length, 0);assert.equal(bridge.aborts.length,1,'Do not import partial image batches');
  bridge.send({type: 'images-complete'}, false);
  assert.equal(bridge.batches.length, 0, 'Do not organize failed batches');
  bridge.send({svg, imageCount: 1, imageBatch: true}); bridge.send({type: 'images-complete'}, false);
  assert.equal(bridge.batches.length, 0);assert.equal(bridge.aborts.length,2);
  bridge.send({svg, imageCount: 1}); bridge.send({type: 'image', total: 1, image: {name: 'old plugin'}});
  assert.equal(bridge.batches.length, 1, 'Older plugins still finish by image count');
  bridge.send({svg,imageCount:2,imageBatch:true});bridge.send({type:'image',total:2,image:{name:'partial'}});
  bridge.send({type:'export-abort',message:'图片「broken」导出失败'});
  bridge.send({type:'images-complete'},false);assert.equal(bridge.batches.length,1);assert.equal(bridge.aborts.length,3);

  const interleaved = bridgeHarness();
  const start = (batchId, imageCount = 1) => ({type:'svg', svg, batchId, imageCount, imageBatch:true});
  const picture = (batchId,index = 0) => ({type:'image',batchId,index,image:{name:batchId+index}});
  const end = batchId => ({type:'images-complete',batchId});
  // Explicit HTTP batches can disappear before the first image, between images,
  // or after the last image but before images-complete. Never flush on expiry.
  const idle = bridgeHarness();
  idle.send(start('empty'));
  const [first] = idle.timers.values();
  assert.equal(first.ms, 5 * 60 * 1000);
  idle.send(start('slow',2));
  idle.send(picture('slow'));
  assert.deepEqual([...idle.timers.keys()],[1,3], 'Only the active batch refreshes its deadline');
  first.fn();
  idle.send(picture('empty'),false);
  idle.send(picture('slow',1));
  assert.deepEqual([...idle.timers.keys()],[4]);
  idle.timers.get(4).fn();
  idle.send(end('slow'),false);
  assert.deepEqual(idle.aborts.map(item=>item.id),['empty','slow']);
  assert.equal(idle.batches.length,0);
  assert.equal(idle.timers.size,0);
  interleaved.send({...start('A',2),name:'画板🌕',texts:[{characters:'春日活动'}]}, true, true);
  assert.equal(interleaved.imports[0].meta.name,'画板🌕');
  assert.equal(interleaved.imports[0].meta.texts[0].characters,'春日活动');
  interleaved.send(picture('A',1));
  interleaved.send(start('B'));
  interleaved.send(picture('B'));
  interleaved.send(end('B'));
  interleaved.send(picture('A',0));
  interleaved.send(end('A'));
  assert.deepEqual(interleaved.batchIds,['B','A']);
  assert.deepEqual(interleaved.batches.map(b=>Array.from(b,x=>x.name)),[['B0'],['A0','A1']]);
  interleaved.send(start('C')); interleaved.send(start('D',2));
  interleaved.send(picture('D')); interleaved.send(picture('D'),false);
  interleaved.send(end('D'),false);
  interleaved.send(start('E')); interleaved.send({type:'export-abort',batchId:'E'});
  interleaved.send(picture('E'),false);
  interleaved.send(picture('C')); interleaved.send(end('C'));
  assert.deepEqual(interleaved.aborts.map(x=>x.id),['D','E']);
  assert.deepEqual(interleaved.batchIds,['B','A','C']);
  assert.equal(interleaved.timers.size,0, 'Completion, cancellation and errors must all clear idle timers');
  const refused = bridgeHarness({onImages(){return {ok:false,error:'拒绝导入'};}});
  refused.send(start('F')); refused.send(picture('F'));
  assert.equal(refused.send(end('F'),false).error,'拒绝导入');
  const thrown = bridgeHarness({onImages(){throw new Error('导入异常');}});
  thrown.send(start('G')); thrown.send(picture('G'));
  assert.equal(thrown.send(end('G'),false).error,'导入异常');

  // A disconnected window must release its own job without canceling an HTTP export.
  const closed = new EventEmitter(), received = [];
  const server = require('../client/mkBridgeServer.js').start({
    port:0,
    onAbort(message, id) { closed.emit('aborted', id); },
    onImages(images, id) { received.push([id, images[0].name]); }
  });
  await once(server,'listening');
  try {
    const aePort = server.address().port;
    let ws;
    const ack = await new Promise((resolve, reject) => {
      ws = connectRawWebSocket('ws://127.0.0.1:' + aePort, {
        onOpen() { ws.send(JSON.stringify(start('disconnected'))); },
        onMessage:resolve, onError:reject
      });
    });
    assert.equal(JSON.parse(ack).ok, true);
    const transfer = shipToAeBridge({svg, name:'画框', images:[{name:'图片'}]}, {aePort});
    const aborted = once(closed, 'aborted', {signal:AbortSignal.timeout(5000)});
    ws.close();
    const [[cancelledId]] = await Promise.all([aborted, transfer]);
    assert.equal(cancelledId, 'disconnected');
    assert.equal(received.length, 1);
    assert.ok(received[0][0]);
    assert.equal(received[0][1], '图片');
  } finally {
    await new Promise(resolve => server.stop(resolve));
  }
  const requests = [];
  const rejected = require('node:http').createServer(async (req,res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    requests.push(message);
    res.end(message.type === 'image' ? 'invalid' : JSON.stringify({ok:true}));
  });
  rejected.listen(0,'127.0.0.1');
  await once(rejected,'listening');
  try {
    await assert.rejects(shipToAeBridge({svg,images:[{name:'图片'}]}, {aePort:rejected.address().port}), /响应无效/);
    assert.deepEqual(requests.map(m=>m.type), ['svg','image','export-abort']);
    assert.ok(requests[0].batchId);
    assert.ok(requests.every(m=>m.batchId === requests[0].batchId));
  } finally {
    await new Promise(resolve => rejected.close(resolve));
  }

  // Exercise both actual scripts and the bridge together, including the two UI buttons.
  const connected = bridgeHarness(), scene = group('画框', [group('卡片', [node('TEXT', '卡片标题')])]), main = harness(scene);
  const ui = uiHarness(connected, main);
  ui.elements['mark-raster'].onclick();
  assert.equal(scene.name, '*画框');
  ui.elements['unmark-raster'].onclick(); assert.equal(scene.name, '画框');
  scene.children[0].name = '*卡片';
  await main.context.exportSelectionSVG(true, true, true, false, false);
  assert.equal(connected.imports.length, 1); assert.equal(connected.imports[0].meta.imageCount, 2);
  assert.ok(connected.imports[0].meta.batchId);
  assert.equal(connected.batchIds[0],connected.imports[0].meta.batchId);
  assert.equal(connected.imports[0].meta.nodes.length, 0);
  assert.equal(connected.batches.length, 1); assert.equal(connected.batches[0].length, 2);
  assert.equal(connected.batches[0].filter(im=>im.reference&&im.hidden).length,1);
  assert.equal(ui.elements.ship.disabled, false); assert.equal(ui.elements['mark-raster'].disabled, false);
  const pending = [];
  ui.socket.send = text => pending.push(JSON.parse(text));
  await main.context.exportSelectionSVG(true, true, true, false, false);
  assert.equal(ui.elements.ship.disabled, true, 'Wait for the final acknowledgement');
  assert.equal(pending.at(-1).type, 'images-complete');
  const reply = ack => ui.socket.onmessage({data:JSON.stringify(ack)});
  reply({ok:true,queued:true});
  assert.doesNotMatch(ui.elements.msg.textContent,/已发送/);
  reply({ok:false,error:'图片被拒绝'});
  assert.equal(pending.at(-1).type, 'export-abort');
  assert.ok(pending.every(m=>m.batchId === pending[0].batchId));
  for (let i = 2; i < pending.length; i++) reply({ok:true});
  assert.match(ui.elements.msg.textContent,/图片被拒绝/, 'Stale replies must not replace a failure with success');
  assert.equal(ui.elements.ship.disabled, false);
  const posts = [];
  let allowSvg;
  const gate = new Promise(resolve => { allowSvg = resolve; });
  const httpMain = harness(scene), fallback = uiHarness(bridgeHarness(), httpMain, async message => {
    posts.push(message);
    if (message.type === 'svg') await gate;
    return {ok:true, json:async()=>({ok:true})};
  });
  fallback.socket.send = () => {};
  await httpMain.context.exportSelectionSVG(true, true, true, false, false);
  fallback.socket.readyState = 3;
  fallback.socket.onclose();
  assert.match(fallback.elements.msg.textContent, /AE 连接已断开/);
  await httpMain.context.exportSelectionSVG(true, true, true, false, false);
  assert.deepEqual(posts.map(m=>m.type), ['svg'], 'No image may overtake its HTTP header');
  fallback.socket.onmessage({data:JSON.stringify({ok:false,error:'旧批次'})});
  assert.doesNotMatch(fallback.elements.msg.textContent, /旧批次/);
  fallback.socket.onopen();
  allowSvg();
  await new Promise(setImmediate);
  assert.deepEqual(posts.map(m=>m.type), ['svg','image','image','images-complete']);
  assert.ok(posts.every(m=>m.batchId === posts[0].batchId));
  assert.match(fallback.elements.msg.textContent, /已发送到 AE/);
  const at = (layer, x, y) => Object.assign(layer, {
    absoluteBoundingBox: {x,y,width:layer.width,height:layer.height},
    absoluteRenderBounds: {x,y,width:layer.width,height:layer.height}, absoluteTransform: [[1,0,x],[0,1,y]]
  });
  const textA = at(node('TEXT', '文字 A'), -24, 150);
  const textB = at(node('TEXT', '文字 B'), 124, 119);
  const textBridge = bridgeHarness(), textMain = harness(group('文字画框', [textA, textB]));
  textMain.figma.currentPage.selection = [textA, textB];
  const textUi = uiHarness(textBridge, textMain);
  assert.equal(textUi.elements['text-mode'].value, 'vector');
  textUi.elements['text-mode'].value = 'png';
  const post = textMain.figma.ui.postMessage;
  const finished = new Promise(resolve => {
    textMain.figma.ui.postMessage = m => { post(m); if (m.type === 'export-state' && !m.busy) resolve(); };
  });
  textUi.elements.ship.onclick(); await finished;
  assert.equal(textBridge.imports[0].meta.texts.length, 0);
  const textCompSize = textBridge.imports[0].meta.compSize;
  assert.deepEqual([textCompSize?.width, textCompSize?.height], [248, 91], 'The new comp fits the combined bounds of the selected layers');
  assert.equal(textBridge.batches.length, 1);
  assert.deepEqual(Array.from(textBridge.batches[0].filter(im => !im.reference), im => [im.sourceId, im.x, im.y]),
    [[textA.id, 0, 31], [textB.id, 148, 0]], 'PNG text reaches the bridge at its original relative position');
  const policyBridge = bridgeHarness(), policyMain = harness(node('FRAME', '选项画框', {clipsContent: true, fills: [{type: 'SOLID'}],
    width: 810.25, height: 432, absoluteBoundingBox: {x: 20, y: 30, width: 810.25, height: 432},
    children: [group('Group', [node('TEXT', '组文字')]), node('INSTANCE', 'Instance', {children: [node('TEXT', '实例文字')]}),
      node('VECTOR', '矢量边框', {fills: [{type:'SOLID',color:{r:1,g:0,b:0}}], fillGeometry: [{data:'M0 0H100V60H0Z',windingRule:'NONZERO'}]})]}));
  const policyUi = uiHarness(policyBridge, policyMain);
  assert.equal(policyUi.elements.rasterallgroups.checked, false); assert.equal(policyUi.elements.rasterinstances.checked, false); assert.equal(policyUi.elements.enableclip.checked, true);
  assert.equal(policyUi.elements['raster-vector-shapes'].checked, false);
  policyUi.elements['raster-vector-shapes'].checked = true;
  policyUi.elements.rasterallgroups.checked = true; policyUi.elements.rasterinstances.checked = true; policyUi.elements.enableclip.checked = false;
  const policyPost = policyMain.figma.ui.postMessage;
  const policyDone = new Promise(resolve => {
    policyMain.figma.ui.postMessage = m => { policyPost(m); if (m.type === 'export-state' && !m.busy) resolve(); };
  });
  policyUi.elements.ship.onclick(); await policyDone;
  const compSize = policyBridge.imports[0].meta.compSize;
  assert.deepEqual([compSize.width, compSize.height], [810.25, 432], 'The live import uses frame bounds through the actual UI and bridge');
  assert.equal(policyBridge.batches[0].filter(im=>!im.reference).length, 3); assert.equal(policyBridge.imports[0].meta.texts.length, 0);
  assert.ok(policyBridge.batches[0].some(im => im.name === '矢量边框' && im.rasterScale === 1));
  assert.equal(policyBridge.imports[0].meta.nodes.some(n => n.name === '矢量边框'), false);
  const policyGroupContainers = policyBridge.imports[0].meta.containers.filter(c => !c.singleLayer);
  assert.equal(policyGroupContainers.length, 1); assert.equal(policyGroupContainers[0].clip, false);
  assert.deepEqual(Array.from(policyBridge.imports[0].meta.containers.filter(c => c.singleLayer), c => c.name).sort(), ['Group', 'Instance', '矢量边框']);
  const artwork = at(node('RECTANGLE', 'Selected shape', {cornerRadius:0,
    fillGeometry:[{data:'M0 0H100V60H0Z',windingRule:'NONZERO'}],
    fills:[{type:'SOLID',color:{r:1,g:0,b:0}}]}), 1120.25, 580.5);
  const label = at(node('TEXT', 'Selected text'), 1140.25, 610.5);
  const raster = at(node('RECTANGLE', '*Selected image'), 1220.25, 660.5);
  const inner = at(node('FRAME', '[root] Inner', {width:320,height:280,children:[artwork,label,raster]}), 1100.25, 560.5);
  const sibling = at(node('TEXT','Outside selection'), 1450.25, 730.5);
  const outer = at(node('FRAME', 'Board', {width:810.5,height:480,children:[inner,sibling]}), 1000.25, 500.5);
  const rootBridge = bridgeHarness(), rootMain = harness(outer), rootUi = uiHarness(rootBridge, rootMain);
  assert.equal(rootUi.elements['mark-root'].disabled, false);
  rootUi.elements['mark-raster'].onclick();
  rootUi.elements['mark-root'].onclick();
  rootUi.elements['mark-root'].onclick();
  assert.equal(outer.name, '[root] *Board');
  rootUi.elements['unmark-root'].onclick();
  assert.equal(outer.name, '*Board');
  rootUi.elements['mark-root'].onclick();
  rootUi.elements['unmark-raster'].onclick();
  assert.equal(outer.name, '[root] Board', 'Both markers can be removed independently');
  rootMain.figma.currentPage.selection = [inner]; rootMain.context.reportSelection();
  rootUi.elements['text-mode'].value = 'editable';
  const rootPost = rootMain.figma.ui.postMessage;
  const rootDone = new Promise(resolve => {
    rootMain.figma.ui.postMessage = m => { rootPost(m); if (m.type === 'export-state' && !m.busy) resolve(); };
  });
  rootUi.elements.ship.onclick(); await rootDone;
  const sent = rootBridge.imports[0].meta;
  assert.equal(sent.name, 'Inner', 'The nearest marked frame takes precedence');
  assert.deepEqual([sent.compSize.width,sent.compSize.height], [320,280]);
  assert.deepEqual(Array.from(sent.nodes, shape => shape.sourceId), [artwork.id]);
  assert.deepEqual(Array.from(sent.nodes[0].matrix.slice(4)), [20,20]);
  assert.deepEqual(Array.from(sent.texts, text => [text.sourceId,text.x,text.y]), [[label.id,40,50]]);
  assert.deepEqual([sent.containers[0].x,sent.containers[0].y], [0,0]);
  assert.deepEqual(Array.from(rootBridge.batches[0], image => [image.sourceId,image.x,image.y]), [[raster.id,120,100],[inner.id,0,0]]);
  rootMain.figma.currentPage.selection = [inner,sibling];
  await rootMain.context.exportSelectionSVG(true,true,true,false,false,false,{target:'ae'});
  const shared = rootBridge.imports[1].meta;
  assert.equal(shared.name, 'Board', 'Multi-selection uses its closest common marked frame');
  assert.deepEqual([shared.compSize.width,shared.compSize.height], [810.5,480]);
  assert.deepEqual(Array.from(shared.nodes[0].matrix.slice(4)), [120,80]);
  rootMain.figma.currentPage.selection = [outer]; rootMain.context.reportSelection();
  rootUi.elements['unmark-root'].onclick();
  assert.equal(outer.name, 'Board');
  rootMain.figma.currentPage.selection = [artwork]; rootMain.context.reportSelection();
  for (const id of ['mark-root','unmark-root']) {
    assert.equal(rootUi.elements[id].disabled, false);
    rootUi.elements[id].onclick();
    assert.equal(rootUi.elements.msg.textContent, '请选择画框');
  }
  rootMain.figma.currentPage.selection = [inner,sibling];
  await rootMain.context.exportSelectionSVG(true,true,true,false,false,false,{target:'ae'});
  assert.match(rootUi.elements.msg.textContent, /同一基准画框/);
  assert.equal(rootBridge.imports.length, 2, 'A mixed selection must not queue an import');
  const blendBridge=bridgeHarness(),blendMain=harness(group('叠加',[node('RECTANGLE','底图',{cornerRadius:0,fills:[{type:'SOLID'}]}),node('RECTANGLE','柔光',{blendMode:'SOFT_LIGHT'}),node('TEXT','标题')]));
  const blendUi=uiHarness(blendBridge,blendMain);
  assert.equal(blendUi.elements.mergeblends.checked,true);
  async function clickBlend(){const post=blendMain.figma.ui.postMessage;await new Promise(resolve=>{blendMain.figma.ui.postMessage=m=>{post(m);if(m.type==='export-state'&&!m.busy){blendMain.figma.ui.postMessage=post;resolve();}};blendUi.elements.ship.onclick();});}
  await clickBlend();
  assert.equal(blendBridge.batches[0].filter(im=>im.mergedBlend).length,1,'Blend checkbox reaches exporter through the real iframe');
  blendUi.elements.mergeblends.checked=false;await clickBlend();
  assert.equal(blendBridge.batches[1].filter(im=>im.mergedBlend).length,0);
  const failedBridge=bridgeHarness(),failedMain=harness(group('page',[group('*broken image',[node('RECTANGLE','art')])]));
  failedMain.figma.currentPage.selection[0].children[0].exportAsync=async()=>{throw new Error('render failed');};
  const failedUi=uiHarness(failedBridge,failedMain);
  await failedMain.context.exportSelectionSVG(true,true,true,false,true,false,{});
  assert.equal(failedBridge.imports.length,1);assert.equal(failedBridge.batches.length,0);assert.equal(failedBridge.aborts.length,1);
  assert.match(failedUi.elements.msg.textContent,/broken_image.*render failed/);
  assert.equal(failedUi.elements.ship.disabled,false);
  console.log('PASS: concurrent AE batches, split UTF-8, disconnects, old protocol, OpenPencil HTTP and Figma UI acknowledgments, mark buttons');
})().catch(e => { console.error(e); process.exitCode = 1; });
