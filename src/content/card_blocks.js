function cardBlockMapping(name){
 const greeting=name.match(/^05_Greeting_\d{4}_([a-z0-9-]+)\.txt$/);
 if(greeting)return {type:'greeting',language:greeting[1]};
 const types={'01_APD.txt':'apd','02_ED.txt':'ed','03_Scenario.txt':'scenario',
  '04_Intro.txt':'intro','06_Notes.txt':'notes','07_State_Tracker.txt':'tracker'};
 return Object.hasOwn(types,name)?{type:types[name]}:null;
}

function parseCardBlocks(messages,throughId){
 const cardNotice=typeof t==='function'?t:(key,vars)=>key.replace(/\{(\w+)\}/g,(_,name)=>vars[name]);
 if(throughId!==undefined)messages=messages.slice(0,messages.findIndex(m=>m.id===throughId)+1);
 const cards=[];
 let block=null;
 function finish(block,problem){
  const {card,unfinished}=block;
  if(problem)card.problems.push(problem);
  for(const name of unfinished)card.problems.push(cardNotice('{name} 没有结束标记',{name}));
  card.files=Array.from(block.files.values());
  const apd=block.files.get('01_APD.txt');
  card.name=apd?.text.split('\n').find(line=>line.trim())?.trim()||'';
  if(!card.name)card.problems.push(cardNotice('缺少 01_APD.txt 或正文为空'));
  if(!card.files.some(f=>f.name.startsWith('05_Greeting_')&&f.text.trim()))card.problems.push(cardNotice('缺少开场白（05_Greeting）'));
  card.complete=!card.problems.length;
 }
 for(const message of messages){
  const {id,role,content}=message;
  if(role!=='assistant'||typeof content!=='string')continue;
  if(!block&&!content.includes('CARD_START'))continue;
  for(const line of content.split(/\r?\n/)){
   const marker=line.trim();
   if(/^```[^`]*$/.test(marker))continue;
   const start=marker.match(/^=== CARD_START (v\d+) ===$/);
   if(start){
    if(block)finish(block,cardNotice('缺少 CARD_END'));
    const card={version:start[1],messageIds:[id],problems:[]};
    cards.push(card);block={card,file:null,unfinished:new Set(),files:new Map()};continue;
   }
   if(!block)continue;
   const {card,file}=block;
   if(card.messageIds.at(-1)!==id)card.messageIds.push(id);
   const end=marker.match(/^=== CARD_END (v\d+) ===$/);
   if(end){
    finish(block,end[1]===card.version?'':cardNotice('起止版本不一致'));
    block=null;continue;
   }
   const close=marker.match(/^=== end (.+) ===$/);
   if(close){
    if(file&&file.name===close[1]){
     const {name}=file,text=file.lines.join('\n');
     if(!block.files.has(name)){
      block.unfinished.delete(name);
      block.files.set(name,{name,text});
     }else if(block.files.get(name).text!==text){
      const problem=cardNotice('{name} 出现两个不同的完整版本',{name});
      if(!card.problems.includes(problem))card.problems.push(problem);
      card.conflict=true;
     }
     block.file=null;
    }
    continue;
   }
   const open=marker.match(/^=== (.+?)(?: (v\d+))? ===$/);
   if(open){
    block.file=null;
    if(!cardBlockMapping(open[1]))continue;
    if(open[2]&&open[2]!==card.version){card.problems.push(cardNotice('{name} 版本不一致',{name:open[1]}));continue;}
    if(!block.files.has(open[1]))block.unfinished.add(open[1]);
    block.file={name:open[1],lines:[]};continue;
   }
   if(file)file.lines.push(line);
  }
 }
 if(block)finish(block,cardNotice('缺少 CARD_END'));
 return cards;
}
