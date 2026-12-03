const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const core=require('../content/core.js');
for(const text of ['hello '.repeat(250),'基因🧬，蛋白质 '.repeat(110)]) {
 const chunks=core.splitTranslationText(text);assert.equal(chunks.join(''),text);
 assert(chunks.every(s=>Buffer.byteLength(s,'utf8')<=450));
}
assert.equal(core.decodeEntities('A &amp; B &#x3B1; &#946;'),'A & B α β');
let requests=0,writes=0;
const realm={AbortController,DOMException,setTimeout,clearTimeout,fetch:async url=>{
 requests++;const u=new URL(url);assert.equal(u.hostname,'api.mymemory.translated.net');assert.equal(u.searchParams.get('langpair'),'en|zh-CN');assert(Buffer.byteLength(u.searchParams.get('q'))<=500);
 return {ok:true,json:async()=>({responseStatus:200,responseData:{translatedText:'免费译文 &amp; 基因'}})};
}};
const context={ReteroCore:core,URL,Zotero:{Prefs:{get:()=>JSON.stringify({provider:'mymemory'})},getMainWindow:()=>realm,Utilities:{Internal:{md5:s=>crypto.createHash('md5').update(s).digest('hex')}},File:{putContentsAsync:async()=>writes++}},Services:{logins:{findLogins:()=>{throw Error('Free provider must never require a key');}}}};
vm.createContext(context);vm.runInContext(fs.readFileSync('content/plugin.js','utf8')+'\nthis.View=ReadingView;',context);
const v=new context.View({_iframeWindow:{document:{defaultView:{}}}},'');
const p={id:'p',text:'This research studies cancer. '.repeat(40)},zh={textContent:'',classList:{remove(){}}};v.paragraphs=[p];v.nodes.set(p.id,{zh});v.cachePath='/fake';
(async()=>{
 await v.translate(p);assert(requests>1);assert(zh.textContent.includes('免费译文 & 基因'));assert.equal(writes,1);
 const old=requests;await v.translate(p);assert.equal(requests,old);
 const q={id:'q',text:'Quota exceeded test'};v.paragraphs.push(q);v.nodes.set(q.id,{zh});realm.fetch=async()=>({ok:true,json:async()=>({responseStatus:403,quotaFinished:true})});
 await assert.rejects(()=>v.translate(q),/额度/);assert(!v.cache[v.translationKey(q)]);assert.equal(v.busy,false);
 console.log('PASS: UTF-8 chunk bounds, Unicode integrity, entity decoding, no-key translation, caching, quota failure');
})().catch(e=>{console.error(e);process.exitCode=1;});
