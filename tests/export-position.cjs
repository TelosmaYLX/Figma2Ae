const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {node, group, harness} = require('./export-options.cjs');
const SVGParser = require('../host/figma/svgParser.js');

const plain = value => JSON.parse(JSON.stringify(value));
const rect = (x, y, width, height) => ({x, y, width, height});
const checked = [];
async function check(name, fn) {
  try { await fn(); checked.push({name, passed: true}); }
  catch (e) { checked.push({name, passed: false, error: e.message}); }
}

(async () => {
  await check('node mode rebases fractional coordinates once and ignores SVG shift', async () => {
    const shape = node('RECTANGLE', 'shape', {
      width: 20, height: 10, cornerRadius: 0,
      fills: [{type: 'SOLID', color: {r: 1, g: 0, b: 0}}],
      fillGeometry: [{data:'M 0 0 L 20 0 L 20 10 L 0 10 Z',windingRule:'NONZERO'}],
      absoluteTransform: [[1,0,510.875],[0,1,220.875]],
      absoluteBoundingBox: rect(510.875,220.875,20,10)
    });
    const text = node('TEXT', 'text', {absoluteBoundingBox: rect(518.5,225.25,20,10), absoluteRenderBounds: rect(518.5,225.25,20,10)});
    const image = node('RECTANGLE', '*image', {absoluteBoundingBox: rect(528.75,222.25,20,10), absoluteRenderBounds: rect(528.75,222.25,20,10)});
    const scene = node('FRAME', 'scene', {children: [shape,text,image],
      absoluteBoundingBox: rect(500.125,200.375,100.25,60.5),
      absoluteRenderBounds: rect(487.625,192.125,140,90)});
    const h = harness(scene);
    const result = await h.run(true,false,false);
    assert.equal(h.calls.svg, 0);
    assert.deepEqual(result.ship.shift, {x:0,y:0});
    assert.deepEqual(result.ship.nodes[0].matrix.slice(4), [10.75,20.5]);
    assert.deepEqual([result.ship.texts[0].x,result.ship.texts[0].y], [18.375,24.875]);
    assert.deepEqual([result.images[0].x,result.images[0].y], [28,21]);
    assert.deepEqual([result.images[0].w,result.images[0].h], [21,11], 'Pad the fractional artwork without changing its transform');
    class CompItem { constructor() { this.width=300;this.height=300; } }
    const files = {nodes: JSON.stringify(result.ship.nodes)};
    function File(name) { this.exists=name in files;this.open=()=>{};this.close=()=>{};this.read=()=>files[name]; }
    File.encode = encodeURI;
    const models=[];
    const c=vm.createContext({CompItem, File, app:{project:{activeItem:new CompItem()}},
      SVGParser, AEShapeBuilder:{build(model){models.push(plain(model));return [];},getDiag(){return '';}}});
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../host/figma/figmaRunner.jsx'),'utf8'),c);
    c._mkShiftModel=()=>{throw new Error('Node import must not apply the SVG canvas shift');};
    assert.doesNotMatch(c.runImport('', '', '', '', 0, 0, 'nodes', ''), /error/i);
    assert.doesNotMatch(c.runImport('', '', '', '', 137.625, -43.25, 'nodes', ''), /error/i);
    assert.deepEqual(models[0],models[1]);
    assert.deepEqual(models[0].shapes[0].subpaths[0].verts[0], [10.75,20.5]);
  });

  await check('marked frame positions a single layer in both live import modes', async () => {
    const bounds = rect(220.25,180.5,20,10);
    const selected = node('RECTANGLE','Selected', {width:20,height:10,cornerRadius:0,
      absoluteBoundingBox:bounds,absoluteRenderBounds:bounds,absoluteTransform:[[1,0,bounds.x],[0,1,bounds.y]],
      fills:[{type:'SOLID',color:{r:1,g:0,b:0}}],
      fillGeometry:[{data:'M0 0H20V10H0Z',windingRule:'NONZERO'}]});
    const frame = node('FRAME','[root] Board',{width:800,height:480,children:[selected],absoluteBoundingBox:rect(100.25,100.5,800,480)});
    const outer = node('FRAME','[root] Outer',{width:1000,height:600,children:[frame],absoluteBoundingBox:rect(.25,.5,1000,600)});
    const h=harness(outer);
    h.figma.currentPage.selection=[selected];
    const exportTo = async (useNodes, target) => (await h.run(useNodes,false,false,false,{target})).ship;
    assert.deepEqual((await exportTo(false,'ae')).shift,{x:-120,y:-80});
    const live=await exportTo(true,'ae');
    assert.deepEqual(live.nodes[0].matrix.slice(4),[120,80]);
    assert.deepEqual(live.frame,{width:800,height:480});
    assert.equal(live.newComp,true);
    const direct=await exportTo(true,'aep');
    assert.deepEqual(direct.nodes[0].matrix.slice(4),[0,0]);
    assert.deepEqual(direct.frame,{width:20,height:10});
    assert.equal(direct.newComp,false);
    h.figma.currentPage.selection=[frame];
    h.figma.ui.onmessage({type:'unmark-root'});
    h.figma.currentPage.selection=[selected];
    const remaining=await exportTo(true,'ae');
    assert.deepEqual(remaining.nodes[0].matrix.slice(4),[220,180]);
    assert.deepEqual(remaining.frame,{width:1000,height:600});
    h.figma.currentPage.selection=[outer];
    h.figma.ui.onmessage({type:'unmark-root'});
    h.figma.currentPage.selection=[selected];
    const unmarked=await exportTo(true,'ae');
    assert.deepEqual(unmarked.nodes[0].matrix.slice(4),[0,0]);
    assert.deepEqual(unmarked.frame,{width:20,height:10});
    assert.equal(unmarked.newComp,true);
  });

  await check('a horizontal line can create an AE comp with a positive height', async () => {
    const bounds = rect(20, 30, 100, 0);
    const line = node('LINE', 'Line', {height:0, absoluteBoundingBox:bounds, absoluteRenderBounds:rect(20,29,100,2)});
    const h = harness(line);
    const {ship} = await h.run(true,false,false,false,{target:'ae'});
    assert.equal(ship.newComp,true);
    assert.deepEqual(ship.frame,{width:100,height:1});
  });

  await check('standalone AEP and PSD expand unclipped artwork on the original pixel grid', async () => {
    const layout = rect(500.125, 200.375, 100.25, 60.5);
    const ink = rect(487.625, 192.125, 140, 90);
    const artwork = node('RECTANGLE', '*Overflow', {
      absoluteBoundingBox: ink, absoluteRenderBounds: ink,
      absoluteTransform: [[1, 0, ink.x], [0, 1, ink.y]]
    });
    const scene = node('FRAME', 'Canvas', {children: [artwork], absoluteBoundingBox: layout,
      absoluteRenderBounds: ink, absoluteTransform: [[1, 0, layout.x], [0, 1, layout.y]]});
    const h = harness(scene);
    for (const target of ['aep', 'psd']) {
      scene.clipsContent = false;
      const expanded = await h.run(true, true, true, false, {target});
      assert.deepEqual(expanded.ship.frame, {width: 141, height: 91});
      assert.deepEqual(expanded.ship.nodeOrigin, {x: 487.125, y: 191.375});
      for (const image of [...expanded.images, ...expanded.references]) {
        assert.deepEqual([image.x, image.y], [0, 0]);
      }
      scene.clipsContent = true;
      const clipped = await h.run(true, true, true, false, {target});
      assert.deepEqual(clipped.ship.frame, {width: layout.width, height: layout.height});
      assert.deepEqual(clipped.ship.nodeOrigin, {x: layout.x, y: layout.y});
    }
  });

  await check('crop-bound changes preserve the scene origin across repeated measurements', async () => {
    const old = rect(600.25,348.375,206.5,107.25);
    const raster=group('raster',[],{absoluteBoundingBox:old,absoluteRenderBounds:old});
    const h=harness(raster),im=h.context._rasterMeta(raster,raster,false);
    im.x-=500.125;im.y-=300.5;
    raster.absoluteRenderBounds=rect(620.75,360.875,100.5,60.25);
    h.context._updateRasterBounds(im);
    const expected=[120.625,60.375,100.5,60.25,170.875,90.5];
    const values=()=>[im.x,im.y,im.w,im.h,im.cx,im.cy];
    assert.deepEqual(values(),expected);
    h.context._updateRasterBounds(im);
    assert.deepEqual(values(),expected,'Measuring the same crop twice must not move the image');
    raster.absoluteRenderBounds=old;
    h.context._updateRasterBounds(im);
    assert.deepEqual(values(),[100.125,47.875,206.5,107.25,203.375,101.5]);
  });

  await check('blend-pass export keeps auto-layout children at their original positions', async () => {
    const lead=node('RECTANGLE','leading artwork',{width:.25,height:10,opacity:.6});
    const glow=node('RECTANGLE','glow',{blendMode:'SOFT_LIGHT',width:20,height:10});
    // Simulate a transparent horizontal auto-layout frame. Hidden children leave the
    // layout; zero-opacity children retain their size and the following item spacing.
    const layout=node('FRAME','transparent layout',{children:[lead,glow],layoutMode:'HORIZONTAL',blendMode:'PASS_THROUGH',
      absoluteBoundingBox:rect(600.25,348.375,20.375,10)});
    Object.defineProperty(lead,'absoluteRenderBounds',{get:()=>rect(600.25,348.375,.25,10)});
    Object.defineProperty(glow,'absoluteRenderBounds',{get:()=>rect(600.25+(lead.visible ? .375 : 0),348.375,20,10)});
    Object.defineProperty(layout,'absoluteRenderBounds',{get(){
      const visible=layout.children.filter(n=>n.visible&&n.opacity>0).map(n=>n.absoluteRenderBounds);
      const left=Math.min(...visible.map(b=>b.x)),right=Math.max(...visible.map(b=>b.x+b.width));
      return rect(left,348.375,right-left,10);
    }});
    const h=harness(layout),passes=h.context._rasterBlendPasses(layout);
    assert.equal(passes.length,2);
    h.context._rasterOrigin={x:600.125,y:300.5};
    const im=h.context._rasterMeta(layout,layout,false);im.x-=600.125;im.y-=300.5;im.rasterPass=passes[1];
    let renderedX;
    layout.exportAsync=async()=>{renderedX=glow.absoluteRenderBounds.x;return new Uint8Array([1]);};
    await h.context._exportRasterPass(im);
    assert.equal(renderedX,600.625,'Rendering a separate glow must not reflow it into the preceding slot');
    assert.deepEqual([im.x,im.y,im.cx,im.cy],[0,47,10.5,52.5]);
    assert.equal(lead.visible,true);assert.equal(lead.opacity,.6);assert.equal(glow.blendMode,'SOFT_LIGHT');
    layout.exportAsync=async()=>{throw new Error('forced PNG failure');};
    await assert.rejects(()=>h.context._exportRasterPass(im),/forced PNG failure/);
    assert.equal(lead.visible,true);assert.equal(lead.opacity,.6);assert.equal(glow.blendMode,'SOFT_LIGHT');
  });

  await check('multi-frame export defaults to the page name while single-frame and [root] exports keep their frame name', async () => {
    const makeBoard = (title, x) => node('FRAME', title, {
      width: 100, height: 60,
      absoluteBoundingBox: rect(x, 0, 100, 60),
      absoluteRenderBounds: rect(x, 0, 100, 60),
      absoluteTransform: [[1, 0, x], [0, 1, 0]],
      fills: [{type: 'SOLID', color: {r: 0.2, g: 0.4, b: 0.8}}],
      fillGeometry: [{data: 'M0 0H100V60H0Z', windingRule: 'NONZERO'}],
      children: [],
    });
    const first = makeBoard('首页', 0);
    const second = makeBoard('详情页', 140);
    const page = node('PAGE', '落地页改版', {children: [first, second]});
    const h = harness(first);
    second.exportAsync = first.exportAsync;
    second.clone = first.clone;
    h.figma.currentPage.name = '当前页';
    h.figma.currentPage.selection = [first];
    const single = await h.run(true, false, false, false, {target: 'web'});
    assert.equal(single.ship.name, '首页');
    assert.equal(single.ship.pageName, '落地页改版');

    h.figma.currentPage.selection = [first, second];
    const multiAep = await h.run(true, false, false, false, {target: 'aep'});
    assert.equal(multiAep.ship.name, '落地页改版');
    assert.equal(multiAep.ship.pageName, '落地页改版');
    const multiWeb = await h.run(true, false, false, false, {target: 'web'});
    assert.equal(multiWeb.ship.name, '落地页改版');
    assert.equal(multiWeb.ship.pageName, '落地页改版');

    const rootItemA = node('RECTANGLE', '按钮A', {width: 20, height: 10, absoluteBoundingBox: rect(10, 10, 20, 10), absoluteRenderBounds: rect(10, 10, 20, 10), absoluteTransform: [[1, 0, 10], [0, 1, 10]], fills: [{type: 'SOLID', color: {r: 1, g: 0, b: 0}}], fillGeometry: [{data: 'M0 0H20V10H0Z', windingRule: 'NONZERO'}]});
    const rootItemB = node('RECTANGLE', '按钮B', {width: 20, height: 10, absoluteBoundingBox: rect(40, 10, 20, 10), absoluteRenderBounds: rect(40, 10, 20, 10), absoluteTransform: [[1, 0, 40], [0, 1, 10]], fills: [{type: 'SOLID', color: {r: 0, g: 1, b: 0}}], fillGeometry: [{data: 'M0 0H20V10H0Z', windingRule: 'NONZERO'}]});
    const markedRoot = node('FRAME', '[root] 弹窗', {width: 200, height: 120, children: [rootItemA, rootItemB], absoluteBoundingBox: rect(0, 0, 200, 120), absoluteRenderBounds: rect(0, 0, 200, 120), absoluteTransform: [[1, 0, 0], [0, 1, 0]]});
    markedRoot.parent = page;
    rootItemA.exportAsync = rootItemB.exportAsync = first.exportAsync;
    rootItemA.clone = rootItemB.clone = first.clone;
    h.figma.currentPage.selection = [rootItemA, rootItemB];
    const withRoot = await h.run(true, false, false, false, {target: 'ae'});
    assert.equal(withRoot.ship.name, '弹窗', '[root] frame name takes precedence over page name');
    assert.equal(withRoot.ship.pageName, '落地页改版');

    const otherBoard = makeBoard('独立画框', 0);
    const otherPage = node('PAGE', '另一个页面', {children: [otherBoard]});
    otherBoard.exportAsync = first.exportAsync;
    otherBoard.clone = first.clone;
    h.figma.getNodeByIdAsync = async id => (id === otherBoard.id ? otherBoard : null);
    const byId = await h.run(true, false, false, false, {target: 'web', selectionIds: [otherBoard.id]});
    assert.equal(byId.ship.name, '独立画框');
    assert.equal(byId.ship.pageName, otherPage.name);

    page.name = '   ';
    h.figma.currentPage.name = '   ';
    h.figma.currentPage.selection = [first, second];
    const fallback = await h.run(true, false, false, false, {target: 'aep'});
    assert.equal(fallback.ship.name, 'Selection (2)');
    assert.equal(fallback.ship.pageName, null);
  });
  for(const result of checked) console.log((result.passed?'PASS: ':'FAIL: ')+result.name+(result.error?'\n'+result.error:''));
  if(process.argv[2]) {
    const crypto=require('node:crypto'),file=path.resolve(process.argv[2]);
    const report={passed:checked.every(r=>r.passed),checks:checked,
      scope:'Actual exporter, SVG parser and host runner with simulated Figma scene behavior; native AE and live Figma rendering were not run',
      exporterSha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,'../figma-plugin/code.js'))).digest('hex')};
    fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(report,null,2));
  }
  if(checked.some(r=>!r.passed))process.exitCode=1;
})();
