/* KaTeX 0.16.22 (MIT). Only load after a formula is visible. */
const plainKatexSha='e8d885505949f3a5f4abdd5dd0d53696bd1371ad26ffbf4f310dcd77c8cdae89';
let plainKatex;
async function loadPlainKatex(){
 const embedded=$('plainKatexEngine');
 let data;
 if(embedded)data=JSON.parse(embedded.textContent);
 else{
  const asset=document.head.querySelector('meta[name="katex-engine"]');
  if(!asset)return null;
  const response=await fetch('/plugins/'+asset.content,{mode:'same-origin',redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!response.ok)return null;
  const bytes=await response.arrayBuffer();
  if(await plainDigest(bytes)!==asset.dataset.sha256)return null;
  data=JSON.parse(new TextDecoder().decode(bytes));
 }
 const source=Uint8Array.from(atob(data.source.join('')),c=>c.charCodeAt(0));
 if(await plainDigest(source)!==plainKatexSha)return null;
 const task=';self.onmessage=({data:{id,tex,displayMode}})=>{let html="";try{html=self.katex.renderToString(tex,{output:"mathml",trust:false,throwOnError:true,displayMode,maxSize:20});}catch{} self.postMessage({id,html});};';
 const url=URL.createObjectURL(new Blob([source,task],{type:'text/javascript'}));
 let worker;
 try{worker=new Worker(url);}finally{URL.revokeObjectURL(url);}
 const pending=new Map();
 worker.onmessage=({data})=>{
  pending.get(data.id)?.(data.html);pending.delete(data.id);
 };
 worker.onerror=event=>{
  event.preventDefault();worker.terminate();plainKatex=Promise.resolve(null);
  for(const resolve of pending.values())resolve('');
  pending.clear();
 };
 return (tex,displayMode)=>new Promise(resolve=>{
  const id=uid();pending.set(id,resolve);worker.postMessage({id,tex,displayMode});
 });
}
async function typesetPlainMath(span,tex,display){
 plainKatex??=loadPlainKatex().catch(()=>null);
 const render=await plainKatex;
 if(!render)return;
 const html=await render(tex,display);
 const math=html&&SafeHTML.renderMath(html);
 if(math){span.className='plain-formula';span.replaceChildren(math);}
}
function renderPlainText(body,text){
 if(state.settings.htmlSource){body.replaceChildren(SafeHTML.render(text,{sourceMode:true}));return;}
 // Protect TeX from Markdown's emphasis and line break rules. Leave code spans untouched.
 const formulas=[],prefix='\uE000'+uid()+'-';
 const masked=text.replace(/(?<!\\)(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?![\s$])(?:\\.|[^$\n\\])+?(?<!\s)\$)/gu,raw=>{
  formulas.push(raw);return prefix+(formulas.length-1)+'\uE001';
 });
 body.replaceChildren(SafeHTML.render(masked));
 if(!formulas.length)return;
 const walker=document.createTreeWalker(body,NodeFilter.SHOW_TEXT),nodes=[];
 while(walker.nextNode())if(walker.currentNode.data.includes(prefix))nodes.push(walker.currentNode);
 const pattern=new RegExp(prefix+'([0-9]+)\uE001','g');
 for(const node of nodes){
  let start=0;
  const parts=document.createDocumentFragment();
  for(const match of node.data.matchAll(pattern)){
   const raw=formulas[Number(match[1])];
   parts.append(node.data.slice(start,match.index));
   if(node.parentElement.closest('pre,code'))parts.append(raw);
   else{
    const display=raw.startsWith('$$')||raw.startsWith('\\[');
    const n=display||raw.startsWith('\\(')?2:1;
    const span=wsEl(parts,'span',raw);
    void typesetPlainMath(span,raw.slice(n,-n),display);
   }
   start=match.index+match[0].length;
  }
  parts.append(node.data.slice(start));node.replaceWith(parts);
 }
}
