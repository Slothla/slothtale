const {atLeast}=require('../../test-version.cjs');
/* v0.21 feedback contracts, synthetic Lina data only; no model/network calls. */
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const dev=path.resolve(__dirname,'../..'),plain=x=>JSON.parse(JSON.stringify(x));
function make(){
 const chats=new Map(),archives=new Map(),calls=[];let serial=0;
 const empty=()=>({days:{},topics:{},months:{},relationship:null,proposals:[],migration:[],status:null,settings:{emotion:false,workOpening:false,ownLife:'unset'},open:[],pins:[],hits:{},corrections:{raw:[],rules:[],history:[]},voice:{raw:[],rules:[],history:[]}});
 const read=id=>structuredClone(archives.get(id)||empty());
 const ctx=vm.createContext({console,Map,Set,WeakMap,structuredClone,AbortController,Array,Promise,JSON,Number,String,Object,
  Content:{stripHidden:x=>String(x)},safe:x=>typeof x==='string'?x:'',chars:x=>Array.from(String(x)).length,clone:structuredClone,uid:()=>String(++serial),iso:()=>`2026-12-02T12:00:${String(++serial).padStart(2,'0')}Z`,
  companionReferences:new WeakMap(),currentChat:null,holdScroll:false,renderAll(){},showToast(){},appError:text=>new Error(text),idle:()=>true,
  getCompanionArchive:async id=>read(id),db:{getChat:async id=>structuredClone(chats.get(id))},
  changeCompanionArchive:async(id,fn,chat)=>{const a=read(id),result=fn(a);archives.set(id,a);if(chat)chats.set(chat.id,structuredClone(chat));return result;},
  companionAsk:async(kind,instruction,data,signal,maxTokens)=>{calls.push({kind,instruction,data:plain(data),maxTokens});return {rules:['短句为主，不照本宣科']};},
  companionDate:at=>String(at||'').slice(0,10),fmtWhen:x=>x,
 });
 let source=fs.readFileSync(path.join(dev,'companion-feedback-v021.js'),'utf8')+'\n'+fs.readFileSync(path.join(dev,'companion-ui-v021.js'),'utf8');
 if(process.env.MIZUKI_HTML){const html=fs.readFileSync(process.env.MIZUKI_HTML,'utf8'),start=html.indexOf('/* v0.21 · User-authored voice feedback.'),end=html.indexOf('/* End v0.21 feedback UI. */',start);assert.ok(start>0&&end>start);source=html.slice(start,end);if(atLeast(html,'v0.23.0'))source+=fs.readFileSync(path.join(dev,"review-v023.js"),"utf8");}
 vm.runInContext(source+`\nthis.F={companionFeedbackBlocks,companionFeedbackKind,saveCompanionFeedback,undoCompanionFeedback,requestCompanionFeedbackRules,applyCompanionFeedbackRules,validateCompanionFeedbackRules,companionFeedbackChatKindChanged,saveCompanionFeedbackManualRules,deleteCompanionFeedbackEntry,refreshCompanionFeedback,companionFeedbackData,renderCompanionFeedbackMenu};`,ctx);
 const chat={id:'lina-chat',characterId:'lina',companion:{language:'zh',kind:'companion'},messages:[]};ctx.currentChat=chat;
 const add=content=>{const message={id:'m'+(++serial),role:'assistant',content:content||'是啊，先喝口热茶。',createdAt:'2026-12-02T12:00:00Z'};chat.messages.push(message);chats.set(chat.id,structuredClone(chat));return message;};
 return {ctx,F:ctx.F,read,calls,archives,chats,chat,add,empty};
}
test('default archive and RP add no prompt bytes; bounded examples precede corrections and exclude history',async()=>{
 const e=make();await e.F.refreshCompanionFeedback('lina');assert.deepEqual(plain(e.F.companionFeedbackBlocks(e.chat)),[]);
 const archive=e.empty();archive.voice.rules=['爱用短句'];archive.corrections.rules=['不用夸张敬语'];
 archive.voice.raw=Array.from({length:10},(_,i)=>({id:'v'+i,text:'VOICE-'+i,chatId:'lina-chat'}));
 archive.corrections.raw=Array.from({length:9},(_,i)=>({id:'c'+i,quote:'CORR-'+i,reason:'原因'+i,chatId:'lina-chat'}));
 archive.voice.history=[{text:'HISTORY MUST NOT LEAK'}];archive.corrections.history=[{quote:'ANOTHER HISTORY MUST NOT LEAK'}];e.archives.set('lina',archive);await e.F.refreshCompanionFeedback('lina');
 const blocks=e.F.companionFeedbackBlocks(e.chat);assert.equal(blocks.length,2);assert.ok(blocks[0].content.startsWith('【他说话的样子】'));assert.ok(blocks[1].content.startsWith('【语气修正】'));
 assert.equal((blocks[0].content.match(/VOICE-/g)||[]).length,4);assert.ok(!blocks[0].content.includes('VOICE-5'));assert.equal((blocks[1].content.match(/CORR-/g)||[]).length,6);assert.ok(!blocks[1].content.includes('CORR-2'));assert.ok(!JSON.stringify(blocks).includes('HISTORY'));
 assert.deepEqual(plain(e.F.companionFeedbackBlocks({...e.chat,companion:null})),[]);
});
test('seventh correction is retained until explicit distill, then six raw plus source-preserving history remain',async()=>{
 const e=make();for(let i=0;i<7;i++)await e.F.saveCompanionFeedback(e.chat,e.add('原句'+i),'corrections',{reason:'不这么客套'+i});
 assert.equal(e.read('lina').corrections.raw.length,7);assert.equal(e.calls.length,0);
 const before=e.read('lina').corrections.raw[0],proposal=await e.F.requestCompanionFeedbackRules('lina','corrections');
 assert.equal(e.calls.length,1);assert.equal(e.calls[0].kind,'CORRECTIONS');assert.equal(e.calls[0].data.older.length,1);assert.equal(e.calls[0].data.older[0].quote,'原句0');
 assert.equal(e.read('lina').corrections.history.length,0,'model suggestion does not mutate archive before review');
 await e.F.applyCompanionFeedbackRules('lina',proposal);const a=e.read('lina');assert.equal(a.corrections.raw.length,6);assert.equal(a.corrections.history.length,1);assert.equal(a.corrections.history[0].chatId,before.chatId);assert.equal(a.corrections.history[0].messageId,before.messageId);assert.deepEqual(a.corrections.rules,['短句为主，不照本宣科']);
 assert.equal(e.F.companionFeedbackKind(e.chat,e.chat.messages[0]),'corrections','distilled original keeps its marker');
});
test('ninth like distills the oldest source, keeps eight raw and sends only the latest four',async()=>{
 const e=make();for(let i=0;i<9;i++)await e.F.saveCompanionFeedback(e.chat,e.add('样本'+i),'voice');
 const proposal=await e.F.requestCompanionFeedbackRules('lina','voice');assert.equal(e.calls[0].data.older.length,1);assert.equal(e.calls[0].data.older[0].text,'样本0');
 await e.F.applyCompanionFeedbackRules('lina',proposal);const a=e.read('lina');assert.equal(a.voice.raw.length,8);assert.equal(a.voice.history.length,1);assert.deepEqual(a.voice.ruleSources['短句为主，不照本宣科'],['lina-chat']);
 const text=e.F.companionFeedbackBlocks(e.chat)[0].content;assert.equal((text.match(/· 样本/g)||[]).length,4);assert.ok(!text.includes('样本4'));assert.ok(text.includes('样本8'));
 const message=e.add('🙂'.repeat(500));await e.F.saveCompanionFeedback(e.chat,message,'voice');assert.equal(Array.from(e.read('lina').voice.raw.at(-1).text).length,400);
});
test('later thumbs replace earlier thumbs, including distilled history; undo clears active marker',async()=>{
 const e=make(),message=e.add('这一条可被纠正');await e.F.saveCompanionFeedback(e.chat,message,'voice');
 await e.F.saveCompanionFeedback(e.chat,message,'corrections',{quote:'这一条',reason:'不像他'});
 assert.equal(e.read('lina').voice.raw.length,0);assert.equal(e.read('lina').corrections.raw.length,1);assert.equal(e.F.companionFeedbackKind(e.chat,message),'corrections');
 await e.F.saveCompanionFeedback(e.chat,message,'voice');assert.equal(e.read('lina').corrections.raw.length,0);assert.equal(e.F.companionFeedbackKind(e.chat,message),'voice');
 const a=e.read('lina');a.voice.history.push(...a.voice.raw);a.voice.raw=[];e.archives.set('lina',a);
 await e.F.saveCompanionFeedback(e.chat,message,'corrections');assert.ok(e.read('lina').voice.history[0].retracted);assert.equal(e.F.companionFeedbackKind(e.chat,message),'corrections');
 await e.F.undoCompanionFeedback(e.chat,message);assert.equal(e.F.companionFeedbackKind(e.chat,message),'');assert.equal(e.read('lina').corrections.raw.length,0);assert.equal(e.chats.get(e.chat.id).messages[0].companionFeedback,undefined);
});
test('work likes remain visible but never become samples or rule inputs; reclassification pauses derived rules reversibly',async()=>{
 const e=make();for(let i=0;i<9;i++)await e.F.saveCompanionFeedback(e.chat,e.add('陪伴样本'+i),'voice');
 await e.F.applyCompanionFeedbackRules('lina',await e.F.requestCompanionFeedbackRules('lina','voice'));
 await e.F.companionFeedbackChatKindChanged(e.chat.id,'work','lina');assert.deepEqual(plain(e.F.companionFeedbackBlocks(e.chat)),[]);assert.equal(e.F.companionFeedbackKind(e.chat,e.chat.messages.at(-1)),'voice');
 await e.F.companionFeedbackChatKindChanged(e.chat.id,'companion','lina');assert.ok(e.F.companionFeedbackBlocks(e.chat)[0].content.includes('短句为主'));
 e.chat.companion.kind='work';const work=e.add('WORK SECRET BODY');await e.F.saveCompanionFeedback(e.chat,work,'voice');assert.equal(e.F.companionFeedbackKind(e.chat,work),'voice');assert.ok(!JSON.stringify(e.F.companionFeedbackBlocks(e.chat)).includes('WORK SECRET BODY'));
 const oldCalls=e.calls.length,proposal=await e.F.requestCompanionFeedbackRules('lina','voice');assert.ok(proposal.skippedWork>0);assert.equal(e.calls.length,oldCalls,'work-only older sources use no model request');
 await e.F.saveCompanionFeedbackManualRules('lina','voice',['用户明确指定的规则']);assert.ok(e.F.companionFeedbackBlocks(e.chat)[0].content.includes('用户明确指定的规则'));
});
test('a stale review cannot discard concurrent edits; invalid rules cannot be saved',async()=>{
 const e=make();for(let i=0;i<7;i++)await e.F.saveCompanionFeedback(e.chat,e.add('原句'+i),'corrections');
 const proposal=await e.F.requestCompanionFeedbackRules('lina','corrections'),archive=e.read('lina');archive.corrections.raw[0].reason='刚刚修改';e.archives.set('lina',archive);
 await assert.rejects(e.F.applyCompanionFeedbackRules('lina',proposal),/变化/);assert.equal(e.read('lina').corrections.raw.length,7);assert.equal(e.read('lina').corrections.history.length,0);
 assert.throws(()=>e.F.validateCompanionFeedbackRules(['长'.repeat(41)],'voice'),/40/);assert.throws(()=>e.F.validateCompanionFeedbackRules(Array.from({length:9},(_,i)=>'规则'+i),'voice'),/8/);assert.throws(()=>e.F.validateCompanionFeedbackRules(Array.from({length:13},(_,i)=>'规则'+i),'corrections'),/12/);
});
test('deleting a raw record clears its stored message marker without touching other records',async()=>{
 const e=make(),one=e.add('第一条'),two=e.add('第二条');await e.F.saveCompanionFeedback(e.chat,one,'voice');await e.F.saveCompanionFeedback(e.chat,two,'voice');
 await e.F.deleteCompanionFeedbackEntry('lina','voice','raw',e.read('lina').voice.raw[0]);assert.equal(e.read('lina').voice.raw.length,1);assert.equal(e.F.companionFeedbackKind(e.chat,one),'');assert.equal(e.F.companionFeedbackKind(e.chat,two),'voice');assert.equal(e.chats.get(e.chat.id).messages[0].companionFeedback,undefined);
});
test('RP menu has no feedback controls',()=>{
 const e=make();e.chat.companion=null;assert.doesNotThrow(()=>e.F.renderCompanionFeedbackMenu(null,null,null,null,e.add('RP reply')));
});

test('manual rules validate before staging and keep automatic archive storage untouched',async()=>{
 if(!process.env.MIZUKI_HTML)return;
 const e=make(),seen=[];e.ctx.RoleEditorsC6={stageManual:(...args)=>seen.push(args.at(-1))};
 const manual={draft:{},node:{},archive:e.empty()};
 await assert.rejects(e.F.saveCompanionFeedbackManualRules('lina','voice',['x'.repeat(41)],manual));
 assert.equal(seen.length,0);
 await e.F.saveCompanionFeedbackManualRules('lina','voice',['  Lina  ','Lina'],manual);
 assert.deepEqual(plain(seen[0].rules),['Lina']);assert.equal(e.archives.size,0);assert.equal(e.calls.length,0);
});
