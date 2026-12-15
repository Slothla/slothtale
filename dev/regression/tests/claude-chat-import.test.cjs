'use strict';
// Lina 合成数据。直接执行成品中的 ZIP 读取、对话解析、时间线和报告代码。
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {crc32,deflateRawSync}=require('node:zlib');
const html=fs.readFileSync(process.env.MIZUKI_HTML||path.join(__dirname,'../../../release/index.html'),'utf8');
const fixture=fs.readFileSync(path.join(__dirname,'fixtures/claude/conversations.json'));
function section(start,end){
 const a=html.indexOf(start),b=html.indexOf(end,a);
 assert.ok(a>=0&&b>a,start);
 return html.slice(a,b);
}
const app=vm.createContext({TextDecoder,DecompressionStream,crypto,uid:()=>crypto.randomUUID(),
 safe:value=>String(value??''),appError:message=>new Error(message)});
vm.runInContext([
 section('const Zip={async open(file)','const DS_BAD_STATUS='),
 section('const EXPORT_MAX =','function showExportReport('),
 section('function parseClaudeConversation(','function modelImportFilters(')
].join('\n'),app);

// One real DEFLATE entry, including CRC and central directory.
function zip(filename,body){
 const name=Buffer.from(filename),packed=deflateRawSync(body);
 const header=Buffer.alloc(30),directory=Buffer.alloc(46),end=Buffer.alloc(22);
 header.writeUInt32LE(0x04034b50);
 header.writeUInt16LE(20,4);
 header.writeUInt16LE(8,8);
 header.writeUInt32LE(crc32(body),14);
 header.writeUInt32LE(packed.length,18);
 header.writeUInt32LE(body.length,22);
 header.writeUInt16LE(name.length,26);
 directory.writeUInt32LE(0x02014b50);
 directory.writeUInt16LE(20,4);
 header.copy(directory,6,4);
 end.writeUInt32LE(0x06054b50);
 end.writeUInt16LE(1,8);
 end.writeUInt16LE(1,10);
 end.writeUInt32LE(directory.length+name.length,12);
 end.writeUInt32LE(header.length+name.length+packed.length,16);
 return new File([header,name,packed,directory,name,end],'lina.zip');
}

(async()=>{
 const direct=await app.scanExportFiles([new File([fixture],'conversations.json')]);
 const zipped=await app.scanExportFiles([zip('export/conversations.json',fixture)]);
 assert.deepEqual(zipped,direct);
 assert.equal(direct.sessions.length,2);
 const [s]=direct.sessions;
 assert.equal(s.source,'claude');
 assert.equal(s.id,'lina-synthetic-chat');
 assert.equal(s.title,'Lina 合成灯塔日志');
 assert.equal(s.rounds,1);
 assert.deepEqual(structuredClone(s.messages),[
  {sourceId:'lina-human',role:'user',createdAt:'2026-10-28T22:59:00.123Z',model:'',
   content:'Lina，今晚的灯塔亮了。\n明晚还来吗？\n[文件：日志.txt]\n[文件：路线.pdf]\n[图片]'},
  {sourceId:'lina-assistant',role:'assistant',createdAt:'2026-10-28T23:01:00.000Z',model:'',
   content:'当然，明晚还在灯塔见。'}
 ]);
 console.log('PASS Claude ZIP and JSON: roles, content precedence, fallback and timestamps');
 const timeline=app.normalizeTimeline([s]);
 const report=app.exportReport([s],timeline);
 assert.equal(report.inferred,0);
 assert.deepEqual({...report.assets},{文件:2,图片:1});
 assert.deepEqual({...report.skipped},{思考过程:1,工具消息:2,未知内容片段:1});
 assert.deepEqual({...report.unknown},{'part:voice_note':1});
 assert.equal(timeline.messages[1].original.platform,'claude');
 assert.equal(timeline.messages[1].original.messageId,'lina-assistant');
 console.log('PASS Claude report: attachment placeholders, thinking, tools and unknown blocks');
 const extra=app.parseClaudeConversation({chat_messages:[
  {sender:'assistant',content:[{type:'thinking',text:'合成思考'}]},
  {sender:'human',files:[{file_name:'Lina.md'},{}]},
  {sender:'human',content:[{type:'text',text:'  '}],text:'合成补充'}
 ]});
 assert.deepEqual(Array.from(extra.messages,m=>m.content),['[文件：Lina.md]','合成补充']);
 assert.deepEqual({...extra.report.skipped},{思考过程:1,空消息:1,无文件名附件:1});
 await assert.rejects(app.scanExportFiles([zip('users.json',Buffer.from('[]'))]),/Claude.*conversations\.json/);
 await assert.rejects(app.scanExportFiles([new File(['[]'],'users.json')]),/Claude 导出的 \.zip 或 conversations\.json/);
 console.log('PASS Claude empty, attachment-only and unsupported inputs');
})().catch(error=>{console.error(error);process.exitCode=1;});
