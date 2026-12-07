const assert = require('node:assert/strict');
const {node,group,harness} = require('./export-options.cjs');
const bounds = (x,y,w,h) => ({absoluteBoundingBox:{x,y,width:w,height:h},absoluteRenderBounds:{x,y,width:w,height:h},absoluteTransform:[[1,0,x],[0,1,y]],width:w,height:h});
const geometry = [{path:'M0 0 L100 0 L100 60 L0 60 Z',windingRule:'NONZERO'}];
const solid = (name,x=20,y=30,w=100,h=60) => node('RECTANGLE',name,{...bounds(x,y,w,h),fillGeometry:geometry,cornerRadius:0,fills:[{type:'SOLID',color:{r:.2,g:.4,b:.7}}]});
const blend = (name,mode='SOFT_LIGHT',x=20,y=30,w=100,h=60) => node('RECTANGLE',name,{...bounds(x,y,w,h),fillGeometry:geometry,blendMode:mode,fills:[{type:'SOLID',color:{r:.8,g:.3,b:.4}}]});
async function check() {
  for (const organize of [true,false]) {
    const bg=solid('background'), light=blend('light'), text=node('TEXT','title');
    const root=group('card',[bg,light,text]), h=harness(root);
    const r=await h.run(true,false,organize,false,{mergeBlends:true});
    assert.equal(r.images.length,1); assert.equal(r.images[0].blend,'NORMAL');
    assert.match(r.images[0].name,/叠加合并/); assert.equal(r.ship.texts.length,1);
    assert.deepEqual(r.ship.blendStats,{merged:1,layers:2,external:0});
    assert.deepEqual(root.children.map(n=>n.opacity),[1,1,1]);assert.equal(light.blendMode,'SOFT_LIGHT');
    const disabled=await h.run(true,false,organize,false,{mergeBlends:false});
    assert.equal(disabled.images.length,0);assert.equal(disabled.ship.nodes.length,2);assert.equal(disabled.ship.blendStats,null);
  }
  const frame=node('FRAME','frame',{children:[blend('overlay'),node('TEXT','title')],...bounds(20,30,100,60),fills:[{type:'SOLID',color:{r:.2,g:.4,b:.7}}]});
  const f=await harness(frame).run(true,false,true,false,{mergeBlends:true});
  assert.equal(f.images.length,1);assert.equal(f.ship.texts.length,1);assert.equal(f.ship.nodes.length,0,'Frame fill baked once');
  assert.ok(f.images[0].path.includes(f.ship.containers.find(c=>c.root).id));
  assert.equal(frame.fills.length,1,'Original frame paint remains untouched');
  const paintFrame=node('FRAME','painted frame',{...bounds(20,30,100,60),children:[node('TEXT','title')],fills:[{type:'SOLID',color:{r:.2,g:.4,b:.7}},{type:'SOLID',blendMode:'OVERLAY',color:{r:.8,g:.5,b:.3}}]});
  const pf=await harness(paintFrame).run(true,true,true,false,{mergeBlends:true});
  assert.equal(pf.images.length,1);assert.equal(pf.ship.texts.length,1);assert.equal(pf.ship.nodes.length,0);assert.equal(pf.ship.blendStats.external,0);
  const nested=group('transparent',[blend('nested')]);
  const n=await harness(group('root',[solid('base'),nested,node('TEXT','top')])).run(true,true,true,false,{mergeBlends:true});
  assert.equal(n.images.length,1);assert.equal(n.ship.texts.length,1);assert.equal(n.ship.blendStats.external,0);
  const independent=node('TEXT','unrelated',{...bounds(250,30,80,20)});
  const spatial=await harness(group('spatial',[solid('base'),independent,blend('overlay')])).run(true,false,true,false,{mergeBlends:true});
  assert.equal(spatial.ship.texts.length,1,'A disjoint label inside the paint interval stays editable');
  const disjoint=solid('independent icon',250,30,50,20);
  const icon=await harness(group('icons',[solid('base'),disjoint,blend('overlay')])).run(true,true,true,false,{mergeBlends:true});
  assert.deepEqual(icon.ship.nodes.map(n=>n.name),['independent icon']);
  assert.equal(icon.ship.blendStats.layers,2,'Unrelated shapes must not join a blend range');
  const aboveEffect=node('TEXT','outside glow',{...bounds(25,30,30,15)});
  const spatialInside=await harness(group('spatial inside',[solid('base'),aboveEffect,blend('small glow','SCREEN',25,60,30,20)])).run(true,false,true,false,{mergeBlends:true});
  assert.equal(spatialInside.ship.texts.length,1,'Text may overlap the base if it cannot intersect the blend above it');
  assert.ok(spatialInside.ship.texts[0].z>spatialInside.images[0].z,'Preserved text must remain visible above baked base pixels');
  const intersecting=await harness(group('intersecting',[solid('base'),node('TEXT','under overlay'),blend('overlay')])).run(true,false,true,false,{mergeBlends:true});
  assert.equal(intersecting.ship.texts.length,0,'Text actually involved in the blend must be baked');
  const external=await harness(group('external',[blend('transparent glow'),node('TEXT','title')])).run(true,false,true,false,{mergeBlends:true});
  assert.equal(external.images.length,0);assert.equal(external.ship.blendStats.external,1);assert.equal(external.ship.nodes[0].blend,'SOFT_LIGHT');
  const isolated=await harness(group('isolated',[blend('isolated glow'),node('TEXT','title')],{blendMode:'NORMAL'})).run(true,false,true,false,{mergeBlends:true});
  assert.equal(isolated.images.length,1);assert.equal(isolated.ship.texts.length,1);assert.equal(isolated.ship.blendStats.external,0);
  for (const organize of [true,false]) {
    const border=node('BOOLEAN_OPERATION','Subtract',{...bounds(20,30,100,60),booleanOperation:'SUBTRACT',
      fills:[{type:'SOLID',color:{r:1,g:1,b:1}}],
      fillGeometry:[{data:'M0 0H100V60H0Z M2 2H98V58H2Z',windingRule:'EVENODD'}],
      children:[solid('outer operand'),solid('cut-out operand',22,32,96,56)]});
    const rectangles=['1162','1164','1165','1163'].map((suffix,i)=>blend('Rectangle '+suffix,'SOFT_LIGHT',30+i*15,40,5,5));
    rectangles.forEach((r,i)=>{r.opacity=.4+i*.2;r.cornerRadius=0;});
    const scene=group('bg:s:img',[border,...rectangles]),h=harness(scene);
    const result=await h.run(true,false,organize,false,{mergeBlends:true});
    assert.equal(result.images.length,0,'A hollow Boolean border is not a backdrop for the four blend rectangles');
    assert.deepEqual(result.ship.nodes.map(n=>n.name),['Subtract',...rectangles.map(n=>n.name+'（柔光）')]);
    assert.deepEqual(result.ship.nodes.map(n=>n.blend),['NORMAL','SOFT_LIGHT','SOFT_LIGHT','SOFT_LIGHT','SOFT_LIGHT']);
    assert.deepEqual(result.ship.nodes.map(n=>n.opacity),[1,...rectangles.map(n=>n.opacity)]);
    assert.equal(result.ship.nodes.some(n=>/operand/.test(n.name)),false,'Boolean operands remain geometry, not artwork');
    assert.equal(result.ship.blendStats.merged,0);assert.equal(result.ship.blendStats.external,4);
    assert.deepEqual(rectangles.map(n=>n.blendMode),['SOFT_LIGHT','SOFT_LIGHT','SOFT_LIGHT','SOFT_LIGHT']);
  }
  const paint=solid('paint blend');paint.fills.push({type:'SOLID',color:{r:.8,g:.2,b:.4},blendMode:'OVERLAY'});
  const p=await harness(group('root',[paint,node('TEXT','title')])).run(true,false,true,false,{mergeBlends:true});
  assert.equal(p.images.length,1);assert.equal(p.ship.texts.length,1);assert.equal(p.ship.blendStats.layers,1);
  const a=solid('older base',0,0,300,200), b=solid('newer base'), s=blend('small'), large=blend('large','COLOR_BURN',0,0,300,200);
  const widened=await harness(group('widen',[a,b,s,large,node('TEXT','top')])).run(true,false,true,false,{mergeBlends:true});
  assert.equal(widened.images.length,1);assert.equal(widened.ship.blendStats.layers,4,'A later wider blend extends the range downwards');
  const local=await harness(group('root',[group('local',[solid('base'),blend('light'),solid('editable front')]),node('TEXT','top')])).run(true,false,true,false,{mergeBlends:true});
  const localGroup=local.ship.containers.find(c=>c.name==='local');
  assert.ok(local.images[0].path.includes(localGroup.id),'An internal range belongs inside its original precomp');
  assert.equal(local.ship.nodes.length,1,'Foreground above the merge remains editable');
  const cross=await harness(group('root',[solid('base'),group('ending',[blend('light'),solid('editable front')]),node('TEXT','top')])).run(true,false,true,false,{mergeBlends:true});
  assert.ok(cross.ship.containers.find(c=>c.name==='ending').z>cross.images[0].z,'Remaining cross-group foreground must stay above merged PNG');
  const roundedMask=solid('mask');roundedMask.isMask=true;roundedMask.cornerRadius=8;
  const closedBackground=group('closed background',[roundedMask,solid('base'),blend('pattern')]);
  const rounded=await harness(group('root',[closedBackground,blend('glow','LINEAR_DODGE',35,45,20,20),node('TEXT','top')])).run(true,false,true,false,{mergeBlends:true});
  assert.equal(rounded.images.length,0);assert.ok(rounded.ship.blendStats.external>0,'A mask boundary must not absorb unrelated siblings');
  const effects=await harness(group('effected',[solid('base'),blend('light'),node('TEXT','title')],{effects:[{type:'LAYER_BLUR',visible:true,radius:2}]})).run(true,true,true,false,{mergeBlends:true});
  assert.equal(effects.images.length,0);assert.equal(effects.ship.texts.length,1,'A group blur stays on the editable precomp');
  assert.equal(effects.ship.nodes.length,2);assert.ok(effects.ship.containers[0].blur);
  const drops=await harness(group('shadowed',[solid('base'),blend('light'),node('TEXT','title')],{effects:[{type:'DROP_SHADOW',visible:true,color:{r:0,g:0,b:0,a:.5},offset:{x:0,y:3},radius:5}]})).run(true,true,true,false,{mergeBlends:true});
  assert.equal(drops.images.length,1);assert.equal(drops.ship.texts.length,1,'Group drop shadow stays separate from all editable content');
  assert.equal(drops.images.filter(im=>im.shadowBase).length,1);assert.equal(drops.ship.containers[0].fx.length,0);
  const legacyScene=group('legacy',[solid('base'),blend('light'),node('TEXT','title')]),legacy=harness(legacyScene);
  let svgChecked=false;
  legacyScene.exportAsync=async function(options){
    if(options.format==='SVG'){svgChecked=true;assert.ok(this.children.every(c=>c.opacity===0),'Merged pixels must not reappear in SVG');return Buffer.from('<svg width="100" height="60"></svg>');}
    return Buffer.alloc(24);
  };
  const l=await legacy.run(false,false,false,false,{mergeBlends:true});
  assert.ok(svgChecked);assert.equal(l.images.length,1);assert.equal(l.ship.texts.length,1);
  const failScene=group('failed',[solid('base'),blend('light')]),failed=harness(failScene);
  failScene.exportAsync=async function(options){if(this.id!==failScene.id)throw Error('blend render failed');return Buffer.alloc(24);};
  await failed.context.exportSelectionSVG(true,false,true,false,false,false,{mergeBlends:true});
  assert.match(failed.messages.find(m=>m.type==='error').message,/blend render failed/);
  assert.deepEqual(failScene.children.map(c=>[c.opacity,c.blendMode]),[[1,'NORMAL'],[1,'SOFT_LIGHT']]);
  assert.equal(Object.keys(failed.context._blendMerged).length,0,'Failed export clears blend decisions');
  console.log('PASS: minimal closed blend ranges, Figma frame paints, nested pass-through groups, editable/disjoint/affected text, external backdrops, isolated and paint blends, growing ranges, group effects and option off');
}
check().catch(e=>{console.error(e);process.exitCode=1;});
