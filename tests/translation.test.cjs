const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const core=require('../content/core.js');
let requests=0,writes=0;
const settings={provider:'openai',base:'https://api.openai.com/v1',model:'test-model'};
const realm={AbortController,setTimeout,clearTimeout,fetch:async(url,options)=>{
  requests++;assert.equal(url,'https://api.openai.com/v1/chat/completions');
  assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer fake-test-key');
  const payload=JSON.parse(options.body);assert.equal(payload.model,'test-model');
  assert.equal(JSON.parse(payload.messages[1].content).paragraph,'English paragraph');
  return {ok:true,json:async()=>({choices:[{message:{content:'中文译文'}}]})};
}};
const context={ReteroCore:core,Zotero:{Prefs:{get:()=>JSON.stringify(settings)},getMainWindow:()=>realm,Utilities:{Internal:{md5:s=>crypto.createHash('md5').update(s).digest('hex')}},File:{putContentsAsync:async()=>{writes++;}}},Services:{logins:{findLogins:()=>[{username:'api',password:'fake-test-key'}]}},URL};
vm.createContext(context);vm.runInContext(fs.readFileSync('content/plugin.js','utf8')+'\nthis.View=ReadingView;',context);
const view=new context.View({_iframeWindow:{document:{defaultView:{}}}},'');
const paragraph={id:'p1',text:'English paragraph'};view.paragraphs=[paragraph];view.cachePath='/fake/cache.json';
const zh={textContent:'',classList:{remove(){}}};view.nodes.set('p1',{zh});
(async()=>{
  await view.translate(paragraph);assert.equal(zh.textContent,'中文译文');assert.equal(requests,1);assert.equal(writes,1);
  await view.translate(paragraph);assert.equal(requests,1,'cached translation must not spend another API call');
  settings.model='other-model';view.invalidateConfigCache();realm.fetch=async()=>({ok:false,status:401});
  await assert.rejects(()=>view.translate(paragraph),/HTTP 401/);assert.equal(view.busy,false);
  assert.equal(Object.keys(view.cache).length,1,'failed translations must not be cached');
  realm.fetch=async()=>({ok:true,json:async()=>({
    choices:[{finish_reason:'length',message:{content:'不完整译文'}}]
  })});
  await assert.rejects(()=>view.translate(paragraph),/截断/);
  settings.base='http://localhost:11434/v1';view.invalidateConfigCache();
  const loginStore=context.Services.logins;
  loginStore.findLogins=(_origin,_url,scope)=>scope==='openai'
    ? [{username:'api',password:'fake-test-key'}] : [];
  settings.providers={};
  settings.legacyCredentialOrigins={openai:'openai@https://api.openai.com'};
  realm.fetch=async(url,options)=>{
    assert.equal(url,'http://localhost:11434/v1/chat/completions');
    assert.equal(options.headers.Authorization,undefined);
    return {ok:true,json:async()=>({choices:[{message:{content:'```json\n{"translation":"本地译文"}\n```'}}]})};
  };
  await view.translate(paragraph);
  assert.equal(zh.textContent,'本地译文');
  settings.base='https://custom-translation.example/v1';view.invalidateConfigCache();
  realm.fetch=async()=>{throw new Error('A prior endpoint key must never be sent here');};
  await assert.rejects(()=>view.translate(paragraph),/当前地址的密钥/);
  view.batch=true;await assert.rejects(()=>view.translate(paragraph),/正在翻译/);
  console.log('PASS: API request, successful cache, cache reuse, model isolation, HTTP failure, batch lock');
})().catch(e=>{console.error(e);process.exitCode=1;});
