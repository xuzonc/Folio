const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
async function check(rootURI) {
 const loaded=[];let started=0,menus=0;
 const Zotero={initializationPromise:Promise.resolve()};
 const context={URL,TextEncoder,Components:{utils:{}},ChromeUtils:{importESModule:()=>({Zotero})},Services:{scriptloader:{loadSubScript:(path,scope)=>{loaded.push(path);if(path.endsWith('plugin.js'))scope.Retero={startup:async()=>started++,addMenu:()=>menus++};}}}};
 vm.createContext(context);vm.runInContext(fs.readFileSync('bootstrap.js','utf8'),context);
 await context.startup({rootURI});
 assert.deepEqual(loaded,['jar:file:///test.xpi!/content/core.js','jar:file:///test.xpi!/content/plugin.js']);assert.equal(started,1);
 context.onMainWindowLoad({window:{}});assert.equal(menus,1);
}
(async()=>{await check('jar:file:///test.xpi!/');await check({spec:'jar:file:///test.xpi!/'});console.log('PASS: Zotero string rootURI, legacy URI object, script loading, startup, window hook');})().catch(e=>{console.error(e);process.exitCode=1;});
