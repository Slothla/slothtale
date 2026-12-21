'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const {test}=require('node:test');
const vm=require('node:vm');
const {HTML}=require('./app-harness.cjs');

const start=HTML.indexOf('const eventEmotionGuide=');
let source=fs.readFileSync(require.resolve('../../memory-v023.js'),'utf8');
const phrases=require('./fixtures/companion-memory-phrases.json');
for(const [old,current] of [...Object.values(phrases.intro),...Object.values(phrases.log)]){
 assert.equal(source.split(old).length,2);
 source=source.replace(old,current);
}
// Map only the approved speaker labels and position tracking onto the frozen script.
source=source.replace("zh:{quote:", "zh:{day:'共同回忆',user:'用户：',character:name=>'角色 '+name+'：',quote:")
 .replace("en:{quote:", "en:{day:'Past',user:'User: ',character:name=>'Character '+name+': ',quote:")
 .replace('function sourceMemoryItem(item,labels){','function sourceMemoryItem(item,labels,track){')
 .replace(" if(item.sources)return item.sources.map(([kind,value])=>sourceMemoryLines(value,labels[kind])).filter(Boolean).join('\\n');",` if(item.sources){
  let text='',index=0;
  for(const [kind,value] of item.sources){
   const line=sourceMemoryLines(value,labels[kind]),q=kind==='quote'&&item.quotes?.[index++];
   if(!line)continue;
   if(text)text+='\\n';
   if(q?.id)track?.(q,text.length,line.length);
   text+=line;
  }
  return text;
 }`);
assert.equal(HTML.slice(start,start+source.trim().length),source.trim());
const context=vm.createContext({
 safe:text=>typeof text==='string'?text:'',
 companionItemDate:item=>item.date
});
vm.runInContext(source+'\nthis.memory={eventEmotion,emotionForMemory,applyEventEmotion,emotionEstimate,memorySourceLabels,sourceMemoryItem};',context);
const m=context.memory;
const plain=object=>JSON.parse(JSON.stringify(object));

test('scores events independently and preserves legacy scores until backfill',()=>{
 const points={闲聊:'聊了风景。',争吵:'争执后道歉。',约定:'约好一起喝茶。'};
 const score=m.eventEmotion(points,{闲聊:1,争吵:5,约定:2,伪造:5});
 assert.deepEqual(plain(score),{point_emotion:{闲聊:1,争吵:5,约定:2},emotion:5,emotionNote:'争执后道歉。'});
 assert.deepEqual(plain(m.eventEmotion(points,{闲聊:19,争吵:"5"})),{});
 const date='2026-11-03';
 const archive={days:{[date]:{points,emotion:4}},topics:{tea:{name:'约定',points:[{date,text:points.约定}]}}};
 const day={id:'day:'+date,date},open={id:'open:tea',source:'day:'+date,point:'约定'};
 assert.equal(m.emotionForMemory(day,archive),4);
 assert.equal(m.emotionForMemory(open,archive),4);
 m.applyEventEmotion(archive,date,score);
 assert.equal(m.emotionForMemory(day,archive),5);
 assert.equal(m.emotionForMemory(open,archive),2);
 assert.equal(m.emotionForMemory({...open,point:'missing'},archive),5);
 assert.equal(archive.topics.tea.points[0].emotion,2);
 const topic=archive.topics.tea;
 for(let i=1;i<=8;i++)topic.points.push({date:'2026-12-0'+i,text:'另一次聊天',emotion:i===3?4:1});
 topic.points[0].emotion=5;
 assert.equal(m.emotionForMemory({id:'topic:约定'},archive),4);
});

test('each source has the right prefix and estimated costs are never rounded down to zero',()=>{
 const fields=[['summary','下雨\n天冷'],['quote','喝茶吧'],['log','查了天气']];
 const labels=m.memorySourceLabels.zh;
 assert.equal(m.sourceMemoryItem({sources:fields},labels),'整理：下雨\n整理：天冷\n原话：喝茶吧\n当时：查了天气');
 assert.equal(m.sourceMemoryItem({sources:fields},m.memorySourceLabels.en),'Summary: 下雨\nSummary: 天冷\nQuote: 喝茶吧\nThen: 查了天气');
 assert.equal(m.sourceMemoryItem({kind:'资料库',text:'灯塔建于 1900 年'},labels),'灯塔建于 1900 年');
 assert.equal(m.sourceMemoryItem({kind:'月度记忆',text:'两人开始一起散步'},labels),'整理：两人开始一起散步');
 assert.match(m.emotionEstimate({input:10,output:1,rate:[1,1]}),/不到 US\$0\.0001/);
 assert.match(m.emotionEstimate({input:5000,output:1000,rate:[1,2]}),/US\$0\.0070/);
 assert.match(m.emotionEstimate({input:1500,output:320}),/1\.5 千 token、输出约 0\.3 千 token，按所选模型的单价计费/);
 assert.doesNotMatch(HTML,/记住情绪的轻重|补算情绪分数|钉住/);
});
