const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {fixture}=require('./direct-aep.cjs');
const {fixture:maskFixture}=require('./native-image-masks.cjs');
const {exportAep,AE_VERSIONS}=require('../scripts/export-aep.cjs');
const run=promisify(execFile);

async function check(){
  const root=path.resolve(__dirname,'..'),output=path.join(root,'artifacts/aep-versions');
  await fs.mkdir(output,{recursive:true});
  const directory=await fs.mkdtemp(path.join(output,'run-')),cases=[];
  const basic=await fixture();
  const gradtext={...basic, name:'Gradient text', texts:[...(basic.texts||[]), {
    name:'Grad label', characters:'Gradient', family:'Arial', style:'Regular', fontSize:28,
    x:60, y:290, w:180, h:36, color:[1,1,1], align:'LEFT', z:99,
    grad:{type:'linear', p0:[60,290], p1:[240,326], opacity:1,
      stops:[{offset:0, color:[1,0.2,0.2], opacity:1}, {offset:1, color:[0.2,0.4,1], opacity:1}]},
  }]};
  const packets={basic, gradtext, masks:(await maskFixture()).packet};
  for(const [kind,packet] of Object.entries(packets))for(const aeVersion of AE_VERSIONS){
    const result=await exportAep({...packet,aeVersion},path.join(directory,kind+'-'+aeVersion));
    assert.equal(result.aeVersion,aeVersion);assert.equal(result.warnings.length,0);
    if(kind==='gradtext')assert.ok(result.counts.mattes>=1);
    if(kind==='masks')assert.ok(result.counts.mattes>=5);
    cases.push({name:kind+'-'+aeVersion,kind,aeVersion,project:result.project,counts:result.counts});
  }
  const file=path.join(output,'cases.json');await fs.writeFile(file,JSON.stringify(cases,null,2));
  const python=process.env.F2A_PYTHON||path.join(root,'.venv-aep/Scripts/python.exe');
  const checked=await run(python,[path.join(__dirname,'check-aep-versions.py'),file],{windowsHide:true});
  for(const c of cases.filter(c=>c.kind==='masks'))await run(python,[path.join(__dirname,'check-native-image-masks.py'),c.project],{windowsHide:true});
  console.log(checked.stdout.trim());
  console.log(`PASS: all ${AE_VERSIONS.length} target versions (${AE_VERSIONS.join(', ')}) retain editable text, gradient text mattes, gradients, images, clips and alpha/luma mattes`);
  console.log(file);
}
check().catch(error=>{console.error(error);process.exitCode=1;});
