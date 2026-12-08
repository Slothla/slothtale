/* Module F pure matching, magic and capacity tests; all records are synthetic Lina data. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.resolve(__dirname,'../../import-images-v022.js'),'utf8');
let sequence=0,reads=[];
const context=vm.createContext({console,Map,Set,WeakMap,Uint8Array,Blob,TextEncoder,
 safe:v=>typeof v==='string'?v:'',uid:()=>`lina-${++sequence}`,
 cloudChatObjectLimit:16*1024*1024,cloudJsonBytes:v=>Buffer.byteLength(JSON.stringify(v)),
 normalizeTimeline:sessions=>({messages:sessions.flatMap(s=>s.messages)}),
 makeSourceTranscript:(id,title,messages,companion)=>({id,title,messages,companion}),
 readAttachmentImage:async()=>({data:'synthetic-normalized-image',width:20,height:30}),
 makeAttachmentThumb:async()=>('data:image/jpeg;base64,'+'A'.repeat(100)),
 safeAttachmentThumb:v=>typeof v==='string'&&v.startsWith('data:image/jpeg;base64,')?v:''});
vm.runInContext(source+`;globalThis.testF={gptAssetIdV022,gptImageMimeV022,gptImageRefsFromPartsV022,rememberGPTImageRefsV022,
 gptImagePlanV022,gptImageEstimateV022,restoreGPTExportImagesV022,gptImageRefsV022,gptImageZipsV022};`,context);
const f=context.testF,plain=v=>JSON.parse(JSON.stringify(v));
const tests=[];
async function test(name,fn){await fn();tests.push(name);console.log('PASS '+name);}
const image=(id)=>({content_type:'image_asset_pointer',asset_pointer:'sediment://'+id});
function session(){return {id:'lina-source',source:'gpt',title:'Lina 合成图片',messages:[{sourceId:'lina-message',role:'user',content:'[图片]'}],report:{assets:{'图片':1}}};}
function zip(names){return {names,size:()=>70,bytes:async name=>{reads.push(name);return Uint8Array.from([137,80,78,71,13,10,26,10]);}};}
(async()=>{
 await test('Known file-ID URI only; no URL fetching or guessed pointer dialect',()=>{
  assert.equal(f.gptAssetIdV022('sediment://file-Lina001'),'file-Lina001');
  assert.equal(f.gptAssetIdV022('file-Lina001'),'file-Lina001');
  for(const value of ['https://example.test/file-Lina001','sediment://file-Lina001/extra','file_unknown','file-Lina-ambiguous',null])assert.equal(f.gptAssetIdV022(value),'');
 });
 await test('Complete filename token matching; missing, ambiguous and prefix collisions remain placeholders',()=>{
  const s=session();f.rememberGPTImageRefsV022(s.messages[0],['file-Lina001','file-Lina002','file-Lina003','file-Lina004','']);
  f.gptImageZipsV022.set(s,zip(['a-file-Lina001.dat','dir/file-Lina002.dat','other/file-Lina002.dat','file-Lina003Extra.dat','unreferenced.dat']));
  const p=plain(f.gptImagePlanV022(s).items);
  assert.equal(p[0].name,'a-file-Lina001.dat');assert.equal(p[1].reason,'ambiguous');
  assert.equal(p[2].reason,'missing');assert.equal(p[3].reason,'missing');assert.equal(p[4].reason,'missing');
  assert.deepEqual(plain(f.gptImageEstimateV022([s])),{requested:5,matched:1,bytes:40373});
 });
 await test('All four image magic signatures; extension and MIME claims alone never accepted',()=>{
  const ascii=s=>Uint8Array.from(Buffer.from(s));
  assert.equal(f.gptImageMimeV022(Uint8Array.from([137,80,78,71,13,10,26,10])),'image/png');
  assert.equal(f.gptImageMimeV022(Uint8Array.from([255,216,255])),'image/jpeg');
  assert.equal(f.gptImageMimeV022(ascii('RIFF0000WEBP')),'image/webp');
  assert.equal(f.gptImageMimeV022(ascii('GIF87a')),'image/gif');
  assert.equal(f.gptImageMimeV022(ascii('GIF89a')),'image/gif');
  for(const value of ['', '<svg>image</svg>', '%PDF-1.7', 'not-an-image.jpg'])assert.equal(f.gptImageMimeV022(ascii(value)),'');
 });
 await test('Metadata duplicate refs merge; pointer registries do not alter default session JSON',()=>{
  const s=session(),before=JSON.stringify(s),refs=f.gptImageRefsFromPartsV022([image('file-Lina001'),image('file-Lina002')],{attachments:[{id:'file-Lina001',name:'Lina.jpg',mime_type:'image/png'}]});
  f.rememberGPTImageRefsV022(s.messages[0],refs);f.rememberGPTImageRefsV022(s.messages[0],['file-Lina002','file-Lina003']);
  assert.deepEqual(plain(f.gptImageRefsV022.get(s.messages[0])),['file-Lina001','file-Lina002','file-Lina003']);
  assert.equal(JSON.stringify(s),before);
 });
 await test('Opt-in copies messages, persists only thumb; unreferenced resource is never read',async()=>{
  reads=[];const s=session(),before=JSON.stringify(s);f.rememberGPTImageRefsV022(s.messages[0],['file-Lina001']);
  f.gptImageZipsV022.set(s,zip(['file-Lina001.dat','file-Unselected001.dat']));
  const [out]=await f.restoreGPTExportImagesV022([s]);
  assert.equal(JSON.stringify(s),before);assert.deepEqual(reads,['file-Lina001.dat']);
  assert.equal(out.report.images.restored,1);const a=out.messages[0].attachments[0];
  assert.equal(a.source,'chatgpt-import');assert.ok(a.thumb);assert.equal(a.data,undefined);
 });
 await test('Capacity truncates selected photos and accounts in report without reading remaining bodies',async()=>{
  reads=[];const s=session();f.rememberGPTImageRefsV022(s.messages[0],['file-Lina001','file-Lina002']);
  f.gptImageZipsV022.set(s,zip(['file-Lina001.dat','file-Lina002.dat']));
  const [out]=await f.restoreGPTExportImagesV022([s],()=>{},16384);
  assert.equal(out.report.images.capacity,2);assert.equal(out.report.images.restored,0);assert.deepEqual(reads,[]);
 });
 await test('Unknown, corrupt, oversized and missing resources preserve original placeholders',async()=>{
  const s=session();f.rememberGPTImageRefsV022(s.messages[0],['file-Lina001','file-Lina002','file-Lina003','file-Lina004']);
  f.gptImageZipsV022.set(s,{names:['file-Lina001.dat','file-Lina002.dat','file-Lina003.dat'],size:name=>name.includes('003')?36*1024*1024:20,
   bytes:async name=>{if(name.includes('002'))throw Error('Synthetic corrupt entry');return Uint8Array.from([0,1,2]);}});
  const [out]=await f.restoreGPTExportImagesV022([s]);
  assert.equal(out.messages[0].content,'[图片]');assert.equal(out.messages[0].attachments,undefined);
  for(const name of ['unknown','failed','oversized','missing'])assert.equal(out.report.images[name],1);
 });
 console.log(JSON.stringify({version:'v0.22.0',suite:'import-images-v022',passed:tests.length,failed:0,tests}));
})().catch(error=>{console.error(error);process.exitCode=1;});
