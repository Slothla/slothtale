const THEME_MAX_BYTES=512*1024;

// Parse references before attaching any CSS. Quoted text and comments are opaque,
// and escaped function names (e.g. u\72l) have the same meaning as plain ones.
function cleanThemeCSS(source,id){
 const css=source.replace(/\r\n?|\f/g,'\n');
 const token=/\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|@?(?:[\w-]|\\(?:[\da-f]{1,6}[ \t\n]?|[^\n]))+|[\s\S]/igy;
 const urlBody=/[ \t\n]*(?:"((?:\\[\s\S]|[^"\\\n])*)"|'((?:\\[\s\S]|[^'\\\n])*)'|((?:\\[\s\S]|[^\\\s"'()])*))[ \t\n]*\)/y;
 const decode=name=>name.replace(/\\(?:([\da-f]{1,6})[ \t\n]?|(.))/gi,(_,hex,char)=>hex?String.fromCodePoint(Math.min(parseInt(hex,16),0x10ffff)):char).toLowerCase();
 let output='',removed=0,importing=false,hasFonts=false;
 let depth=0,imageDepth=0,typeDepth=0;
 const invalid=()=>appError(t('主题 CSS 语法有误，请检查引号和括号。'));
 while(token.lastIndex<css.length){
  const raw=token.exec(css)[0];
  const name=decode(raw);
  const call=css[token.lastIndex]==='('&&/^[\w\\-]/.test(raw);
  if(name==='@import'){removed++;importing=true}
  if(name==='@font-face')hasFonts=true;
  if(raw===';')importing=false;
  if(call&&(name==='url'||name==='src')){
   urlBody.lastIndex=token.lastIndex+1;
   const body=urlBody.exec(css);
   if(!body)throw invalid();
   const value=body[1]??body[2]??body[3];
   if(/^data:/i.test(value))output+=raw+css.slice(token.lastIndex,urlBody.lastIndex);
   else{
    if(!importing)removed++;
    output+='url("data:,")';
   }
   token.lastIndex=urlBody.lastIndex;
   continue;
  }
  // image-set accepts bare strings as URLs. Dynamic substitutions could supply
  // a string or additional candidates, so keep only static image sets.
  if(raw==='(')depth++;
  if(raw===')'){
   if(depth===imageDepth)imageDepth=0;
   if(depth===typeDepth)typeDepth=0;
   if(--depth<0)throw invalid();
  }
  if(call){
   if(imageDepth){
    if(name==='type')typeDepth=depth+1;
    else if(!/^(?:(?:repeating-)?(?:linear|radial|conic)-gradient|rgba?|hsla?)$/.test(name)){
     output+='invalid-theme-value';removed++;continue;
    }
   }else if(/^(?:-webkit-)?image-set$|^image$/.test(name))imageDepth=depth+1;
  }
  if(raw[0]==='"'||raw[0]==="'"){
   if(raw.length===1)throw invalid();
   if(imageDepth&&!typeDepth&&!/^["']data:/i.test(raw)){
    output+='"data:,"';removed++;continue;
   }
  }
  if(raw===':'&&/^root\b/i.test(css.slice(token.lastIndex,token.lastIndex+5))){
   output+='&';token.lastIndex+=4;
  }else output+=raw;
 }
 // A detached sheet ignores @import and lets the browser handle selector
 // lists, nested rules and bare declarations. Never emit a second root rule.
 const sheet=new CSSStyleSheet();
 sheet.replaceSync('html:root[data-skin="'+id+'"] {\n'+output+'\n}');
 const root=sheet.cssRules[0];
 let scoped=root.cssText;
 // Font definitions are not valid inside CSS nesting. Only mount them with
 // the active theme, from the same sanitized source.
 if(hasFonts){
  sheet.replaceSync(output);
  for(const rule of sheet.cssRules)if(rule instanceof CSSFontFaceRule)scoped+='\n'+rule.cssText;
 }
 const accent=root.style.getPropertyValue('--accent')||[...root.cssRules].find(r=>r.selectorText==='&')?.style.getPropertyValue('--accent');
 return {css:scoped,removed,color:accent&&CSS.supports('color',accent)?accent.trim():null};
}

function themeMetadata(source,filename){
 const header=source.match(/^\s*\/\*([\s\S]*?)\*\//)?.[1]||'';
 const fields={};
 for(const [,key,value] of header.matchAll(/@(name|author|base)\s+([^\n@]*)/g))fields[key]=value.trim();
 const base=fields.base||'light';
 if(!['light','dark'].includes(base))throw appError(t('主题的 @base 只能填写 light 或 dark。'));
 return {name:fields.name||filename.replace(/\.css$/i,''),author:fields.author,base};
}

function markThemeSelection(){
 for(const button of $('themeGrid').children)button.setAttribute('aria-pressed',String(button.value===$('uiTheme').value));
}

function bindThemePicker(save,initial){
 const panel=$('themePanel'),grid=$('themeGrid'),select=$('uiTheme'),fileInput=$('themeFile');
 const builtins=[...select.options];
 const colors={auto:'linear-gradient(120deg,#f5f1ea calc(50% - .6px),#171b23 calc(50% + .6px)) border-box no-repeat',light:'#f5f1ea',dark:'#171b23',berry:'#c8336b',wisteria:'#c8a6ff',neon:'#00eaff',ink:'#a8322a',deepsea:'#3964fe',deepnight:'#283142'};
 function storeThemes(items){
  try{localStorage.setItem(slothThemesKey,JSON.stringify(items))}
  catch{throw appError(t('无法保存主题，请检查浏览器存储权限或删除不用的主题以释放空间。'))}
  slothThemes=items;
 }
 function downloadCSS(text,filename){
  downloadBlob(new Blob([text],{type:'text/css;charset=utf-8'}),filename);
 }
 function render(choice){
  select.replaceChildren(...builtins);
  grid.replaceChildren();
  $('themeList').replaceChildren();
  for(const item of slothThemes){
   const option=new Option(item.name,item.id);
   option.disabled=slothSafeMode;
   select.add(option);
   const row=wsEl($('themeList'),'div');
   wsEl(row,'i',null,'theme-swatch').style.backgroundColor=item.color||colors[item.base];
   const label=wsEl(row,'span',item.name);
   wsEl(label,'small',[item.base==='dark'?t('深色'):t('浅色'),item.author].filter(Boolean).join(' · '));
   wsButton(row,t('导出'),()=>downloadCSS(item.source,item.filename));
   wsButton(row,t('删除'),async()=>{
    if(!await siteConfirm(t('删除本机主题「{name}」？',{name:item.name}),t('删除主题'),t('删除'),{danger:true}))return;
    const active=select.value===item.id;
    storeThemes(slothThemes.filter(t=>t!==item));
    render(active?item.base:select.value);
    if(active)save(item.base);
   },'danger');
  }
  select.value=choice;
  for(const option of select.options){
   const item=slothCustomTheme(option.value);
   const button=wsEl(grid,'button');
   button.value=option.value;button.disabled=option.disabled;
   const swatch=wsEl(button,'i',null,'theme-swatch');
   if(item)swatch.style.backgroundColor=item.color||colors[item.base];
   else swatch.style.background=colors[option.value];
   wsEl(button,'span',item?option.text:option.text.split(' · ')[0]);
   if(option.value==='deepsea'||option.value==='deepnight')button.title=option.text.split(' · ')[1];
   button.onclick=()=>save(option.value);
  }
  markThemeSelection();
 }
 async function importTheme(file){
  if(panel.open)panel.close();
  if(!/\.css$/i.test(file.name))throw appError(t('请选择 .css 主题文件。'));
  if(file.size>THEME_MAX_BYTES)throw appError(t('主题文件超过 512 KB，请缩小后再导入。'));
  const bytes=await file.arrayBuffer();
  let source;
  try{source=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)}
  catch{throw appError(t('请将主题文件保存为 UTF-8 编码后再导入。'))}
  const info=themeMetadata(source,file.name);
  const old=slothThemes.find(item=>item.name===info.name);
  if(old&&!await siteConfirm(t('已有同名主题「{name}」，要覆盖吗？',{name:info.name}),t('导入主题'),t('覆盖'),{danger:true}))return;
  const id=old?.id||'custom-'+uid();
  const {css,color,removed}=cleanThemeCSS(source,id);
  const item={id,...info,source,filename:file.name,css,color};
  storeThemes(old?slothThemes.map(t=>t===old?item:t):[...slothThemes,item]);
  render(slothSafeMode?select.value:id);
  if(!slothSafeMode)save(id);
  showToast(slothSafeMode?t('主题已导入，已移除 {n} 处外部引用。安全模式下暂不启用。',{n:removed}):t('主题已导入，已移除 {n} 处外部引用。',{n:removed}));
 }
 render(initial);
 $('themeToggle').onclick=()=>{
  panel.showModal();
  (grid.querySelector('[aria-pressed=true]:enabled')||grid.firstElementChild).focus();
 };
 panel.onclick=event=>{
  if(event.target!==panel)return;
  const r=panel.getBoundingClientRect();
  if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)panel.close();
 };
 $('themeManage').onclick=()=>runUI(async()=>{
  panel.close();
  await wsGo('settings','uiTheme');
 });
 $('themeTemplate').onclick=()=>downloadCSS(THEME_TEMPLATE,t('树懒物语主题模板.css'));
 $('themeQuickImport').onclick=$('themeImport').onclick=()=>fileInput.click();
 fileInput.onchange=()=>{
  const file=fileInput.files[0];fileInput.value='';
  if(file)runUI(()=>importTheme(file));
 };
 bindZipDrop(importTheme);
 window.addEventListener('drop',event=>{
  const files=event.dataTransfer?.files;
  if(files?.length!==1||!/\.css$/i.test(files[0].name))return;
  event.preventDefault();event.stopPropagation();
  const file=files[0];
  runUI(()=>importTheme(file));
 },true);
 if(slothSafeMode){
  const notice=wsEl(document.body,'div',t('安全模式已停用自定义主题。可前往设置的「外观」切换主题，或删除有问题的主题。'));
  notice.id='themeSafeNotice';notice.setAttribute('role','status');
  wsButton(notice,t('知道了'),()=>notice.remove());
 }
}

const THEME_TEMPLATE=`/* 可以把这份模板交给任何 AI，让它按你想要的风格改颜色。
   @name 我的纸页
   @author 主题作者
   @base light
*/
/* 保存为 UTF-8 的 .css 文件，再拖进窗口。深色主题请把 @base 改成 dark。
   不需要改的变量可以删掉。图片请使用内嵌 data: 地址。 */
:root {
  /* 基本配色与阴影 */
  --bg: #f5f1ea;
  --panel: #ece6dc;
  --surface: #fbf8f3;
  --hover: #e5ddd0;
  --line: #d9d0c2;
  --muted: #6b645a;
  --text: #2b2721;
  --accent: #3a6498;
  --on-accent: #ffffff;
  --user-accent: #8a5a26;
  --danger: #b0443a;
  --shadow: 0 18px 50px #3a2e1e26;

  /* 输入、选中状态和头像 */
  --field: #fffdf9;
  --field-line: #cbc1b1;
  --focus: #3a6498;
  --check: #3a6498;
  --active-bg: #e1d9cc;
  --active-line: #c6baa6;
  --glow: #3a649810;
  --avatar-a: #6f8db5;
  --avatar-b: #a08aa8;
  --avatar-fg: #ffffff;

  /* 对话与隐藏内容 */
  --role-bg: #dde6f2;
  --user-role-bg: #f0e2cf;
  --bubble: #fffdf9;
  --bubble-line: #e0d7c9;
  --user-bubble: #f3e9da;
  --user-bubble-line: #e0cfb6;
  --tag-line: #a9bcd6;
  --hidden-bg: #f2eff7;
  --hidden-line: #a29bb8;
  --hidden-fg: #4f4870;

  /* 编辑区、提示条与警告 */
  --reason-line: #a9b4c4;
  --footer-fg: #8a5a26;
  --composer: #fffdf9;
  --composer-line: #cbc1b1;
  --typing: #5f6d82;
  --banner-bg: #e3ebf5;
  --banner-line: #bccbe0;
  --banner-fg: #22354f;
  --warn-bg: #f7ead6;
  --warn-fg: #5a3d16;

  /* 弹层、摘要、预算和错误 */
  --sheet-line: #d9d0c2;
  --backdrop: #2b241a59;
  --summary-bg: #f1ece3;
  --budget-fg: #2e4565;
  --budget-bg: #e6edf6;
  --err-line: #e0b2aa;
  --err-bg: #fbecea;
  --err-fg: #6b2a22;
  --toast-bg: #2b3a52;
  --toast-fg: #f5f8fc;
  --toast-line: #2b3a52;

  /* 通知、选项与抽屉 */
  --toast-err-bg: #7a3029;
  --toast-err-line: #7a3029;
  --dots: #ddd4c6;
  --option-sel: #e3ebf5;
  --lore-bg: #f7f3ec;
  --spinner: #3a6498;
  --drawer-shadow: #2b241a40;
}

/* 装饰示例 */
.bubble-row .bubble { border-radius: 6px 20px 20px 20px; }
#wsNav { background: linear-gradient(var(--surface), var(--panel)); }
button.primary { border-radius: 18px; box-shadow: 0 3px 10px var(--glow); }
`;
