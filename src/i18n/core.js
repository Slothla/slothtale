// UI language belongs to this device. Never use it to choose prompt or archive text.
const SLOTH_DEFAULT_LANG='zh';
const slothLanguageKey='sloth_ui_lang';
const slothLanguageChoice=(()=>{
 const search=globalThis.location?.search;
 const override=search&&new URLSearchParams(search).get('lang');
 if(override==='zh'||override==='en')return override;
 let saved;
 try{saved=localStorage.getItem(slothLanguageKey);}catch{}
 return ['zh','en','au'].includes(saved)?saved:SLOTH_DEFAULT_LANG;
})();
const slothLanguage=slothLanguageChoice==='au'
 ? (/^zh\b/i.test(navigator.language)?'zh':'en'):slothLanguageChoice;
const slothLocale=slothLanguage==='zh'?'zh-CN':'en';
const slothEnglish=Object.create(null),slothMissing=new Set();
function slothI18nAdd(language,entries){
 if(language==='en')Object.assign(slothEnglish,entries);
}
function slothI18nMissing(){return [...slothMissing].sort();}
function t(key,vars={},language=slothLanguage){
 let text=key.split('@@',1)[0];
 if(language==='en'){
  if(Object.hasOwn(slothEnglish,key))text=slothEnglish[key];
  else slothMissing.add(key);
 }
 return text.replace(/\{(\w+)(?:,\s*plural,\s*one\s*\{([^{}]*)\}\s*other\s*\{([^{}]*)\})?\}/g,
  (token,name,one,other)=>{
   if(!Object.hasOwn(vars,name))return token;
   const value=vars[name];
   if(one===undefined)return String(value);
   return (Number(value)===1?one:other).replaceAll('#',()=>String(value));
  });
}
function tList(items){return items.join(slothLanguage==='zh'?'、':', ');}
function fmtNumber(number,options){return new Intl.NumberFormat(slothLocale,options).format(number);}
function fmtCount(number,unit=''){return fmtNumber(number)+(unit?' '+unit:'');}
function fmtDate(value){
 return new Date(value).toLocaleDateString(slothLocale,{year:'numeric',month:'short',day:'numeric'});
}
function fmtTime(value,seconds=false){
 const options={hour:'2-digit',minute:'2-digit',hourCycle:'h23'};
 if(seconds)options.second='2-digit';
 return new Date(value).toLocaleTimeString(slothLocale,options);
}
function fmtDateTime(value){
 return fmtDate(value)+' '+fmtTime(value);
}
function fmtRelative(value,now=Date.now()){
 const day=d=>Date.UTC(d.getFullYear(),d.getMonth(),d.getDate());
 const days=(day(new Date(value))-day(new Date(now)))/86400000;
 return new Intl.RelativeTimeFormat(slothLocale,{numeric:Math.abs(days)<=1?'auto':'always'}).format(days,'day');
}

// Called once before bootstrap. Only opt in static regions that have been translated.
function slothTranslateShell(renderHTML,version){
 document.documentElement.lang=slothLocale;
 if(slothLanguage!=='en')return;
 document.querySelector('#sidebar .brand small').textContent=t('树懒物语 · {version}',{version});
 document.title=document.title.replace('树懒物语 SlothTale',t('树懒物语 SlothTale'));
 document.querySelector('#settingsDialog>.dialog-body>p.help:last-child').textContent=
  t('树懒物语 SlothTale {version} · 无统计与遥测 · 除你选的模型接口外，不自动连接外部服务。',{version});
 function translate(el){
  if(el.matches('script,style,noscript,template'))return;
  for(const name of ['placeholder','title','aria-label','alt']){
   const key=el.getAttribute(name);
   if(Object.hasOwn(slothEnglish,key))el.setAttribute(name,t(key));
  }
  if(el.hasAttribute('data-i18n-html')){
   const key=el.dataset.i18nHtml||el.innerHTML.trim();
   if(Object.hasOwn(slothEnglish,key))el.replaceChildren(renderHTML(t(key)));
   else slothMissing.add(key);
   return;
  }
  if(el.hasAttribute('data-i18n')){
   el.textContent=t(el.dataset.i18n||el.textContent.trim());
   return;
  }
  for(const child of el.childNodes){
   if(child.nodeType===1)translate(child);
   else if(child.nodeType===3){
    const key=child.data.trim();
    if(Object.hasOwn(slothEnglish,key))child.data=child.data.replace(key,()=>t(key));
   }
  }
 }
 // The main script runs before the final dialogs are parsed. Only visit their
 // static controls later, never the containers populated with user content.
 const late='#personaCompare,#attachmentPreview,#photoDialog,#photoPromptDialog,#photoVersions';
 function translateLateDialogs(){
  for(const dialog of document.querySelectorAll(late)){
   translate(dialog.querySelector('.dialog-head'));
   if(dialog.matches('#photoDialog,#photoPromptDialog')){
    for(const el of dialog.querySelectorAll('.dialog-body>label,.dialog-body>p.help,.dialog-body>button,.dialog-body>.actions>button'))translate(el);
   }
  }
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',translateLateDialogs,{once:true});
 else translateLateDialogs();
 const regions='#wsNav,#themePanel,#wsSettingsPage>h1,#appearanceSettings,#memoryPanel,[data-i18n],[data-i18n-html]'+
  ',#openingNotice,#blockingNotice,#app,body>dialog';
 for(const el of document.querySelectorAll(regions)){
  if(!el.matches(late)&&!el.parentElement.closest(regions))translate(el);
 }
 const advanced=document.getElementById('advancedMenu');
 advanced.setAttribute('aria-label',t('高级设置'));
}
