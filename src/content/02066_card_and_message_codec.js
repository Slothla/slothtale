/* Mizuki SmallPack v0.8 – lossless text splitting, V2 card import, keyword lore.
 * All imported HTML is treated as text. No DOM insertion or external requests.
 */
(function(root){
  'use strict';
  const cardNotice=typeof t==='function'?t:(key,vars)=>key.replace(/\{(\w+)\}/g,(_,name)=>vars[name]);
  const s=v=>typeof v==='string'?v:(v==null?'':String(v));
  const cpLength=v=>Array.from(s(v)).length;
  const KNOWN_TAGS=new Set(('a abbr address area article aside audio b base bdi bdo blockquote body br button canvas caption cite code col colgroup data datalist dd del details dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd label legend li link main map mark menu meta meter nav noscript object ol optgroup option output p picture pre progress q rp rt ruby s samp script search section select slot small source span strong style sub summary sup table tbody td template textarea tfoot th thead time title tr track u ul var video wbr hidden').split(' '));
  const VOID_TAGS=new Set('area base br col embed hr img input link meta source track wbr'.split(' '));
  function decodeAttribute(v){
    return s(v).replace(/&#(?:x([0-9a-f]+)|(\d+));?/gi,(_,hex,dec)=>{const cp=parseInt(hex||dec,hex?16:10);return cp>=0&&cp<=0x10ffff?String.fromCodePoint(cp):'';})
      .replace(/&(colon|tab|newline|quot|apos|amp);/gi,(_,name)=>({colon:':',tab:'\t',newline:'\n',quot:'"',apos:"'",amp:'&'}[name.toLowerCase()]));
  }
  function parseTag(raw,start){
    const match=/^<\s*(\/?)\s*([a-z][a-z0-9:-]*)\b/i.exec(raw.slice(start));
    if(!match)return null;
    let i=start+match[0].length,quote='';
    for(;i<raw.length;i++){
      const ch=raw[i];
      if(quote){if(ch===quote)quote='';continue;}
      if(ch==='"'||ch==="'"){quote=ch;continue;}
      if(ch==='>')break;
    }
    if(i===raw.length)return null;
    const name=match[2].toLowerCase(), closing=!!match[1];
    const attrs=Object.create(null), attrRaw=raw.slice(start+match[0].length,i);
    const re=/([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let am;
    if(!closing)while((am=re.exec(attrRaw))){const key=am[1].toLowerCase();if(!(key in attrs))attrs[key]=decodeAttribute(am[2]??am[3]??am[4]??'');}
    const css=(attrs.style||'').replace(/\/\*[\s\S]*?\*\//g,'');
    const hidden=KNOWN_TAGS.has(name)&&(name==='hidden'||Object.prototype.hasOwnProperty.call(attrs,'hidden')||s(attrs['aria-hidden']).trim().toLowerCase()==='true'||s(attrs.type).trim().toLowerCase()==='hidden'||/(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!\s*important\s*)?(?=;|$)/i.test(css));
    return {start,end:i+1,name,closing,hidden,selfClosing:/\/\s*$/.test(attrRaw)||VOID_TAGS.has(name),known:KNOWN_TAGS.has(name)};
  }
  function splitHidden(value){
    const raw=s(value),out=[],stack=[];
    let scan=0,plainStart=0,hiddenStart=-1;
    const push=(hidden,begin,end)=>{if(end>begin)out.push({hidden,text:raw.slice(begin,end)});};
    while(scan<raw.length){
      const at=raw.indexOf('<',scan);if(at===-1)break;
      if(raw.startsWith('<!--',at)){
        const close=raw.indexOf('-->',at+4),end=close===-1?raw.length:close+3;
        if(hiddenStart<0){push(false,plainStart,at);push(true,at,end);plainStart=end;}
        scan=end;continue;
      }
      const tag=parseTag(raw,at);
      if(!tag){scan=at+1;continue;}
      scan=tag.end;
      if(!tag.known)continue;
      if(tag.closing){
        let index=stack.length-1;while(index>=0&&stack[index].name!==tag.name)index--;
        if(index>=0)stack.splice(index);
        if(hiddenStart>=0&&!stack.some(frame=>frame.hidden)){
          push(true,hiddenStart,tag.end);hiddenStart=-1;plainStart=tag.end;
        }
      }else{
        if(tag.hidden&&hiddenStart<0){push(false,plainStart,at);hiddenStart=at;}
        if(!tag.selfClosing)stack.push({name:tag.name,hidden:tag.hidden});
        else if(tag.hidden&&hiddenStart===at){push(true,at,tag.end);hiddenStart=-1;plainStart=tag.end;}
      }
    }
    if(hiddenStart>=0)push(true,hiddenStart,raw.length);
    else push(false,plainStart,raw.length);
    return out;
  }
  function stripHidden(raw){return splitHidden(raw).filter(part=>!part.hidden).map(part=>part.text).join('');}
  const PNG_SIGNATURE=[137,80,78,71,13,10,26,10];
  class ContentError extends Error{constructor(message){super(message);this.name='ContentError';}}
  function validateCard(card,report){
    if(!card||typeof card!=='object'||Array.isArray(card)||card.spec!=='chara_card_v2'||typeof card.spec_version!=='string'||!/^2\.\d+$/.test(card.spec_version))throw new ContentError(cardNotice('这不是 Character Card V2 角色卡。请从原平台导出 V2 JSON 或 V2 PNG。'));
    if(!card.data||typeof card.data!=='object'||Array.isArray(card.data)||typeof card.data.name!=='string'||!card.data.name.trim())throw new ContentError(cardNotice('角色卡缺少有效的角色名（data.name），请检查原文件。'));
    const data=card.data;
    function normalize(key,value){
      (report.normalized??=[]).push(key+'：'+data[key]+' → '+JSON.stringify(value));
      data[key]=value;
    }
    for(const key of ['description','personality','scenario','first_mes','mes_example','creator_notes','system_prompt','post_history_instructions','creator','character_version']){
      if(report&&data[key]===null)normalize(key,'');
      if(report&&key==='character_version'&&typeof data[key]==='number')normalize(key,String(data[key]));
      if(key in data&&typeof data[key]!=='string')throw new ContentError(cardNotice('角色卡字段 {key} 应是文字，请在原平台重新导出。',{key}));
    }
    for(const key of ['alternate_greetings','tags']){
      if(report&&data[key]===null)normalize(key,[]);
      if(key in data&&(!Array.isArray(data[key])||data[key].some(v=>typeof v!=='string')))throw new ContentError(cardNotice('角色卡字段 {key} 应是文字列表，请在原平台重新导出。',{key}));
    }
    if(report&&data.extensions===null)normalize('extensions',{});
    if('extensions' in card.data&&(!card.data.extensions||typeof card.data.extensions!=='object'||Array.isArray(card.data.extensions)))throw new ContentError(cardNotice('角色卡 extensions 格式不正确，请在原平台重新导出。'));
    return card; // Preserve unknown fields and all supplied strings; do not normalize author text.
  }
  function latin(bytes){let value='';for(let i=0;i<bytes.length;i+=32768)value+=String.fromCharCode(...bytes.subarray(i,i+32768));return value;}
  let crcTable;
  function crc32(bytes,start=0,end=bytes.length,previous=0){
    if(!crcTable){crcTable=new Uint32Array(256);for(let i=0;i<256;i++){let c=i;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;crcTable[i]=c>>>0;}}
    let crc=previous^0xffffffff;for(let i=start;i<end;i++)crc=crcTable[(crc^bytes[i])&255]^(crc>>>8);return (crc^0xffffffff)>>>0;
  }
  // V3/CHARX are converted to the existing V2 runtime shape. Never execute embedded scripts.
  const cardV2KeysV024=new Set(['name','description','personality','scenario','first_mes','mes_example','creator_notes','system_prompt','post_history_instructions','alternate_greetings','tags','creator','character_version','extensions','character_book']);
  function readCardObjectV024(bytes){
    try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/^\uFEFF/,''));}
    catch(_){throw new ContentError(cardNotice('角色卡 JSON 格式或 UTF-8 编码损坏。'));}
  }
  function convertCardV024(raw){
    if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new ContentError(cardNotice('无效的角色卡。'));
    const v3Extras=Object.create(null);
    let source=raw.data,cardV2=raw,format='V2',report={format:'V2',mapped:[],unsupported:[],unimported:[],resources:[]};
    if(raw.spec==='chara_card_v3'&&/^3\.\d+$/.test(raw.spec_version)&&source&&typeof source==='object'&&!Array.isArray(source)){
      format='V3';const data={};
      for(const [key,value] of Object.entries(source)){
        if(cardV2KeysV024.has(key))data[key]=value;
        else if(key!=='assets'&&key!=='group_only_greetings'){
          v3Extras[key]=value;report.unimported.push(key);
        }
      }
      if(Array.isArray(source.group_only_greetings)){
        const extra=source.group_only_greetings.filter(v=>typeof v==='string');
        if(extra.length){data.alternate_greetings=[...(data.alternate_greetings||[]),...extra];report.mapped.push('group_only_greetings：追加 '+extra.length+' 条群聊专用备选开场白（按原文保存）');report.groupGreetingStart=(data.alternate_greetings||[]).length-extra.length;}
      }
      cardV2={spec:'chara_card_v2',spec_version:'2.0',data};
    }else if(!Object.hasOwn(raw,'spec')&&typeof raw.name==='string'&&raw.name.trim()){
      format='V1';source=raw;const data={};
      const mapComment=typeof source.creatorcomment==='string'&&source.creator_notes==null;
      for(const [key,value] of Object.entries(source)){
        if(cardV2KeysV024.has(key))data[key]=value;
        else if(key!=='creatorcomment'||!mapComment)report.unimported.push(key);
      }
      if(mapComment){
        data.creator_notes=source.creatorcomment;
        report.mapped.push('creatorcomment → creator_notes');
      }
      cardV2={spec:'chara_card_v2',spec_version:'2.0',data};
    }
    validateCard(cardV2,report);report.format=format;
    const ext=source?.extensions;
    if(ext&&typeof ext==='object'){
      if(Object.hasOwn(ext,'regex_scripts'))report.unsupported.push('extensions.regex_scripts：正则脚本');
      if(Object.hasOwn(ext,'depth_prompt'))report.unsupported.push('extensions.depth_prompt：深度注入');
      for(const key of Object.keys(ext))if(/(?:tavern.?helper|mvu|script|variable|quick.?reply|macro)/i.test(key)&&key!=='regex_scripts')report.unsupported.push('extensions.'+key+'：酒馆插件 / 前端脚本');
    }
    if(Object.hasOwn(source||{},'depth_prompt'))report.unsupported.push('depth_prompt：深度注入');
    if(format==='V3'&&source.character_book){
      for(const k of Object.keys(source.character_book))if(!['name','description','entries'].includes(k))report.unimported.push('character_book.'+k+'（不执行高级规则）');
    }
    if(report.unsupported.length)report.note='部分扩展字段需要兼容处理，详见下方报告。';
    if(globalThis.MizukiTavernImportV025)globalThis.MizukiTavernImportV025.updateReport(cardV2,report);
    return {cardV2,report,v3Extras,assets:Array.isArray(source?.assets)?source.assets:[]};
  }
  async function inflatePNGTextV024(bytes){
    if(typeof DecompressionStream!=='function')throw new ContentError(cardNotice('当前浏览器不支持压缩 PNG 元数据，请升级浏览器。'));
    const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    const chunks=[];let total=0;
    try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;chunks.push(value);}}
    finally{await reader.cancel().catch(()=>{});}
    const out=new Uint8Array(total);let at=0;for(const c of chunks){out.set(c,at);at+=c.length;}return out;
  }
  function decodeBase64(text){
    let binary;
    try{binary=atob(text);}catch{throw new ContentError(cardNotice('PNG 内的编码无效。'));}
    const bytes=new Uint8Array(binary.length);
    for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
    return bytes;
  }
  async function pngTextV024({type,data,zero}){
    let text;
    if(type==='tEXt')text=latin(data.subarray(zero+1));
    else if(type==='zTXt'){
      if(data.length<zero+2||data[zero+1]!==0)throw new ContentError(cardNotice('PNG zTXt 压缩方法不支持。'));
      text=latin(await inflatePNGTextV024(data.subarray(zero+2)));
    }else{
      const flag=data[zero+1],method=data[zero+2],langEnd=data.indexOf(0,zero+3),translatedEnd=langEnd<0?-1:data.indexOf(0,langEnd+1);
      if(![0,1].includes(flag)||method!==0||translatedEnd<0)throw new ContentError(cardNotice('PNG iTXt 元数据不完整。'));
      const payload=data.subarray(translatedEnd+1);text=new TextDecoder('utf-8',{fatal:true}).decode(flag?await inflatePNGTextV024(payload):payload);
    }
    return text.replace(/[\t\n\r ]/g,'');
  }
  async function pngCardV024(bytes){
    if(bytes.length<8||PNG_SIGNATURE.some((v,i)=>bytes[i]!==v))throw new ContentError(cardNotice('这个文件不是真正的 PNG。'));
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),candidates={chara:[],ccv3:[]};
    const image=[bytes.subarray(0,8)],blocks=new Map(),prefix='chara-ext-asset_:';
    let skipped=0;
    let pos=8,seenIHDR=false,seenIDAT=false,seenIEND=false;
    while(pos<bytes.length){
      if(bytes.length-pos<12)throw new ContentError(cardNotice('PNG 数据块不完整。'));
      const len=view.getUint32(pos),end=pos+12+len,type=latin(bytes.subarray(pos+4,pos+8));
      if(end>bytes.length||!/^[a-zA-Z]{4}$/.test(type)||view.getUint32(pos+8+len)!==crc32(bytes,pos+4,pos+8+len))throw new ContentError(cardNotice('PNG 完整性校验失败。'));
      const data=bytes.subarray(pos+8,pos+8+len);
      const isText=['tEXt','zTXt','iTXt'].includes(type);
      if(!isText)image.push(bytes.subarray(pos,end));
      if(!seenIHDR&&type!=='IHDR')throw new ContentError(cardNotice('PNG 缺少开头的图片信息。'));
      if(type==='IHDR'){
        if(seenIHDR||len!==13)throw new ContentError(cardNotice('PNG 图片信息不正确。'));seenIHDR=true;
        const w=view.getUint32(pos+8),h=view.getUint32(pos+12);if(!w||!h||w>16384||h>16384||w*h>64000000)throw new ContentError(cardNotice('PNG 头像分辨率过大或无效。'));
      }else if(type==='IDAT')seenIDAT=true;
      else if(isText){
        const zero=data.indexOf(0);
        if(zero>79&&latin(data.subarray(0,prefix.length))===prefix){skipped++;pos=end;continue;}
        if(zero<1||zero>79)throw new ContentError(cardNotice('PNG 文字元数据格式损坏。'));
        const key=latin(data.subarray(0,zero)),keyword=key.toLowerCase();
        if(Object.hasOwn(candidates,keyword))candidates[keyword].push({type,data,zero});
        if(key.startsWith(prefix))blocks.set(key.slice(prefix.length),{type,data,zero});
      }else if(type==='IEND'){if(len)throw new ContentError(cardNotice('PNG 结束块损坏。'));seenIEND=true;pos=end;break;}
      pos=end;
    }
    if(!seenIHDR||!seenIDAT||!seenIEND)throw new ContentError(cardNotice('PNG 文件不完整。'));
    const chosen=candidates.ccv3.length?candidates.ccv3:candidates.chara;
    if(!chosen.length)throw new ContentError(cardNotice('图片中没有找到角色定义（chara / ccv3）。普通头像不能直接当角色卡。'));
    let decoded=null;
    for(const block of chosen){
      const text=await pngTextV024(block);
      if(!text||!/^[A-Za-z0-9+/]*={0,2}$/.test(text)||text.length%4===1)throw new ContentError(cardNotice('PNG 内的角色文字编码无效。'));
      if(decoded!==null&&decoded!==text)throw new ContentError(cardNotice('PNG 内有互相冲突的角色卡。'));decoded=text;
    }
    const jsonBytes=decodeBase64(decoded),raw=readCardObjectV024(jsonBytes);
    if(candidates.ccv3.length&&raw.spec!=='chara_card_v3')throw new ContentError(cardNotice('ccv3 块不是有效的 V3 角色卡。'));
    const result=convertCardV024(raw);result.textBytes=jsonBytes.length;
    result.png={image:new Blob(image,{type:'image/png'}),blocks,skipped};
    if(pos<bytes.length){
      (result.report.normalized??=[]).push('已忽略 PNG 的 IEND 后附加的 '+(bytes.length-pos)+' 字节。');
      result.pngLength=pos;
    }
    return result;
  }
  // Use fresh canvas pixels so old chara/ccv3 chunks cannot override the edited card.
  async function exportCardPNG(card,avatar){
    const encoder=new TextEncoder(),json=encoder.encode(JSON.stringify(card));
    let local;
    if(avatar){
      if(/^data:image\/(?:png|jpeg|webp|gif|avif);base64,/i.test(avatar)){
        const bytes=decodeBase64(avatar.slice(avatar.indexOf(',')+1));
        local=await avatarBitmapV024(new Blob([bytes],{type:avatar.slice(5,avatar.indexOf(';'))}));
      }
      if(!local)throw new ContentError(cardNotice('请先设置本地头像。'));
    }else{
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=1;
      local=canvas.toDataURL();
    }
    const png=decodeBase64(local.split(',')[1]);
    const text=encoder.encode('chara\0'+btoa(latin(json)));
    const chunk=new Uint8Array(text.length+12),view=new DataView(chunk.buffer);
    view.setUint32(0,text.length);
    chunk.set(encoder.encode('tEXt'),4);
    chunk.set(text,8);
    view.setUint32(8+text.length,crc32(chunk,4,8+text.length));
    return new Blob([png.subarray(0,-12),chunk,png.subarray(-12)],{type:'image/png'});
  }
  async function avatarBitmapV024(blob){
    const bitmap=await createImageBitmap(blob);
    try{const canvas=document.createElement('canvas'),scale=Math.min(1,512/Math.max(bitmap.width,bitmap.height));canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);return canvas.toDataURL('image/png');}finally{bitmap.close();}
  }
  // The workshop can probe a file before the real import. Only a confirmed role consumes its plan.
  const pendingAssetsV3=new WeakMap();
  const assetLimits={total:100*1024*1024,single:30*1024*1024};
  function checkAssetPath(path){
    if(!path||path.includes('..')||/^(?:\/|[a-z]:)|[\\\0]/i.test(path))throw new ContentError(cardNotice('CHARX 内有不安全的文件路径。'));
  }
  function assetMime(bytes){
    if(PNG_SIGNATURE.every((v,i)=>bytes[i]===v))return 'image/png';
    if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg';
    const header=latin(bytes.subarray(0,12));
    if(/^GIF8[79]a/.test(header))return 'image/gif';
    if(header.startsWith('RIFF')&&header.slice(8)==='WEBP')return 'image/webp';
    if(/^ftypavi[fs]$/.test(header.slice(4)))return 'image/avif';
    return '';
  }
  function base64Size(text){
    return Math.floor((text.length-(text.endsWith('==')?2:text.endsWith('=')?1:0))*3/4);
  }
  function assetGroup(type){
    return type==='emotion'||type==='background'?type:'other';
  }
  function cardTextSize(bytes,assets){
    if(!Array.isArray(assets))return bytes;
    for(const asset of assets){
      const uri=asset?.uri;
      if(typeof uri==='string'&&/^data:[^,]*;base64,/i.test(uri))bytes-=uri.length;
    }
    return bytes;
  }
  async function planAssetsV3({assets,png,report,v3Extras},zip){
    const files=new Set(),used=new Set(),entries=[];
    const counts={emotion:0,background:0,other:0,external:0,missing:0,unsupported:0,unreferenced:0,skippedBlocks:png?.skipped||0,skipped:0,quota:0};
    for(const path of zip?.names||[]){
      checkAssetPath(path);
      if(files.has(path))throw new ContentError(cardNotice('CHARX 内有重复的文件路径。'));
      files.add(path);
    }
    for(const asset of assets){
      const {type,name,ext,uri}=asset||{},item={type,name,ext,uri,status:'missing'};
      const entry={item};
      entries.push(entry);
      if(typeof uri!=='string')continue;
      if(uri==='ccdefault:')item.status='default';
      else if(/^https?:\/\//i.test(uri)){item.status='external';counts.external++;}
      else if(uri.startsWith('embeded://')){
        const path=uri.slice(10);
        if(!files.has(path)||path==='card.json'||path.endsWith('/'))continue;
        used.add(path);
        entry.size=zip.size(path);
        entry.read=()=>zip.bytes(path,Infinity);
      }else if(/^data:[^,]*;base64,/i.test(uri)){
        const encoded=uri.slice(uri.indexOf(',')+1).replace(/\s/g,'');
        entry.size=base64Size(encoded);entry.read=()=>decodeBase64(encoded);
      }else if(uri.startsWith('__asset:')){
        const block=png?.blocks.get(uri.slice(8));
        if(!block)continue;
        try{
          const encoded=await pngTextV024(block);
          entry.size=base64Size(encoded);entry.read=()=>decodeBase64(encoded);
        }catch{ /* unreadable asset, keep its original reference */ }
      }
    }
    if(png){
      const name=assets.some(a=>a?.type==='icon'&&a.name==='main')?'original':'main';
      entries.push({item:{type:'icon',name,ext:'png',uri:'',status:'missing'},
        size:png.image.size,read:async()=>new Uint8Array(await png.image.arrayBuffer())});
    }
    for(const path of files)if(path!=='card.json'&&!path.endsWith('/')&&!used.has(path))counts.unreferenced++;
    const local=entries.filter(entry=>entry.read),total=local.reduce((sum,e)=>sum+e.size,0);
    const large=total>assetLimits.total||local.some(e=>e.size>assetLimits.single);
    const format=zip?'CHARX':report.format+(png?'-PNG':'-JSON');
    return {entries,counts,v3Extras,format,large,total,count:local.length};
  }
  async function prepareAssetBytes(item,bytes){
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
    const mime=assetMime(bytes),size=bytes.length,step=4*1024*1024;
    let crc=0;
    for(let i=0;i<size;i+=step){
      if(i)await new Promise(resolve=>setTimeout(resolve,0));
      crc=crc32(bytes,i,Math.min(i+step,size),crc);
    }
    const meta={hash,size,crc32:crc,mime:mime||'application/octet-stream'};
    Object.assign(item,meta,{status:mime?'stored':'unsupported'});
    if(mime)try{
      const bitmap=await createImageBitmap(new Blob([bytes],{type:mime}));
      item.width=bitmap.width;item.height=bitmap.height;bitmap.close();
    }catch{ /* dimensions are optional */ }
    return {...meta,bytes:bytes.buffer};
  }
  async function prepareAssetsV3(db,cardV2,roleId,confirmLarge){
    const plan=pendingAssetsV3.get(cardV2);
    pendingAssetsV3.delete(cardV2);
    const previous=await db.getRoleAssets(roleId);
    if(!plan&&!previous)return null;
    const items=[],addedAt=new Date().toISOString();
    const directory={schema:1,roleId,items};
    if(plan){
      const {counts,entries,format,v3Extras,count,total}=plan;
      directory.source={format,importedAt:addedAt};
      directory.v3Extras=v3Extras;
      if(plan.large&&!await confirmLarge(count,total))counts.skipped=count;
      else for(const {item,read} of entries){
        items.push(Object.assign(item,{id:crypto.randomUUID(),origin:'card',addedAt}));
        if(!read)continue;
        if(!counts.quota){
          let bytes;
          try{bytes=await read();}catch{continue;}
          if(!bytes)continue;
          try{
            const metadata={};
            await db.putAssetBlob(await prepareAssetBytes(metadata,bytes));
            Object.assign(item,metadata);
          }
          catch(error){
            if(error.name!=='QuotaExceededError')throw error;
            counts.quota++;
          }
        }else counts.quota++;
        if(item.hash){
          counts[assetGroup(item.type)]++;
          if(item.status==='unsupported')counts.unsupported++;
        }
      }
      counts.missing=items.filter(item=>item.status==='missing').length;
    }
    if(previous)for(const item of previous.items)if(item.origin!=='card')items.push(item);
    return directory;
  }

  async function importCompatibleCardV024(file,{openZip,onTextSize}={}){
    if(!file||typeof file.arrayBuffer!=='function')throw new ContentError(cardNotice('请先选择 JSON、PNG 或 CHARX 文件。'));
    let result,avatar='',zip=null;
    if(/\.charx$/i.test(s(file.name))){
      if(file.size>500*1024*1024)throw new ContentError(cardNotice('CHARX 超过 500 MB，请精简后再导入。'));
      if(typeof openZip!=='function')throw new ContentError(cardNotice('CHARX 导入需要应用的 ZIP 读取器。'));
      zip=await openZip(file);const bytes=await zip.bytes('card.json',Infinity);if(!bytes)throw new ContentError(cardNotice('CHARX 根目录缺少 card.json。'));
      const raw=readCardObjectV024(bytes);if(raw.spec!=='chara_card_v3')throw new ContentError(cardNotice('CHARX 的 card.json 不是 V3 卡。'));result=convertCardV024(raw);result.report.format='CHARX';result.textBytes=bytes.length;
    }else{
      const bytes=new Uint8Array(await file.arrayBuffer()),isPNG=bytes.length>=8&&PNG_SIGNATURE.every((v,i)=>bytes[i]===v);
      if(!isPNG&&/\.png$/i.test(s(file.name)))throw new ContentError(cardNotice('文件后缀是 PNG，但内容不是 PNG。'));
      result=isPNG?await pngCardV024(bytes):convertCardV024(readCardObjectV024(bytes));
      if(!isPNG)result.textBytes=bytes.length;
      else if(result.report.format==='V1')avatar='data:image/png;base64,'+btoa(latin(bytes.subarray(0,result.pngLength)));
      else avatar=await avatarBitmapV024(result.png.image);
    }
    onTextSize?.(cardTextSize(result.textBytes,result.report.format==='V2'?null:result.assets));
    const {cardV2,report,assets,png}=result;
    const plan=report.format==='V3'||zip||assets.length||png?await planAssetsV3(result,zip):null;
    const icons=assets.filter(a=>a?.type==='icon'),chosen=icons.find(a=>a.name==='main')||icons[0];
    if(chosen&&chosen.uri!=='ccdefault:')try{
      const data=await plan.entries[assets.indexOf(chosen)].read?.();
      const mime=data&&assetMime(data);
      if(mime){avatar=await avatarBitmapV024(new Blob([data],{type:mime}));report.mapped.push('assets：头像');}
      else report.unimported.push('assets：头像资源不可用（不自动下载外部网址）');
    }catch(_){report.unimported.push('assets：头像无法读取');}
    if(plan){
      pendingAssetsV3.set(cardV2,plan);
      if(report.format!=='V2'||assets.length||plan.large||png?.skipped)report.resources=plan.counts;
    }
    return {cardV2,avatar,name:cardV2.data.name,intro:s(cardV2.data.creator_notes),...(report.format!=='V2'||report.normalized||report.unsupported.length||report.unimported.length||!Array.isArray(report.resources)||cardV2.data.extensions?.mizuki_smallpack_v06?.generationParams?{report}:{})};
  }

  async function importCardFile(file,options){return importCompatibleCardV024(file,options);}
  function matchLore(entries,recentMessages,options){
    const o=options||{},requestedScan=Number(o.scan??4),requestedMax=Number(o.maxChars??4000);
    const scan=Number.isFinite(requestedScan)?Math.max(1,Math.min(100,Math.floor(requestedScan))):4;
    const maxChars=Number.isFinite(requestedMax)?Math.max(0,Math.floor(requestedMax)):4000;
    const recent=(Array.isArray(recentMessages)?recentMessages:[]).slice(-scan).map(m=>s(typeof m==='string'?m:m&&m.content).toLowerCase());
    const matches=(Array.isArray(entries)?entries:[]).map((entry,index)=>({entry,index})).filter(({entry})=>{
      if(!entry||entry.enabled===false||typeof entry.content!=='string'||!entry.content.trim())return false;
      if(entry.constant===true)return true;
      return Array.isArray(entry.keys)&&entry.keys.some(key=>typeof key==='string'&&key.trim()&&recent.some(msg=>msg.includes(key.toLowerCase())));
    }).sort((a,b)=>{
      const ap=Number.isFinite(Number(a.entry.priority))?Number(a.entry.priority):0,bp=Number.isFinite(Number(b.entry.priority))?Number(b.entry.priority):0;
      return bp-ap||a.index-b.index;
    });
    const blocks=[],selectedIds=[],omittedIds=[];let charCount=0;
    for(const {entry,index} of matches){
      const id=entry.id??('lore-'+index),block='【'+(s(entry.title)||'资料条目')+'】\n'+entry.content;
      const needed=cpLength(block)+(blocks.length?2:0);
      if(charCount+needed>maxChars){omittedIds.push(id);continue;}
      blocks.push(block);selectedIds.push(id);charCount+=needed;
    }
    return {text:blocks.join('\n\n'),selectedIds,omittedIds,charCount};
  }
  root.MizukiContent=Object.freeze({splitHidden,stripHidden,importCardFile,exportCardPNG,prepareAssetsV3,prepareAssetBytes,assetLimits:Object.freeze(assetLimits),cardTextSize,assetGroup,assetMime,decodeBase64,crc32,checkAssetPath,matchLore,validateCard,ContentError});
})(typeof window!=='undefined'?window:globalThis);

