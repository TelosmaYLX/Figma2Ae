const assert = require('node:assert/strict');
const {node, group, harness} = require('./export-options.cjs');
const geometry = [{data:'M0 0H100V60H0Z',windingRule:'NONZERO'}];
const solid = (name, extra={}) => node('RECTANGLE',name,{fillGeometry:geometry,cornerRadius:0,
  fills:[{type:'SOLID',color:{r:.2,g:.4,b:.7}}],...extra});
const image = (name, mode='FILL') => solid(name,{fills:[{type:'IMAGE',imageHash:name,scaleMode:mode}]});
function setup(root) {
  const h=harness(root);
  h.figma.getImageByHash=()=>({getBytesAsync:async()=>Buffer.from([0x89,0x50,0,0]),getSizeAsync:async()=>({width:100,height:60})});
  return h;
}
async function check() {
  // Images already rasterized by the author stay separate, at any nesting/selection boundary.
  for(const mode of ['FILL','FIT','CROP']) {
    const card=group('card',[solid('background'),group('pictures',[image('photo A',mode),image('photo B',mode)]),solid('button')]);
    const h=setup(node('FRAME','page',{children:[card]})),r=await h.run();
    assert.equal(r.images.length,2,mode);
    assert.ok(r.images.every(im=>/photo/.test(im.name)));
    assert.ok(r.ship.nodes.some(n=>n.name==='background'));assert.ok(r.ship.nodes.some(n=>n.name==='button'));
    assert.ok(r.ship.containers.some(c=>c.name==='pictures'));
    h.figma.currentPage.selection=[card];
    const selected=await h.run();assert.equal(selected.images.length,2);
  }
  const boolean=solid('boolean result',{type:'BOOLEAN_OPERATION',children:[solid('operand')]});
  const native=await setup(group('page',[group('card',[solid('background'),boolean,solid('button')])])).run();
  assert.equal(native.images.length,0);assert.deepEqual(native.ship.nodes.map(n=>n.name),['background','boolean result','button']);
  const fallback=await setup(group('page',[group('card',[solid('background'),solid('boolean fallback',{type:'BOOLEAN_OPERATION',fillGeometry:[],children:[solid('operand')]}),solid('button')])])).run();
  assert.deepEqual(fallback.images.map(im=>im.name),['boolean_fallback']);assert.equal(fallback.ship.nodes.length,2);

  const mask=solid('simple mask',{isMask:true}),masked=group('masked',[mask,solid('masked shape'),node('TEXT','masked text')]);
  const editable=await setup(group('page',[solid('outside'),masked,solid('button')])).run();
  assert.equal(editable.images.length,0);assert.equal(editable.ship.texts.length,1);
  const source=editable.ship.nodes.find(n=>n.name==='simple mask');
  assert.equal(source.maskSource,source.id);assert.equal(editable.ship.texts[0].maskId,source.id);
  assert.equal(editable.ship.nodes.find(n=>n.name==='masked shape').maskId,source.id);
  assert.equal(editable.ship.nodes.find(n=>n.name==='outside').maskId,null);
  const grouped=await setup(group('page',[group('mask scope',[solid('mask',{isMask:true,opacity:.5}),
    group('editable content',[solid('overlap A'),solid('overlap B')],{opacity:.6})])])).run();
  const groupMask=grouped.ship.nodes.find(n=>n.name==='mask');
  assert.equal(grouped.ship.containers.find(c=>c.name==='editable content').maskId,groupMask.id);
  assert.ok(grouped.ship.nodes.filter(n=>/^overlap/.test(n.name)).every(n=>n.maskId===null));
  const frame=solid('masked frame',{type:'FRAME',opacity:.6,blendMode:'MULTIPLY',children:[solid('frame content')]});
  const framed=await setup(group('page',[solid('frame mask',{isMask:true}),frame])).run();
  const frameContainer=framed.ship.containers.find(c=>c.name==='masked frame（正片叠底）');
  const framePaint=framed.ship.nodes.find(n=>n.name==='masked frame');
  assert.ok(frameContainer.maskId);assert.equal(framePaint.maskId,null);assert.equal(framePaint.opacity,1);assert.equal(framePaint.blend,'NORMAL');
  const paintedFrame=image('frame photo');paintedFrame.type='FRAME';paintedFrame.children=[];paintedFrame.opacity=.6;
  const withPhoto=await setup(group('page',[solid('photo mask',{isMask:true}),paintedFrame])).run();
  const photoContainer=withPhoto.ship.containers.find(c=>c.name==='frame photo');
  assert.ok(photoContainer.maskId);assert.equal(withPhoto.images[0].maskId,null);assert.equal(withPhoto.images[0].opacity,1);
  assert.ok(withPhoto.images[0].path.includes(photoContainer.id));

  // Two unsupported mask scopes share a parent with its own fill, effect and opacity.
  // Each PNG must exclude every sibling and the parent's styling, without changing layout.
  const gradient=()=>solid('gradient mask',{isMask:true,fills:[{type:'GRADIENT_LINEAR',gradientStops:[{position:0,color:{r:1,g:1,b:1,a:0}},{position:1,color:{r:1,g:1,b:1,a:1}}]}]});
  const m1=gradient(),m2=gradient(),scopes=[m1,node('TEXT','inside A'),m2,node('TEXT','inside B')];
  const clip=node('FRAME','clip boundary',{clipsContent:true,children:[solid('clip artwork')]}),outside=solid('outside mask');
  const container=node('FRAME','parent',{opacity:.6,effects:[{type:'LAYER_BLUR',visible:true,radius:3}],
    fills:[{type:'SOLID',color:{r:1,g:0,b:0}}],children:[solid('before masks'),...scopes,clip,outside]});
  const h=setup(group('page',[container]));const snapshots=[];
  container.exportAsync=async function(options) {
    snapshots.push({names:this.children.filter(n=>n.opacity>0).map(n=>n.name),masks:this.children.filter(n=>n.isMask).map(n=>n.name),
      opacity:this.opacity,fills:this.fills.length,effects:this.effects.length});
    return Buffer.alloc(24);
  };
  const raster=await h.run();
  assert.equal(raster.images.length,2);assert.equal(raster.ship.texts.length,0);
  assert.ok(raster.ship.nodes.some(n=>n.name==='before masks'));assert.ok(raster.ship.nodes.some(n=>n.name==='outside mask'));
  assert.deepEqual(snapshots.map(s=>s.names),[['gradient mask','inside A'],['gradient mask','inside B']]);
  assert.ok(snapshots.every(s=>s.masks.length===1&&s.opacity===1&&s.fills===0&&s.effects===0));
  const parent=raster.ship.containers.find(c=>c.name==='parent');
  assert.ok(raster.images.every(im=>im.path.includes(parent.id)&&im.opacity===1));
  assert.equal(container.opacity,.6);assert.equal(container.effects.length,1);assert.equal(container.fills.length,1);
  assert.ok(scopes.every(n=>n.opacity===1));assert.ok(m1.isMask&&m2.isMask);
  assert.equal(raster.ship.nodes.find(n=>n.name==='outside mask').maskId,null);
  container.exportAsync=async()=>{throw new Error('scoped render failed');};
  await h.context.exportSelectionSVG(true,true,true,false,true,false,{});
  assert.match(h.messages.find(m=>m.type==='error').message,/gradient mask.*scoped render failed/);
  assert.equal(container.opacity,.6);assert.equal(container.effects.length,1);assert.ok(m1.isMask&&m2.isMask);

  const drop={type:'DROP_SHADOW',visible:true,radius:4,offset:{x:0,y:2},color:{r:0,g:0,b:0,a:.5}};
  const shadow=await setup(group('page',[group('card',[solid('background'),solid('shadowed',{effects:[drop]}),solid('button')])])).run();
  assert.equal(shadow.images.length,1);assert.ok(shadow.images[0].shadow);assert.equal(shadow.ship.nodes.length,3);

  const shadowGroup = group('Title shadow', [solid('Silhouette', {isMask:true}), solid('Ink')], {
    effects:[{type:'LAYER_BLUR', radius:75}]
  });
  const psdShadow = await setup(group('Banner', [shadowGroup, solid('Label')])).run(true,true,true,false,{target:'psd'});
  assert.deepEqual(psdShadow.images.map(im => im.sourceId), [shadowGroup.id]);
  assert.deepEqual(psdShadow.ship.nodes.map(n => n.name), ['Label']);
  assert.ok(!psdShadow.ship.containers.some(c => c.name === 'Title shadow'));
  const webShadow = await setup(group('Banner', [shadowGroup, solid('Label')])).run(true,true,true,false,{target:'web'});
  assert.deepEqual(webShadow.images.map(im => im.sourceId), [shadowGroup.id]);
  assert.deepEqual(webShadow.ship.nodes.map(n => n.name), ['Label']);

  const makeGlyph = (name, options) => solid(name, {type:'VECTOR', ...options});
  const lettering = makeGlyph('Lettering');
  const glyphMask = makeGlyph('Alpha', {isMask:true, maskType:'ALPHA'});
  const grain = image('Grain');
  grain.blendMode = 'LINEAR_BURN';
  const finish = group('Finish', [group('Masked texture', [glyphMask, grain])]);
  const titleStack = group('Heading', [lettering, finish]);
  const page = group('Banner', [solid('Background'), group('Artwork', [titleStack]), solid('Label')]);
  const webBlends = {target:'web', mergeBlends:true, nativeImageMasks:true, precompLayers:true};
  const closed = await setup(page).run(true,true,true,false,webBlends);
  assert.deepEqual(closed.images.map(im => im.sourceId), [titleStack.id]);
  assert.deepEqual(closed.ship.nodes.map(n => n.name), ['Background', 'Label']);
  // A shifted matte reveals the backdrop through different pixels and cannot be closed over the base.
  glyphMask.absoluteTransform = [[1,0,21],[0,1,30]];
  const open = await setup(page).run(true,true,true,false,webBlends);
  assert.ok(!open.images.some(im => im.sourceId === titleStack.id));
  assert.ok(open.ship.containers.some(c => c.blend === 'LINEAR_BURN') || open.images.some(im => im.blend === 'LINEAR_BURN'));

  const titleMask = solid('Title alpha', {isMask:true});
  const texture = image('Internal base');
  const soft = solid('Highlight', {blendMode:'SOFT_LIGHT'});
  const marked = group('*Finish', [group('Mask group', [titleMask, texture, soft])]);
  const title = group('Title', [solid('External base'), marked]);
  const markedHost = setup(title);
  marked.exportAsync = async function(options) {
    assert.equal(options.format, 'PNG');
    const [matte, base, highlight] = this.children[0].children;
    assert.ok(matte.isMask);
    assert.equal(base.opacity, 1);
    assert.equal(highlight.opacity, 1);
    assert.equal(highlight.blendMode, 'SOFT_LIGHT', 'The renderer must see the original blend over its base');
    return Buffer.from([0x89,0x50,0,0]);
  };
  for (const target of ['ae','aep','psd','web']) {
    for (const mergeBlends of [false,true]) {
      const result = await markedHost.run(true,true,true,false,{target,mergeBlends,precompLayers:true,skipReferences:true});
      const wrapper = result.ship.containers.find(c => c.sourceId === marked.id);
      assert.ok(wrapper && !wrapper.collapseForBlends);
      assert.deepEqual(result.images.map(im => [im.sourceId,im.path.at(-1)]), [[marked.id,wrapper.id]]);
      assert.deepEqual(result.ship.nodes.map(n => n.name), ['External base']);
    }
  }
  const autoGroup = group('Automatic group', [marked, solid('Outer overlay', {blendMode:'OVERLAY'})]);
  const autoScene = node('FRAME', 'Scene', {children:[solid('Backdrop'),autoGroup]});
  const auto = await setup(autoScene).run(true,true,true,false,{target:'aep',rasterAllGroups:true});
  assert.deepEqual(auto.images.map(im => im.blend), ['NORMAL','OVERLAY'],
    'Only the unmarked group may split its outer blend; the marked child stays together');

  // A starred pass-through group with NO normal backing before its first blend depends on
  // the external backdrop: single blend stays one PNG carrying that blend mode, while
  // multiple backdrop-dependent blends split into blend passes under a collapsed wrapper.
  const lanternMask = gradient();
  const lanternImg = image('Lantern');
  lanternImg.blendMode = 'SOFT_LIGHT';
  const lanternGroup = group('*Lantern', [lanternMask, lanternImg]);
  const lanternScene = node('FRAME', 'Top bg', {children:[solid('Sky'), lanternGroup]});
  for (const target of ['ae','aep','psd','web']) {
    for (const mergeBlends of [false,true]) {
      const res = await setup(lanternScene).run(true,true,true,false,{target,mergeBlends,precompLayers:target!=='psd',skipReferences:true});
      assert.equal(res.images.length, 1, `${target} merge=${mergeBlends}: single masked blend stays one PNG`);
      assert.equal(res.images[0].sourceId, lanternGroup.id);
      assert.equal(lanternGroup.name, '*Lantern', 'Source Figma node name must remain untouched');
      if (target === 'psd') {
        assert.equal(res.images[0].blend, 'SOFT_LIGHT');
        assert.equal(res.images[0].name, 'Lantern（柔光）');
      } else {
        const wrap = res.ship.containers.find(c => c.sourceId === lanternGroup.id);
        assert.ok(wrap, `${target}: wrapper container expected`);
        assert.equal(wrap.blend, 'SOFT_LIGHT', `${target}: wrapper carries SOFT_LIGHT directly`);
        assert.equal(wrap.name, 'Lantern（柔光）', `${target}: wrapper strips * and adds blend suffix`);
        assert.equal(res.images[0].blend, 'NORMAL');
        assert.equal(res.images[0].name, 'Lantern', `${target}: inner normal image strips * without duplicate suffix`);
      }
      assert.deepEqual(res.ship.nodes.map(n => n.name), ['Sky']);
    }
  }

  const decoMask = gradient();
  const decoOverlay = image('Pig overlay'); decoOverlay.blendMode = 'OVERLAY';
  const decoSoft = solid('Pig dots（柔光）', {blendMode:'SOFT_LIGHT'});
  const decoGroup = group('*Pig deco', [decoMask, decoOverlay, decoSoft]);
  const decoScene = node('FRAME', 'Deco scene', {children:[solid('Sky'), decoGroup]});
  const decoRes = await setup(decoScene).run(true,true,true,false,{target:'aep',mergeBlends:true,precompLayers:true,skipReferences:true});
  const decoWrap = decoRes.ship.containers.find(c => c.sourceId === decoGroup.id);
  assert.ok(decoWrap && decoWrap.collapseForBlends, 'Multi-blend starred group must collapse for external blends');
  assert.equal(decoWrap.name, 'Pig deco', 'Wrapper strips * prefix');
  assert.equal(decoGroup.name, '*Pig deco', 'Source Figma node name must remain untouched');
  assert.deepEqual(decoRes.images.map(im => im.blend), ['OVERLAY','SOFT_LIGHT']);
  assert.deepEqual(decoRes.images.map(im => im.name), ['Pig_deco（叠加）','Pig_dots（柔光）']);
  assert.ok(decoRes.images.every(im => im.path.at(-1) === decoWrap.id));
  assert.deepEqual(decoRes.ship.nodes.map(n => n.name), ['Sky']);

  // An unmarked auto-raster group containing a pure backdrop-blend starred child preserves
  // both the starred child's blend and the sibling's blend instead of flattening to NORMAL.
  const nestedAuto = group('Auto outer', [lanternGroup, solid('Outer overlay', {blendMode:'OVERLAY'})]);
  const nestedAutoScene = node('FRAME', 'Nested scene', {children:[solid('Sky'), nestedAuto]});
  const nestedAutoRes = await setup(nestedAutoScene).run(true,true,true,false,{target:'aep',rasterAllGroups:true,skipReferences:true});
  assert.deepEqual(nestedAutoRes.images.map(im => im.blend), ['SOFT_LIGHT','OVERLAY']);

  // Background blur stays on its own PNG. Keep the copied backdrop and unrelated foreground
  // intact while Figma renders the node, without merging them into the exported image layer.
  const blurred=solid('底框',{effects:[{type:'BACKGROUND_BLUR',visible:true,radius:8},drop]});
  const blurScene=group('page',[image('background photo'),group('card',[solid('card background'),blurred,node('TEXT','editable title'),solid('button')])]);
  const blurHost=setup(blurScene),blurRenders=[];
  blurred.exportAsync=async function(options){
    assert.equal(options.format,'PNG');assert.equal(options.constraint.value,1);
    assert.equal(this.effects.length,2,'Figma receives both effects unchanged');
    assert.ok(this.parent.children.some(n=>n.name==='card background'&&n.opacity===1));
    assert.ok(this.parent.children.some(n=>n.name==='editable title'&&n.opacity===1));
    blurRenders.push(this.id);return Buffer.alloc(24);
  };
  const blurResult=await blurHost.run();
  assert.equal(blurResult.images.length,2);assert.equal(blurResult.images.filter(im=>im.sourceId===blurred.id).length,1);
  assert.equal(blurResult.images.filter(im=>im.shadow).length,0,'The PNG already contains its drop shadow');
  assert.equal(blurResult.ship.texts.length,1);assert.equal(blurResult.ship.texts[0].characters,'Editable text');
  assert.deepEqual(blurResult.ship.nodes.map(n=>n.name),['background photo','card background','button']);
  assert.ok(blurResult.ship.containers.some(c=>c.name==='card'));assert.equal(blurRenders.length,1);
  assert.equal(blurred.effects.length,2);assert.ok(blurScene.children.every(n=>n.opacity===1));
  await blurHost.context.exportSelectionSVG(true,true,true,false,false,false,{});
  const disabled=blurHost.messages.find(m=>m.type==='error');assert.match(disabled.message,/底框.*开启“模糊、阴影和特殊效果”/);assert.equal(disabled.nodeId,blurred.id);

  const failed=setup(group('page',[group('*broken PNG',[solid('art')]),solid('button')]));
  failed.figma.currentPage.selection[0].children[0].exportAsync=async()=>{throw new Error('renderer failed');};
  await failed.context.exportSelectionSVG(true,true,true,false,true,false,{});
  assert.match(failed.messages.find(m=>m.type==='error').message,/broken_PNG.*renderer failed/);
  assert.equal(failed.messages.some(m=>m.type==='images-done'),false);assert.equal(failed.context._exporting,false);
  for(const [art,reason] of [
    [solid('missing photo',{fills:[{type:'IMAGE',imageHash:null}]}),/missing photo.*素材缺失/],
    [group('unsupported group',[solid('child')],{effects:[{type:'GLASS',visible:true}]}),/unsupported group.*不支持的玻璃效果/]
  ]){
    const invalid=setup(group('page',[art]));await invalid.context.exportSelectionSVG(true,true,true,false,true,false,{});
    assert.match(invalid.messages.find(m=>m.type==='error').message,reason);assert.equal(invalid.messages.some(m=>m.type==='ship'),false);
  }
  console.log('PASS: independent bitmaps; native/fallback booleans; native/scoped masks; clipping boundaries; parent styling; editable shadows; named PNG failures');
}
check().catch(error=>{console.error(error);process.exitCode=1;});
