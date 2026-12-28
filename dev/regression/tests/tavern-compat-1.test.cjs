// 合成 Lina only. Exercise the assembled codec, role draft, storage and download paths.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
process.env.MIZUKI_HTML ||= path.resolve(__dirname,'../../../release/index.html');
const {createEnv,HTML_PATH,Element,normalized}=require('./app-harness.cjs');
const bridge=`
globalThis.compat={
 addWorldBook,standaloneWorldBook,roleEditor,RoleDraftC6,RoleCommitC6,
 worldDownload(role){
  const host=document.createElement('div');
  renderWorldBookActions(host,role);
  const button=host.querySelectorAll('button').find(b=>b.textContent==='导出酒馆世界书 JSON');
  return async()=>{
   let result;
   downloadBlob=blob=>{result=blob;};
   await button.onclick();
   return JSON.parse(await result.text());
  };
 },
 async download(role,format){
  let result;
  downloadBlob=blob=>{result=blob;};
  await exportCharacter(role,format);
  return result;
 },
 async readRole(file){
  let role;
  roleImport=async c=>{role=c;};
  await importCharacter(file);
  const book=worldBookSource(role);
  if(book)await addWorldBook(role,book,'合成 Lina',true);
  return role;
 }
};`;
const json=JSON.stringify,file=card=>new File([json(card)],'Lina.json'),png=bytes=>new File([bytes],'Lina.png');
const v2=data=>({spec:'chara_card_v2',spec_version:'2.0',data:{name:'合成 Lina',...data}});
async function main(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tavern-compat-'));
 const htmlPath=path.join(dir,'index.html');
 fs.writeFileSync(htmlPath,fs.readFileSync(HTML_PATH,'utf8').replace('\nstart();',bridge+'\nstart();'));
 const {context,api}=await createEnv({htmlPath});
 fs.unlinkSync(htmlPath);fs.rmdirSync(dir);
 const {compat}=context,{importCardFile:parse}=api.Content;
 const plain=v2({description:'  灯塔\r\n',creator_notes:'  合成测试  ',unknown:{author:1},tags:['航海'],character_version:'01'});
 const expected={cardV2:plain,avatar:'',name:plain.data.name,intro:plain.data.creator_notes};
 assert.equal(json(await parse(file(plain))),json(expected));
 const nullable={description:null,personality:null,scenario:null,first_mes:null,mes_example:null,creator_notes:null,
  creator:null,system_prompt:null,post_history_instructions:null,character_version:1.2,tags:null,alternate_greetings:null,extensions:null};
 for(const card of [v2(nullable),{spec:'chara_card_v3',spec_version:'3.0',data:v2(nullable).data}]){
  const {cardV2,report}=await parse(file(card));
  for(const key of Object.keys(nullable)){
   assert.deepEqual(normalized(cardV2.data[key]),({tags:[],alternate_greetings:[],extensions:{},character_version:'1.2'})[key]??'');
   assert.ok(report.normalized.some(line=>line.startsWith(key+'：')));
  }
 }
 assert.equal((await parse(file(v2({character_version:null})))).cardV2.data.character_version,'');
 const v1=await parse(file({...plain.data,creator_notes:null,creatorcomment:'旧版备注'}));
 assert.equal(v1.intro,'旧版备注');assert.ok(v1.report.mapped.includes('creatorcomment → creator_notes'));
 assert.equal((await parse(file({...plain.data,creatorcomment:'旧版备注'}))).intro,plain.data.creator_notes);
 for(const invalid of [{name:null},{creator:1},{tags:[null]},{extensions:[]}]){
  await assert.rejects(parse(file(v2(invalid))),{name:'ContentError'});
 }
 console.log('PASS V1/V2/V3 normalization, report, invalid types and byte-exact V2 JSON');
 // The canvas double supplies a 1x1 transparent PNG. The real encoder writes tEXt and its CRC.
 const pixel='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
 const create=context.document.createElement;
 context.createImageBitmap=async blob=>{
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()),Buffer.from(pixel,'base64'));
  return {width:1,height:1,close(){}};
 };
 context.document.createElement=tag=>tag==='canvas'?{getContext:()=>({drawImage(){}}),toDataURL:()=>'data:image/png;base64,'+pixel}:create(tag);
 const bytes=Buffer.from(await (await api.Content.exportCardPNG(plain,'')).arrayBuffer());
 const avatar='data:image/png;base64,'+pixel;
 const imported=await parse(png(bytes));
 assert.equal(json(imported),json({...expected,avatar}));
 const roundTrip=await api.Content.exportCardPNG(imported.cardV2,imported.avatar);
 assert.deepEqual(Buffer.from(await roundTrip.arrayBuffer()),bytes);
 assert.equal(json((await parse(roundTrip)).cardV2),json(plain));
 const padded=await parse(png(Buffer.concat([bytes,Buffer.from([0,5,255])])));
 assert.equal(padded.avatar,avatar);assert.ok(padded.report.normalized[0].includes('IEND'));
 const bad=Buffer.from(bytes);bad[bad.length-1]^=1;
 for(const invalid of [bad,bytes.subarray(0,-12),Buffer.concat([bytes.subarray(0,8),bytes.subarray(33)])]){
  await assert.rejects(parse(png(invalid)),{name:'ContentError'});
 }
 const overflow=Buffer.from(bytes);overflow.writeUInt32BE(0xffffffff,33);
 await assert.rejects(parse(png(overflow)),/完整性校验失败/);
 const {crc32,deflateSync}=require('node:zlib');
 function metadata(type,payload){
  const chunk=Buffer.concat([Buffer.alloc(4),Buffer.from(type+'chara\0'),payload,Buffer.alloc(4)]);
  chunk.writeUInt32BE(chunk.length-12);
  chunk.writeUInt32BE(crc32(chunk.subarray(4,-4)),chunk.length-4);
  return png(Buffer.concat([bytes.subarray(0,bytes.indexOf('tEXt')-4),chunk,bytes.subarray(-12)]));
 }
 await assert.rejects(parse(metadata('tEXt',Buffer.from('!!!!'))),/编码无效/);
 console.log('PASS V2 PNG image-only avatar, IEND tail ignored, bad CRC, missing IEND/IHDR, overflow and invalid base64 rejected');
 const big=v2({description:'x'.repeat(8*1024*1024)});
 assert.equal(json((await parse(file(big))).cardV2),json(big));
 const bigPNG=await api.Content.exportCardPNG(big,'');
 let size;
 assert.equal(json((await parse(bigPNG,{onTextSize:n=>size=n})).cardV2),json(big));
 assert.equal(size,file(big).size);
 const compressed=metadata('zTXt',Buffer.concat([Buffer.of(0),deflateSync(Buffer.from(json(big)).toString('base64'))]));
 context.DecompressionStream=DecompressionStream;
 assert.equal(json((await parse(compressed)).cardV2),json(big));
 const charx=new File([],'Lina.charx'),v3=file({...big,spec:'chara_card_v3',spec_version:'3.0'});
 const openZip=async()=>({names:['card.json'],async bytes(name,limit){
  assert.equal(name,'card.json');assert.ok(limit>=v3.size);return new Uint8Array(await v3.arrayBuffer());
 }});
 assert.equal(json((await parse(charx,{openZip})).cardV2),json(big));
 const huge=v2({description:'x'.repeat(16*1024*1024)});
 const hugePNG=await api.Content.exportCardPNG(huge,'');
 assert.ok(hugePNG.size>20*1024*1024);
 assert.equal((await parse(hugePNG)).cardV2.data.description,huge.data.description);
 console.log('PASS 8 MiB JSON, PNG round trip, zTXt, CHARX and >20 MiB PNG chunk');

 const {RoleDraftC6:D,RoleCommitC6:C,roleEditor}=compat;
 const role={id:'synthetic-lina',name:plain.data.name,mode:'rp',cardV2:structuredClone(plain),lore:[]};
 await api.store.putCharacter(role);
 const draft=D.open(role),host=new Element('main');
 roleEditor(host,role,draft);
 assert.equal(D.dirty(draft),false);assert.equal(C.prepare(draft).changes.length,0);
 const edits={system_prompt:'系统\n{{char}}',post_history_instructions:'  结尾  '};
 for(const [key,value] of Object.entries(edits)){
  const field=host.querySelectorAll('textarea').find(node=>node.getAttribute('aria-label')?.endsWith(key));
  assert.ok(field.closest('details'));field.value=value;field.listeners.input.forEach(fn=>fn());
 }
 assert.equal(json(role.cardV2),json(plain));
 await C.save(draft);
 const saved=await api.store.getCharacter(role.id);
 for(const [key,value] of Object.entries(edits))assert.equal(saved.cardV2.data[key],value);
 console.log('PASS untouched editor and saved prompt fields read from role storage');

 const advanced={position:4,depth:3,probability:62,custom:{keep:'原样'}};
 const original={name:'灯塔',entries:[
  {id:41,name:'海图',keys:[' 海 '],content:'旧图',enabled:false,constant:false,insertion_order:6,extensions:advanced},
  {id:42,comment:'未修改',key:'  潮汐, 月亮 ',content:'原文',order:'7',disable:true,secondary_keys:['港口'],extensions:advanced}
 ]};
 saved.cardV2.data.character_book=original;
 await compat.addWorldBook(saved,original,'合成 Lina',true);
 const external={spec:'lorebook_v3',data:{entries:{'9':{uid:9,key:['外部'],comment:'合成',content:'独立',disable:true,order:2,extensions:advanced}}}};
 await compat.addWorldBook(saved,external,'Lina.json');
 assert.equal(saved.lore.length,3);assert.equal(saved.lore[2].content,'独立');
 saved.lore.push({id:'local',title:'普通笔记',keys:[],content:'本地'});
 const read=async(blob,name)=>compat.readRole(new File([blob],name));
 const unchanged=JSON.parse(await (await compat.download(saved)).text());
 assert.equal(json(unchanged.data.character_book),json(original));
 const patch={title:'新图',keys:['航海'],content:'修订',enabled:true,constant:true,priority:35};
 Object.assign(saved.lore[0],patch);
 Object.assign(saved.lore[2],{enabled:true,priority:10});
 const before=json(saved);
 const exported=await compat.download(saved),card=JSON.parse(await exported.text());
 const entries=card.data.character_book.entries;
 assert.equal(entries.length,2);
 assert.deepEqual(entries[0],{id:41,name:'新图',keys:['航海'],content:'修订',enabled:true,constant:true,insertion_order:35,extensions:advanced});
 assert.equal(json(entries[1]),json(original.entries[1]));
 for(const [blob,name] of [[exported,'Lina.json'],[await compat.download(saved,'png'),'Lina.png']]){
  const restored=await read(blob,name);
  assert.deepEqual(normalized(restored.cardV2),card);
  assert.equal(restored.lore.length,4);
  for(const [key,value] of Object.entries(patch))assert.deepEqual(normalized(restored.lore[0][key]),value);
  assert.deepEqual(normalized(restored.lore[0].tavernRaw),entries[0]);
  assert.equal((await compat.addWorldBook(restored,card.data.character_book,'合成 Lina',true)).added,0);
 }
 assert.equal(json(saved),before);
 const downloadWorld=compat.worldDownload(saved);
 await api.store.putCharacter(saved);
 await api.store.updateCharacter(saved.id,c=>{c.lore[0].content='点击导出前刚保存的修订';});
 assert.equal((await downloadWorld()).entries[0].content,'点击导出前刚保存的修订');
 const standalone=compat.standaloneWorldBook(saved.lore);
 assert.equal(Object.keys(standalone.entries).length,3);
 assert.equal(standalone.entries[2].disable,false);assert.equal(standalone.entries[2].order,10);
 assert.deepEqual(normalized(standalone.entries[1].keysecondary),['港口']);
 const again={};await compat.addWorldBook(again,JSON.parse(json(standalone)),'world.json');
 const editable=rows=>rows.map(({title,keys,content,enabled,constant,priority})=>({title,keys,content,enabled,constant,priority}));
 assert.equal(json(editable(again.lore)),json(editable(saved.lore.slice(0,3))));
 saved.lore.shift();
 const removed=await read(await compat.download(saved),'Lina.json');
 assert.equal(removed.lore.length,3);assert.deepEqual(normalized(removed.cardV2.data.character_book.entries),[original.entries[1]]);
 console.log('PASS lorebook_v3, isolated embedded edits/deletion, advanced fields and JSON/PNG/world book round trips');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
