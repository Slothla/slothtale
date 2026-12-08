const eventEmotionGuide={
 zh:'为每件事分别评分：1 平淡日常；2 有点情绪；3 明显的开心、低落或争执；4 非常重要（和好、坦白、坏消息）；5 关系转折。只看两人之间发生了什么，不按话题敏感度打分。',
 en:'Score each event separately: 1 ordinary routine; 2 some emotion; 3 clear happiness, sadness or disagreement; 4 very important (reconciliation, confession or bad news); 5 a turning point. Score what happened between these two people, never the sensitivity of the topic.'
};
const isEmotionScore=score=>Number.isInteger(score)&&score>=1&&score<=5;
function eventEmotion(points,raw) {
 const entries=Object.keys(points||{}).filter(key=>Object.hasOwn(raw||{},key)&&isEmotionScore(raw[key]))
  .map(key=>[key,raw[key]]);
 if(!entries.length)return Object.keys(points||{}).length?{}:{point_emotion:{}};
 const strongest=entries.reduce((best,pair)=>pair[1]>best[1]?pair:best);
 return {point_emotion:Object.fromEntries(entries),emotion:strongest[1],
  emotionNote:Array.from(safe(points[strongest[0]]).replace(/\s+/gu,' ').trim()||strongest[0]).slice(0,20).join('')};
}
function emotionForMemory(item,archive) {
 if(item.id?.startsWith('topic:')){
  const topic=Object.values(archive.topics||{}).find(row=>row.name===item.id.slice(6));
  const recent=(topic?.points||[]).slice().sort((a,b)=>a.date.localeCompare(b.date)).slice(-8);
  const known=recent.map(row=>row.emotion).filter(isEmotionScore);
  if(known.length)return Math.max(...known);
 }
 const record=archive?.days?.[item.source?.slice(4)||companionItemDate(item,archive)];
 if(item.point&&Object.hasOwn(record?.point_emotion||{},item.point)&&isEmotionScore(record.point_emotion[item.point]))
  return record.point_emotion[item.point];
 const score=item.emotion??record?.emotion;
 return isEmotionScore(score)?score:3;
}
function eventScoresMissing(day){
 return !day.point_emotion||Object.keys(day.points||{}).some(tag=>!isEmotionScore(day.point_emotion[tag]));
}
function applyEventEmotion(archive,date,scores){
 const day=archive.days[date];
 if(!day||!eventScoresMissing(day))return;
 Object.assign(day,scores);
 for(const topic of Object.values(archive.topics)){
  if(!Object.hasOwn(scores.point_emotion||{},topic.name))continue;
  for(const point of topic.points||[])if(point.date===date)point.emotion=scores.point_emotion[topic.name];
 }
}
function emotionEstimate(estimate){
 const {input,output,rate}=estimate;
 if(!rate)return '输入约 '+(input/1000).toFixed(1)+' 千 token、输出约 '+(output/1000).toFixed(1)+' 千 token，按所选模型的单价计费';
 const cost=(input*rate[0]+output*rate[1])/1000000;
 return cost<.0001?'参考费用不到 US$0.0001':'参考费用约 US$'+cost.toFixed(4);
}
const memorySourceLabels={
 zh:{quote:'原话：',summary:'整理：',log:'记录：',intro:'以下是档案摘录。「原话」是当时说过的话；「整理」是事后的概括，细节可能不准；「记录」是你实际查过或发过的东西。拿不准的细节，不要说得像亲口说过一样。'},
 en:{quote:'Quote: ',summary:'Summary: ',log:'Record: ',intro:'These are archive excerpts. “Quote” is what was said at the time. “Summary” was written afterward and details may be inaccurate. “Record” is what you actually searched for or sent. Do not present uncertain details as if you personally said them.'}
};
function sourceMemoryLines(text,label) {
 return safe(text).split('\n').map(line=>line.trim()?label+line:line).join('\n');
}
function sourceMemoryItem(item,labels){
 if(!labels)return item.text;
 if(item.sources)return item.sources.map(([kind,value])=>sourceMemoryLines(value,labels[kind])).filter(Boolean).join('\n');
 if(['专题','月度记忆','没做完的事'].includes(item.kind))return sourceMemoryLines(item.text,labels.summary);
 return item.text;
}
