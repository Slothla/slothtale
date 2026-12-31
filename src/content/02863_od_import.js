/* Mizuki v0.8 — dependency-free OD card files and lossless ZIP transport. */
const ODImport = (() => {
  'use strict';
  const cardNotice=typeof t==='function'?t:(key,vars)=>key.replace(/\{(\w+)\}/g,(_,name)=>vars[name]);
  const VERSION = 1, EXTENSION = 'mizuki_od_v08';
  const MAX_FILE = 20 * 1024 * 1024, MAX_TOTAL = 50 * 1024 * 1024, MAX_ENTRIES = 256;
  const TYPES = Object.freeze(['apd','ed','scenario','intro','greeting','notes','tracker','ignore']);
  const LIMITS = Object.freeze({apd:50000,ed:100000,scenario:50000,intro:2000,greeting:10000});
  const TYPE_BY_NUMBER = Object.freeze({'01':'apd','02':'ed','03':'scenario','04':'intro','05':'greeting','06':'notes','07':'tracker'});
  const enc = new TextEncoder();
  const own = (obj,key) => Object.prototype.hasOwnProperty.call(obj,key);
  const str = value => typeof value === 'string' ? value : '';
  const copy = value => structuredClone(value);
  const error = message => Object.assign(new Error(message),{name:'ODImportError'});
  function bytes(value) {
    if(value instanceof Uint8Array)return value;
    if(value instanceof ArrayBuffer)return new Uint8Array(value);
    if(ArrayBuffer.isView(value))return new Uint8Array(value.buffer,value.byteOffset,value.byteLength);
    throw error(cardNotice('无法读取文件字节。'));
  }
  function base64(value) {
    const b=bytes(value);let result='';
    for(let i=0;i<b.length;i+=32768)result+=String.fromCharCode(...b.subarray(i,i+32768));
    return btoa(result);
  }
  function unbase64(value) {
    if(typeof value!=='string'||value.length>Math.ceil(MAX_FILE/3)*4+4)throw error(cardNotice('保存的原始文件过大或格式无效。'));
    let raw;try{raw=atob(value)}catch{throw error(cardNotice('保存的原始文件不是有效的 Base64。'))}
    const b=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)b[i]=raw.charCodeAt(i);return b;
  }
  function pathName(value) {
    const name=str(value).replace(/\\/g,'/');
    if(!name||name.length>1024||/[\u0000-\u001f\u007f]/.test(name)||name.startsWith('/')||/^[A-Za-z]:/.test(name)||name.split('/').some(p=>p==='..'))throw error(cardNotice('ZIP 含不安全或无法保存的文件路径。'));
    const cleaned=name.split('/').filter(p=>p&&p!=='.').join('/');
    if(!cleaned)throw error(cardNotice('文件名为空。'));return cleaned;
  }
  function languageOf(name,headerType='') {
    const stem=name.split('/').pop().replace(/\.[^.]+$/,'');
    const exported=stem.match(/^05_Greeting_\d{4}_([a-z0-9-]+)$/i);
    if(exported)return exported[1].toLowerCase();
    const match=stem.match(/(?:^|[_\s.-])(zh(?:[-_](?:cn|tw|hans|hant))?|cn|chinese|en|english|ja|jp|japanese|ko|kr|korean|de|fr|es|ru|it|pt)(?:\s*\(\d+\))?$/i);
    const raw=(match?.[1]||(/\b(?:CN|Chinese|ZH)\b|中文/i.test(headerType)?'zh':'')).toLowerCase().replace(/_/g,'-');
    if(/^(?:zh(?:-.*)?|cn|chinese)$/.test(raw))return 'zh';
    return ({english:'en',jp:'ja',japanese:'ja',kr:'ko',korean:'ko'})[raw]||raw||'default';
  }
  function classify(name,text) {
    name=str(name);text=str(text);
    const first=text.replace(/^\uFEFF/,'').split(/\r?\n/,1)[0];
    const h=first.match(/^\s*\[\s*(0[1-7])\s+([^|\]]+)\|\s*([^|\]]*?)\s*(?:\|[^\]]*)?\]\s*$/);
    const out={type:'unknown',language:'',detectedBy:'none',detectedName:'',warnings:[]};
    if(h){
      const t=h[2].trim().toLowerCase().replace(/[ _-]+/g,' '),expected=TYPE_BY_NUMBER[h[1]];
      const matches={apd:/^apd\b/,ed:/^ed\b/,scenario:/^scenario\b/,intro:/^intro\b/,greeting:/^greeting\b/,notes:/^notes?\b/,tracker:/^(?:state(?: tracker)?|tracker)\b|^(?:追踪器|状态)(?:\s|$)/};
      if(matches[expected].test(t)){
        out.type=expected;out.detectedBy='header';out.detectedName=h[3].trim();
        if(expected==='greeting')out.language=languageOf(name,h[2]);
        return out;
      }
      out.warnings.push('标题编号和类型不一致，请手动指定类型。');return out;
    }
    const leaf=name.split(/[\\/]/).pop(),stem=leaf.replace(/\.[^.]+$/,'');
    const tokens=stem.split(/[_\s.\-()\[\]]+/).filter(Boolean).map(t=>t.toLowerCase());
    const KEYWORDS={apd:['apd'],ed:['ed'],scenario:['scenario'],intro:['intro'],greeting:['greeting','greetings'],notes:['notes','note'],tracker:['tracker','trackers']};
    const found=Object.keys(KEYWORDS).filter(k=>tokens.some(t=>KEYWORDS[k].includes(t)));
    if(found.length===1){
      out.type=found[0];out.detectedBy='filename';if(out.type==='greeting')out.language=languageOf(name);
      if(out.type==='apd'){const cut=stem.search(/(?:^|[_\s.-])(?:0[1-7][_\s.-]+)?APD(?=$|[_\s.-])/i);const guess=cut>0?stem.slice(0,cut).replace(/[_.-]+/g,' ').trim():'';if(guess)out.detectedName=guess;}
    }else if(found.length>1)out.warnings.push('文件名里同时出现了几种类型，请手动指定。');
    else if(/^07(?=[_\s.-])/.test(leaf)){out.type='tracker';out.detectedBy='filename'}
    return out;
  }
  function decodeText(b,name) {
    const textLike=/\.(?:txt|json|md|text)$/i.test(name);
    try {
      if(b.length>=2&&b[0]===0xff&&b[1]===0xfe)return {text:new TextDecoder('utf-16le',{fatal:true,ignoreBOM:true}).decode(b),encoding:'utf-16le'};
      if(b.length>=2&&b[0]===0xfe&&b[1]===0xff)return {text:new TextDecoder('utf-16be',{fatal:true,ignoreBOM:true}).decode(b),encoding:'utf-16be'};
      const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(b);
      if(text.includes('\u0000'))return {text:'',encoding:'binary',warnings:['这是二进制文件，只保留原文件；请选择忽略。']};
      return {text,encoding:'utf-8'};
    } catch {
      return {text:'',encoding:'binary',warnings:[textLike?'无法按 UTF-8 或带 BOM 的 UTF-16 读取，请转换编码后重新导入；原字节仍会保留。':'这是二进制文件，只保留原文件；请选择忽略。']};
    }
  }
  function entryFromBytes(name,value,index) {
    name=pathName(name);const b=bytes(value);
    if(b.length>MAX_FILE)throw error(cardNotice('{name} 超过 20 MB，请换成较小的文件。',{name}));
    const decoded=decodeText(b,name),detected=classify(name,decoded.text);
    if(decoded.encoding==='binary')detected.type='unknown';
    return {id:'od-'+String(index+1).padStart(4,'0'),name,text:decoded.text,base64:base64(b),byteLength:b.length,encoding:decoded.encoding,...detected,warnings:[...detected.warnings,...(decoded.warnings||[])]};
  }
  const crcTable=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
  function crc32(b){let c=0xffffffff;for(const n of b)c=crcTable[(c^n)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
  async function inflateRaw(b,expected) {
    if(typeof DecompressionStream!=='function')throw error(cardNotice('这个浏览器暂不支持解压 ZIP。请先解压，再选择里面的 TXT 文件。'));
    let stream;try{stream=new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate-raw'))}catch{throw error(cardNotice('这个浏览器暂不支持 ZIP 的压缩方式。请先解压，再选择里面的 TXT 文件。'))}
    const reader=stream.getReader(),parts=[];let n=0;
    try{while(true){const r=await reader.read();if(r.done)break;n+=r.value.length;if(n>expected||n>MAX_FILE){await reader.cancel();throw error(cardNotice('ZIP 解压后的大小不符，已停止读取。'))}parts.push(r.value)}}
    catch(e){try{await reader.cancel()}catch{}if(e.name==='ODImportError')throw e;throw error(cardNotice('ZIP 压缩数据损坏，无法解压。'))}
    if(n!==expected)throw error(cardNotice('ZIP 解压后的大小不符。'));
    const out=new Uint8Array(n);let at=0;for(const part of parts){out.set(part,at);at+=part.length}return out;
  }
  async function readZip(value) {
    const b=bytes(value);if(b.length>MAX_TOTAL)throw error(cardNotice('ZIP 超过 50 MB，请先解压后选择需要的 TXT 文件。'));
    if(b.length<22)throw error(cardNotice('这不是完整的 ZIP 文件。'));
    const d=new DataView(b.buffer,b.byteOffset,b.byteLength),u16=p=>d.getUint16(p,true),u32=p=>d.getUint32(p,true);
    let end=-1;
    for(let p=b.length-22;p>=Math.max(0,b.length-65557);p--){if(u32(p)===0x06054b50&&p+22+u16(p+20)===b.length){end=p;break}}
    if(end<0)throw error(cardNotice('找不到 ZIP 目录，请重新压缩成普通 ZIP。'));
    const count=u16(end+10),cdSize=u32(end+12),cdOffset=u32(end+16);
    if(u16(end+4)||u16(end+6)||u16(end+8)!==count||count===65535||cdOffset===0xffffffff||cdSize===0xffffffff)throw error(cardNotice('暂不支持分卷或 ZIP64。请用普通 ZIP 或直接选择 TXT 文件。'));
    if(count>MAX_ENTRIES)throw error(cardNotice('一个 ZIP 最多读取 {max} 个项目。',{max:MAX_ENTRIES}));
    if(cdOffset+cdSize>end)throw error(cardNotice('ZIP 目录范围无效。'));
    const records=[],used=new Set();let p=cdOffset,total=0;
    for(let i=0;i<count;i++){
      if(p+46>cdOffset+cdSize||u32(p)!==0x02014b50)throw error(cardNotice('ZIP 文件目录损坏。'));
      const flags=u16(p+8),method=u16(p+10),crc=u32(p+16),packed=u32(p+20),unpacked=u32(p+24),nl=u16(p+28),xl=u16(p+30),cl=u16(p+32),disk=u16(p+34),offset=u32(p+42),next=p+46+nl+xl+cl;
      if(next>cdOffset+cdSize||disk||packed===0xffffffff||unpacked===0xffffffff||offset===0xffffffff)throw error(cardNotice('ZIP 项目范围或格式无效。'));
      if(flags&1||flags&0x40)throw error(cardNotice('暂不支持带密码的 ZIP，请先解密。'));
      if(![0,8].includes(method))throw error(cardNotice('ZIP 使用了不支持的压缩方式，请使用“存储”或 Deflate 压缩。'));
      let rawName;try{rawName=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(b.subarray(p+46,p+46+nl))}catch{throw error(cardNotice('ZIP 文件名不是 UTF-8，请重新压缩，或解压后直接选择 TXT 文件。'))}
      const name=pathName(rawName),directory=rawName.endsWith('/');p=next;
      if(directory)continue;
      if(used.has(name))throw error(cardNotice('ZIP 中存在重复文件名：{name}。请先整理后再导入。',{name}));used.add(name);
      if(unpacked>MAX_FILE||packed>MAX_TOTAL||(total+=unpacked)>MAX_TOTAL)throw error(cardNotice('ZIP 解压内容过大（单文件上限 20 MB，总上限 50 MB）。'));
      if(offset+30>cdOffset||u32(offset)!==0x04034b50)throw error(cardNotice('ZIP 文件条目缺少有效头部。'));
      if(u16(offset+6)!==flags||u16(offset+8)!==method)throw error(cardNotice('ZIP 文件头和目录不一致。'));
      const lnl=u16(offset+26),lxl=u16(offset+28),dataStart=offset+30+lnl+lxl;
      if(dataStart+packed>cdOffset||dataStart<offset+30)throw error(cardNotice('ZIP 文件内容超出有效范围。'));
      const localName=b.subarray(offset+30,offset+30+lnl),centralName=b.subarray(next-(46+nl+xl+cl)+46,next-(46+nl+xl+cl)+46+nl);
      if(localName.length!==centralName.length||localName.some((v,k)=>v!==centralName[k]))throw error(cardNotice('ZIP 文件名头部不一致。'));
      records.push({name,crc,packed,unpacked,method,dataStart});
    }
    if(p!==cdOffset+cdSize)throw error(cardNotice('ZIP 目录长度不一致。'));
    const entries=[];
    for(const r of records){const packed=b.subarray(r.dataStart,r.dataStart+r.packed),out=r.method===0?packed.slice():await inflateRaw(packed,r.unpacked);if(out.length!==r.unpacked||crc32(out)!==r.crc)throw error(cardNotice('ZIP 文件校验失败：{name}',{name:r.name}));entries.push(entryFromBytes(r.name,out,entries.length));}
    return entries;
  }
  async function readFiles(files) {
    const input=Array.from(files||[]);if(!input.length)throw error(cardNotice('请选择一组角色 TXT 文件，或一个 ZIP。'));if(input.length>MAX_ENTRIES)throw error(cardNotice('一次最多选择 {max} 个文件。',{max:MAX_ENTRIES}));
    const result=[],used=new Set();let total=0;
    for(const file of input){
      if(!file||typeof file.arrayBuffer!=='function')throw error(cardNotice('无法读取所选文件。'));
      if(file.size>MAX_TOTAL)throw error(cardNotice('单个 ZIP 最大 50 MB。'));
      const b=new Uint8Array(await file.arrayBuffer()),name=str(file.webkitRelativePath)||str(file.name);
      const isZip=/\.zip$/i.test(name)||(b.length>=4&&b[0]===0x50&&b[1]===0x4b&&b[2]===3&&b[3]===4);
      const next=isZip?await readZip(b):[entryFromBytes(name,b,0)];
      for(const e of next){if(used.has(e.name))throw error(cardNotice('选择的文件中存在同名项：{name}。请分别导入。',{name:e.name}));used.add(e.name);if((total+=e.byteLength)>MAX_TOTAL||result.length>=MAX_ENTRIES)throw error(cardNotice('选择的文件过多或总大小超过 50 MB。'));e.id='od-'+String(result.length+1).padStart(4,'0');result.push(e)}
    }
    if(!result.length)throw error(cardNotice('ZIP 中没有可读取的文件。'));return result;
  }
  function mappingFor(entry,mapping) {
    const raw=mapping instanceof Map?mapping.get(entry.id):mapping&&own(mapping,entry.id)?mapping[entry.id]:undefined;
    const item=typeof raw==='string'?{type:raw}:raw&&typeof raw==='object'?raw:{};
    const type=typeof item.type==='string'?item.type:entry.type;
    return {type:TYPES.includes(type)?type:'unknown',language:type==='greeting'?(str(item.language)||entry.language||'default'):''};
  }
  function validSource(e) {
    return e&&typeof e.id==='string'&&typeof e.text==='string'&&typeof e.name==='string'&&(!own(e,'base64')||typeof e.base64==='string');
  }
  function prepare(entries,mapping={},header={}) {
    if(!Array.isArray(entries)||!entries.length)throw error(cardNotice('请先选择角色文件。'));
    const fileOrder=name=>name.split(/[\\/]/).at(-1).match(/^05_Greeting_(\d{4})_/i)?.[1];
    const ordered=entries.filter(entry=>fileOrder(entry.name)).sort((a,b)=>fileOrder(a.name).localeCompare(fileOrder(b.name)));
    const sources=copy(entries.map(entry=>fileOrder(entry.name)?ordered.shift():entry)),fields={apd:'',ed:'',scenario:'',intro:'',notes:''},greetings=[],chosen={},warnings=[],conflicts=[],byType=new Map();let trackerText='';
    for(const e of sources){
      if(!validSource(e))throw error(cardNotice('角色原始文件数据不完整。'));
      const m=mappingFor(e,mapping);Object.defineProperty(chosen,e.id,{value:m,enumerable:true,writable:true,configurable:true});
      warnings.push(...(e.warnings||[]).map(w=>e.name+'：'+w));
      if(m.type==='ignore')continue;
      if(m.type==='unknown'){conflicts.push({kind:'unknown',type:'unknown',files:[e.name],sourceIds:[e.id],message:cardNotice('{name}：请指定类型，或选择忽略。',{name:e.name})});continue}
      if(e.encoding==='binary'){conflicts.push({kind:'encoding',type:m.type,files:[e.name],sourceIds:[e.id],message:cardNotice('{name}：无法作为文字读取，请转换编码或忽略。',{name:e.name})});continue}
      const key=m.type==='greeting'?'greeting:'+e.id:m.type;
      if(!byType.has(key))byType.set(key,[]);byType.get(key).push(e);
      if(LIMITS[m.type]&&Array.from(e.text).length>LIMITS[m.type])warnings.push(cardNotice('{name}：{count} 字符，超过 OD 的 {limit} 字符上限；全部原文仍会保留。',{name:e.name,count:Array.from(e.text).length,limit:LIMITS[m.type]}));
      if(byType.get(key).length>1)continue;
      if(m.type==='greeting')greetings.push({language:m.language,text:e.text,sourceId:e.id,name:e.name});
      else if(m.type==='tracker')trackerText=e.text;
      else fields[m.type]=e.text;
    }
    for(const [type,list] of byType){if(list.length>1)conflicts.push({kind:'duplicate',type,files:list.map(e=>e.name),sourceIds:list.map(e=>e.id),message:cardNotice('{type} 有 {count} 个文件，请只保留一个该类型，其他项可改为其他语言或忽略。',{type,count:list.length})});}
    const apd=byType.get('apd')?.[0],head={};
    for(const key of ['name','personality','age','occupation','relationship','hobby','fetish'])head[key]=str(header[key]);
    if(!own(header,'name'))head.name=str(apd?.detectedName)||sources.find(e=>e.detectedName)?.detectedName||'';
    head.name=head.name.trim();
    if(!head.name)conflicts.push({kind:'name',type:'name',files:[],sourceIds:[],message:cardNotice('请填写角色名字。')});
    if(!fields.apd)warnings.push(cardNotice('没有指定 APD 文件；可以返回补充，或继续导入现有内容。'));
    if(!greetings.length)warnings.push(cardNotice('没有指定开场白；新对话会从空白开始。'));
    const od={version:VERSION,header:head,fields,greetings,sources,mapping:chosen};
    return {od,cardV2:toV2(od),name:head.name,warnings,conflicts,trackerText};
  }
  function definitionText(od) {
    const head=od.header||{},shorts=[];
    for(const key of ['personality','age','occupation','relationship','hobby','fetish'])if(str(head[key]).trim())shorts.push(key[0].toUpperCase()+key.slice(1)+': '+head[key]);
    const personality=[...shorts,str(od.fields?.apd)].filter(Boolean).join('\n\n');
    return ['Personality Details:\n'+personality,od.fields?.ed?'Extended Settings:\n'+od.fields.ed:''].filter(Boolean).join('\n\n');
  }
  function toV2(od,trackerDefinition,baseCard) {
    if(!od||typeof od!=='object')throw error(cardNotice('OD 角色数据无效。'));
    const card=baseCard&&typeof baseCard==='object'?copy(baseCard):{spec:'chara_card_v2',spec_version:'2.0',data:{}};
    if(!card.data||typeof card.data!=='object'||Array.isArray(card.data))card.data={};
    const d=card.data,gs=Array.isArray(od.greetings)?od.greetings:[],first=gs[0],firstIndex=gs.indexOf(first);
    const oldExt=d.extensions&&typeof d.extensions==='object'&&!Array.isArray(d.extensions)?d.extensions:{};
    Object.assign(d,{name:str(od.header?.name),description:definitionText(od),personality:'',scenario:str(od.fields?.scenario),first_mes:str(first?.text),alternate_greetings:gs.filter((g,i)=>i!==firstIndex).map(g=>str(g.text)),creator_notes:str(od.fields?.intro)});
    for(const key of ['mes_example','system_prompt','post_history_instructions','creator'])if(typeof d[key]!=='string')d[key]='';
    if(typeof d.character_version!=='string')d.character_version='OD import v0.8';
    if(!Array.isArray(d.tags))d.tags=['OD'];
    const meta={version:VERSION,od:copy(od)};if(trackerDefinition!==undefined)meta.tracker=copy(trackerDefinition);else if(oldExt[EXTENSION]&&own(oldExt[EXTENSION],'tracker'))meta.tracker=copy(oldExt[EXTENSION].tracker);
    d.extensions={...oldExt,[EXTENSION]:meta};return card;
  }
  // Exported files only: drop a source's Base64 when its text encodes to the same bytes.
  function compactV2(card) {
    const out=copy(card);
    for(const source of out?.data?.extensions?.[EXTENSION]?.od?.sources||[]){
      if(typeof source.base64==='string'&&source.base64===base64(enc.encode(source.text)))delete source.base64;
    }
    return out;
  }
  function fromV2(card) {
    const meta=card?.data?.extensions?.[EXTENSION];if(!meta||meta.version!==VERSION||!meta.od||!Array.isArray(meta.od.sources)||!Array.isArray(meta.od.greetings)||!meta.od.fields||!meta.od.header)return null;
    const o=meta.od;
    if(o.sources.length>MAX_ENTRIES||o.greetings.length>MAX_ENTRIES||typeof o.header.name!=='string')return null;
    if(['apd','ed','scenario','intro','notes'].some(k=>typeof o.fields[k]!=='string'))return null;
    if(o.greetings.some(g=>!g||typeof g.language!=='string'||typeof g.text!=='string'))return null;
    if(!o.sources.every(validSource))return null;
    const restored=copy(meta);
    for(const source of restored.od.sources)source.base64??=base64(enc.encode(source.text));
    return restored;
  }
  function zip(entries) {
    if(!Array.isArray(entries)||entries.length>MAX_ENTRIES)throw error(cardNotice('导出文件数量超过限制。'));
    const files=[],used=new Set();let dataSize=0,centralSize=0,total=0;
    for(const item of entries){const name=pathName(item.name),nameBytes=enc.encode(name);if(used.has(name))throw error(cardNotice('导出文件名重复：{name}',{name}));used.add(name);const data=item.bytes!==undefined?bytes(item.bytes):typeof item.base64==='string'?unbase64(item.base64):enc.encode(str(item.text));if(data.length>MAX_FILE||(total+=data.length)>MAX_TOTAL)throw error(cardNotice('导出原始文件过大。'));if(nameBytes.length>65535)throw error(cardNotice('导出文件名过长。'));files.push({nameBytes,data,crc:crc32(data),offset:dataSize});dataSize+=30+nameBytes.length+data.length;centralSize+=46+nameBytes.length;}
    const out=new Uint8Array(dataSize+centralSize+22),d=new DataView(out.buffer);let p=0;
    const u16=(at,n)=>d.setUint16(at,n,true),u32=(at,n)=>d.setUint32(at,n,true);
    for(const f of files){u32(p,0x04034b50);u16(p+4,20);u16(p+6,0x800);u16(p+8,0);u16(p+10,0);u16(p+12,33);u32(p+14,f.crc);u32(p+18,f.data.length);u32(p+22,f.data.length);u16(p+26,f.nameBytes.length);u16(p+28,0);out.set(f.nameBytes,p+30);out.set(f.data,p+30+f.nameBytes.length);p+=30+f.nameBytes.length+f.data.length;}
    for(const f of files){u32(p,0x02014b50);u16(p+4,20);u16(p+6,20);u16(p+8,0x800);u16(p+10,0);u16(p+12,0);u16(p+14,33);u32(p+16,f.crc);u32(p+20,f.data.length);u32(p+24,f.data.length);u16(p+28,f.nameBytes.length);u16(p+30,0);u16(p+32,0);u16(p+34,0);u16(p+36,0);u32(p+38,0);u32(p+42,f.offset);out.set(f.nameBytes,p+46);p+=46+f.nameBytes.length;}
    u32(p,0x06054b50);u16(p+4,0);u16(p+6,0);u16(p+8,files.length);u16(p+10,files.length);u32(p+12,centralSize);u32(p+16,dataSize);u16(p+20,0);return out;
  }
  function exportOriginal(od) {if(!Array.isArray(od?.sources))throw error(cardNotice('这个角色没有保存 OD 原始文件。'));return zip(od.sources);}
  function exportCurrent(od,trackerDefinition) {
    if(!Array.isArray(od?.sources))throw error(cardNotice('这个角色没有保存 OD 原始文件。'));
    if(trackerDefinition===undefined)return exportOriginal(od);
    const entries=od.sources.filter(e=>mappingFor(e,od.mapping).type!=='tracker').map(e=>copy(e));
    const filename='07_State_Tracker.txt';
    if(entries.some(e=>pathName(e.name)===filename))throw error(cardNotice('已有同名文件 07_State_Tracker.txt，请单独导出当前追踪器。'));
    entries.push({name:filename,text:JSON.stringify(trackerDefinition,null,2)+'\n'});return zip(entries);
  }
  return Object.freeze({VERSION,EXTENSION,TYPES,LIMITS,MAX_FILE,MAX_TOTAL,MAX_ENTRIES,classify,readFiles,readZip,prepare,definitionText,toV2,compactV2,fromV2,zip,exportOriginal,exportCurrent,base64,unbase64,crc32,entryFromBytes});
})();

if(typeof globalThis!=='undefined')globalThis.ODImport=ODImport;

