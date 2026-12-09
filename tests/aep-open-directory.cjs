const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../scripts/aep-server.cjs'),'utf8');
const launches=[];
const spawned=[];
let failure=false;
let regMock=null;
function fakeRequire(name){
  if(name==='node:child_process')return {
    execFile(file,args,options,callback){
      launches.push({file,args,options});
      queueMicrotask(()=>callback(failure?(typeof failure==='string'?new Error(failure):new Error('Explorer unavailable')):null,'',''));
    },
    execFileSync(file,args){
      if(!regMock)throw new Error('no reg mock');
      return regMock(file,args);
    },
    spawn(exe,args,options){
      const listeners={};
      spawned.push({exe,args,options});
      const child={
        once(ev,fn){listeners[ev]=fn;},
        unref(){},
      };
      queueMicrotask(()=>{if(listeners.spawn)listeners.spawn();});
      return child;
    },
  };
  if(name==='node:fs'){
    const realFs=require('node:fs');
    return {...realFs,existsSync:p=>p.endsWith('After Effects 2027\\Support Files\\AfterFX.exe')?true:realFs.existsSync(p)};
  }
  if(name==='./export-aep.cjs')return require('../scripts/export-aep.cjs');
  if(name==='./export-web.cjs')return require('../scripts/export-web.cjs');
  if(name==='./export-psd.cjs')return require('../scripts/export-psd.cjs');
  return require(name);
}
// scripts/aep-server.cjs resolves its reloadable module list from its own folder.
fakeRequire.resolve = name => path.resolve(__dirname,'../scripts',name);
const context=vm.createContext({module:{exports:{}},__dirname:path.resolve(__dirname,'../scripts'),process,console,require:fakeRequire});
vm.runInContext(source,context);
(async()=>{
  const directory='D:\\导出 位置\\自定义 工程';
  await context.module.exports.openDirectory(directory);
  const launch=launches[0];
  assert.equal(launch.file,path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'));
  assert.deepEqual(Array.from(launch.args),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-WindowStyle','Hidden',
    '-File',path.resolve(__dirname,'../scripts/open-aep-directory.ps1'),'-Directory',directory]);
  assert.equal(launch.options.windowsHide,true,'Only the helper console is hidden; Explorer is shown by the helper');
  assert.equal(launch.options.timeout,15000);
  failure=true;await assert.rejects(()=>context.module.exports.openDirectory(directory),/Explorer unavailable/);
  failure=false;

  const psd='D:\\导出 位置\\设计 [卡片].psd';
  await context.module.exports.openFile(psd);
  const openLaunch=launches.at(-1);
  assert.equal(openLaunch.file,path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'));
  assert.deepEqual(Array.from(openLaunch.args),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-WindowStyle','Hidden',
    '-Command','Start-Process -FilePath $env:F2A_OPEN_FILE']);
  assert.equal(openLaunch.options.env.F2A_OPEN_FILE,path.resolve(psd));
  failure='No application is associated with the specified file';
  await assert.rejects(()=>context.module.exports.openFile(psd),/未找到可打开该文件的默认程序/);
  failure=false;

  // Higher-version .aep opens directly in a compatible installed After Effects when default handler is older.
  regMock=(file,args)=>{
    if(args[1].includes('UserChoice'))return 'ProgId    REG_SZ    Adobe.AfterEffects.Project.26\r\n';
    return 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Adobe\\After Effects\\27.0\r\n    InstallPath    REG_SZ    D:\\Software\\Adobe\\Adobe After Effects 2027\\Support Files\\\r\n';
  };
  const aep27='D:\\导出 位置\\新工程.aep';
  await context.module.exports.openFile(aep27,{aeVersion:'27.0'});
  assert.equal(spawned.length,1);
  assert.equal(spawned[0].exe,'D:\\Software\\Adobe\\Adobe After Effects 2027\\Support Files\\AfterFX.exe');
  assert.deepEqual(Array.from(spawned[0].args),[path.resolve(aep27)]);
  // Same or older .aep continues using the default OS handler.
  await context.module.exports.openFile(aep27,{aeVersion:'26.0'});
  assert.equal(spawned.length,1);
  assert.equal(launches.at(-1).options.env.F2A_OPEN_FILE,path.resolve(aep27));
  console.log('PASS: folder and file activation helpers handle Unicode/spaced paths, missing associations, compatible AE version launch and errors');
})().catch(error=>{console.error(error);process.exitCode=1;});
