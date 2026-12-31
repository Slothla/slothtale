/* v0.25 SafeHTML extension. Imported panel HTML/CSS is data, never script.
 * A closed set of nodes/attributes/properties is reconstructed in a ShadowRoot.
 * All stylesheet selectors additionally receive the current message scope.
 */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;root.TavernHTMLV025=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const TAGS=new Set('div span p br hr b strong i em u s del ins small sub sup code pre blockquote button ul ol li dl dt dd table caption colgroup col thead tbody tfoot tr th td details summary h1 h2 h3 h4 h5 h6 ruby rt rp a img section article aside header footer figure figcaption center font kbd samp mark time wbr'.split(' '));
 const DROP=new Set('script iframe object embed form input select textarea svg math template noscript link meta base audio video source track picture canvas frame frameset noframes xmp plaintext portal applet'.split(' '));
 const PROPS=new Set(('color background background-color background-image background-position background-size background-repeat background-clip background-origin border border-width border-style border-color border-top border-right border-bottom border-left border-top-width border-right-width border-bottom-width border-left-width border-top-style border-right-style border-bottom-style border-left-style border-top-color border-right-color border-bottom-color border-left-color border-radius border-top-left-radius border-top-right-radius border-bottom-left-radius border-bottom-right-radius border-collapse border-spacing outline outline-color outline-style outline-width padding padding-top padding-right padding-bottom padding-left padding-inline padding-block margin margin-top margin-right margin-bottom margin-left margin-inline margin-block text-align text-indent text-transform font font-size font-weight font-style font-family font-variant line-height width min-width max-width height min-height max-height opacity letter-spacing word-spacing text-decoration text-decoration-color text-decoration-line text-decoration-style text-shadow box-shadow display visibility position float clear box-sizing overflow overflow-x overflow-y overflow-wrap word-break white-space vertical-align list-style list-style-type list-style-position table-layout caption-side empty-cells flex flex-direction flex-wrap flex-flow flex-grow flex-shrink flex-basis justify-content justify-items justify-self align-content align-items align-self order gap row-gap column-gap grid grid-template grid-template-columns grid-template-rows grid-auto-columns grid-auto-rows grid-auto-flow grid-column grid-row grid-column-start grid-column-end grid-row-start grid-row-end grid-area grid-template-areas object-fit object-position aspect-ratio').split(' '));
 const FUNCTIONS=new Set('rgb rgba hsl hsla hwb lab lch oklab oklch linear-gradient repeating-linear-gradient radial-gradient repeating-radial-gradient conic-gradient repeating-conic-gradient calc min max clamp var repeat minmax fit-content'.split(' '));
 const str=v=>v==null?'':String(v);let nextScope=0;
 function safeURL(value){const raw=str(value).trim();if(!/^https?:\/\//i.test(raw)||/[\u0000-\u0020\u007f-\u009f\\]/.test(raw))return null;try{const u=new URL(raw);return (u.protocol==='https:'||u.protocol==='http:')&&u.hostname?u.href:null;}catch{return null;}}
 function dataImage(value){const raw=str(value).trim();return raw.length<=2097152&&/^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[A-Za-z0-9+/\s]*={0,2}$/i.test(raw)?raw:null;}
 function scopeName(value){return 'mzp-'+str(value||++nextScope).replace(/[^a-zA-Z0-9_-]/g,'-').slice(0,100);}
 function variableNames(value,scope){return value.replace(/--([A-Za-z_][A-Za-z0-9_-]*)/g,(_,name)=>'--'+scope+'-'+name);}
 function safeValue(property,raw,scope){
  let value=str(raw).trim();if(!value||value.length>262144||/[\\<>@\u0000-\u001f\u007f-\u009f]/.test(value)||/\/\*|\*\//.test(value))return '';
  if(/(?:expression|image-set|cross-fade|paint|element|attr|env)\s*\(/i.test(value)||/(?:javascript|vbscript)\s*:/i.test(value))return '';
  if(property==='position'&&!/^(?:static|relative|inherit|initial|unset)$/i.test(value))return '';
  if(property==='display'&&/contents/i.test(value))return '';
  // CSS url() must be a self-contained raster data image. Reject obfuscated
  // functions (backslashes/comments above) and every non-data resource URL.
  let bad=false;const stripped=value.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi,(whole,a,b,c)=>{if(!dataImage(a??b??str(c).trim()))bad=true;return 'url-data-image';});
  if(bad||/url\s*\(/i.test(stripped)||/(?:https?|file|ftp|data)\s*:/i.test(stripped))return '';
  const found=[...stripped.matchAll(/([A-Za-z_-][A-Za-z0-9_-]*)\s*\(/g)];if(found.some(m=>!FUNCTIONS.has(m[1].toLowerCase())))return '';
  if(/\b(?:fixed|sticky)\b/i.test(value)&&property==='position')return '';
  if(!property.startsWith('--')&&property!=='font-family'&&property!=='grid-template-areas'&&[...stripped.matchAll(/(?:^|[^A-Za-z0-9_#.-])(-?\d+(?:\.\d+)?)(?:px|em|rem|vh|vw|vmin|vmax|%|pt|cm|mm|in)\b/gi)].some(m=>Math.abs(Number(m[1]))>10000))return '';
  return variableNames(value,scope);
 }
 function sanitizeDeclarations(style,scope){
  const parts=[];if(!style)return '';
  // CSSOM expands pending var() shorthands into longhands whose individual
  // values are empty. Walk its canonical serialization to retain those valid
  // shorthands without parsing untrusted CSS ourselves.
  const names=[];let depth=0,quote='',start=0,escaped=false;const serialized=style.cssText+';';
  for(let i=0;i<serialized.length;i++){const c=serialized[i];if(escaped){escaped=false;continue;}if(c==='\\'){escaped=true;continue;}if(quote){if(c===quote)quote='';continue;}if(c==='"'||c==="'"){quote=c;continue;}if(c==='(')depth++;else if(c===')')depth--;else if(c===';'&&!depth){const row=serialized.slice(start,i),colon=row.indexOf(':');if(colon>0){const name=row.slice(0,colon).trim();names.push(name.startsWith('--')?name:name.toLowerCase());}start=i+1;}}
  for(const name of names.slice(0,200)){
   if(!PROPS.has(name)&&!/^--[A-Za-z_][A-Za-z0-9_-]{0,80}$/.test(name))continue;
   const value=safeValue(name,style.getPropertyValue(name),scope);if(value)parts.push(variableNames(name,scope)+':'+value);
  }
  return parts.join(';');
 }
 function sanitizeStyle(value,scope='mzp-inline'){
  if(typeof document==='undefined')return '';
  const probe=document.createElement('span');probe.style.cssText=str(value).slice(0,524288);return sanitizeDeclarations(probe.style,scope);
 }
 function splitSelectors(value){
  const out=[];let depth=0,quote='',start=0,escape=false;
  for(let i=0;i<value.length;i++){const c=value[i];if(escape){escape=false;continue;}if(c==='\\'){escape=true;continue;}if(quote){if(c===quote)quote='';continue;}if(c==='"'||c==="'"){quote=c;continue;}if(c==='('||c==='[')depth++;else if(c===')'||c===']')depth--;else if(c===','&&!depth){out.push(value.slice(start,i).trim());start=i+1;}}
  out.push(value.slice(start).trim());return out;
 }
 function sanitizeCSS(value,scope='mzp-css',onDiagnostic){
  if(typeof CSSStyleSheet==='undefined')return '';
  let sheet;try{sheet=new CSSStyleSheet();sheet.replaceSync(str(value).slice(0,524288));}catch{onDiagnostic?.(t('无法解析面板样式，已忽略。'));return '';}
  const prefix='[data-v025-scope="'+scope+'"]';let count=0;
  function rules(list,depth=0){if(depth>4)return '';const result=[];
   for(const rule of list){if(++count>200)break;
    if(rule.type===1){const sels=splitSelectors(rule.selectorText).filter(s=>s&&s.length<600&&!/[\\@]/.test(s)&&!/:host|:host-context|::part|::slotted|:root|:visited/i.test(s)).slice(0,32).map(s=>prefix+' '+s);const declaration=sanitizeDeclarations(rule.style,scope);if(sels.length&&declaration)result.push(sels.join(',')+'{'+declaration+'}');}
    else if(rule.type===4||rule.type===12){const condition=str(rule.conditionText);if(condition.length<500&&!/[\\@{};]/.test(condition)&&!/(?:url|expression)\s*\(/i.test(condition)){const inner=rules(rule.cssRules,depth+1);if(inner)result.push((rule.type===4?'@media ':'@supports ')+condition+'{'+inner+'}');}}
    else onDiagnostic?.(t('面板中的外部资源或不支持的 CSS 规则已忽略。'));
   }return result.join('\n');
  }
  return rules(sheet.cssRules);
 }
 function render(text,options={}){
  if(typeof document==='undefined')throw Error('HTML panels require a browser DOM.');
  text=str(text);const host=document.createElement('div');host.className='tavern-html-v025';
  host.style.cssText='display:block;position:relative;contain:layout paint style;isolation:isolate;overflow:auto;max-width:100%;min-width:0;max-height:8000px;overflow-wrap:anywhere;';
  if(options.sourceMode){const pre=document.createElement('pre');pre.textContent=text;pre.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere';host.append(pre);return host;}
  const shadow=host.attachShadow({mode:'open'}),scope=scopeName(options.scope),content=document.createElement('div');content.dataset.v025Scope=scope;content.className='tavern-panel-root';
  const base=document.createElement('style');base.textContent=':host{color:inherit;font:inherit} .tavern-panel-root{box-sizing:border-box;max-width:100%;overflow-wrap:anywhere;white-space:normal} .tavern-panel-root *{box-sizing:border-box} .tavern-panel-root img{max-width:100%;height:auto} .tavern-panel-root pre{white-space:pre-wrap;overflow-wrap:anywhere} .tavern-panel-root button{font:inherit;color:inherit;background:transparent;border:1px solid currentColor;border-radius:6px;padding:5px 8px;cursor:pointer} .tavern-panel-root table{max-width:100%}';
  shadow.append(base,content);host.dataset.panelScope=scope;
  if(text.length>524288){content.textContent=text;options.onDiagnostic?.(t('HTML 面板超过长度上限，已显示原文。'));return host;}
  // Template content is inert: no parsed nodes are inserted. Every retained
  // node below is recreated from an allow-list before joining the live DOM.
  const template=document.createElement('template');template.innerHTML=text;const styleTexts=[];let nodes=0;
  function plain(parent,value,literal){
   if(literal||!value.trim()||!/[\n*`_]/.test(value)){parent.append(document.createTextNode(value));return;}
   const baseRenderer=options.baseRenderer||(typeof SafeHTML!=='undefined'?SafeHTML.render:null);
   if(baseRenderer&&parent===content){parent.append(baseRenderer(value));return;}
   const lines=value.split(/\r?\n/);lines.forEach((line,i)=>{if(i)parent.append(document.createElement('br'));parent.append(document.createTextNode(line));});
  }
  function image(source){
   const attrs=source.attributes,src=source.getAttribute('src')||'',data=dataImage(src),url=safeURL(src),alt=source.getAttribute('alt')||'';
   if(data){const img=document.createElement('img');img.alt=alt;img.referrerPolicy='no-referrer';img.decoding='async';img.src=data;return img;}
   const holder=document.createElement('span'),button=document.createElement('button');holder.className='od-image-placeholder';button.type='button';button.textContent=t('点击加载图片');button.title=url?t('仅点击后访问图片地址：{url}',{url}):t('图片地址不受支持');button.disabled=!url;
   if(url)button.addEventListener('click',()=>{const img=document.createElement('img');img.alt=alt;img.referrerPolicy='no-referrer';img.decoding='async';img.addEventListener('error',()=>{button.textContent=t('图片加载失败，点击重试');holder.replaceChildren(button);},{once:true});holder.replaceChildren(img);img.src=url;});holder.append(button);return holder;
  }
  function copy(parent,source,depth=0,literal=false){
   if(++nodes>6000||depth>80)return;
   if(source.nodeType===3){plain(parent,source.textContent,literal);return;}
   if(source.nodeType!==1)return;
   const tag=source.tagName.toLowerCase();
   if(tag==='style'){styleTexts.push(source.textContent);return;}
   if(DROP.has(tag)){options.onDiagnostic?.(t('已移除不安全标签：{tag}',{tag}));return;}
   if(!TAGS.has(tag)){for(const child of source.childNodes)copy(parent,child,depth+1,literal);return;}
   let el=tag==='img'?image(source):document.createElement(tag==='button'?'span':tag);
   if(tag==='a'){const url=safeURL(source.getAttribute('href'));if(url){el.href=url;el.rel='noopener noreferrer';el.target='_blank';el.referrerPolicy='no-referrer';}}
   for(const attr of source.attributes){const name=attr.name.toLowerCase(),value=attr.value;
    if(name==='class')el.className+=(' '+value.split(/\s+/).filter(x=>/^[A-Za-z_][A-Za-z0-9_-]{0,80}$/.test(x)).slice(0,32).join(' '));
    else if(name==='id'&&/^[A-Za-z_][A-Za-z0-9_-]{0,80}$/.test(value))el.id=value;
    else if(name==='style'){const css=sanitizeStyle(value,scope);if(css)el.setAttribute('style',css);}
    else if(name==='title'||name==='lang'||name==='dir'&&/^(ltr|rtl|auto)$/.test(value))el.setAttribute(name,value.slice(0,2000));
    else if(name==='open'&&tag==='details')el.setAttribute('open','');
    else if(['colspan','rowspan','span'].includes(name)&&/^(td|th|col|colgroup)$/.test(tag)&&/^\d{1,3}$/.test(value)&&Number(value)>0&&Number(value)<=100)el.setAttribute(name,value);
    else if(name==='start'&&tag==='ol'&&/^-?\d{1,4}$/.test(value))el.setAttribute(name,value);
    else if(/^data-[a-z][a-z0-9-]{0,50}$/.test(name)&&!name.startsWith('data-v025'))el.setAttribute(name,value.slice(0,2000));
    else if(name==='color'&&tag==='font'&&/^[a-z]+$|^#[0-9a-f]{3,8}$/i.test(value))el.setAttribute(name,value);
    else if(name==='size'&&tag==='font'&&/^[1-7]$/.test(value))el.setAttribute(name,value);
   }
   if(tag!=='img')for(const child of source.childNodes)copy(el,child,depth+1,literal||tag==='pre'||tag==='code');
   parent.append(el);
  }
  for(const node of template.content.childNodes)copy(content,node);
  const css=styleTexts.map(t=>sanitizeCSS(t,scope,options.onDiagnostic)).filter(Boolean).join('\n');if(css){const style=document.createElement('style');style.dataset.v025Style='scoped';style.textContent=css;shadow.insertBefore(style,content);}
  return host;
 }
 return Object.freeze({version:'0.25.0',render,sanitizeStyle,sanitizeCSS,safeURL,dataImage,scopeName});
});


