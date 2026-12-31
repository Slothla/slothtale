const USAGE_NOTICE_VERSION='1';
async function confirmUsageNotice(){
 slothTranslateShell(SafeHTML.render,APP_VERSION);
 const key='sloth-usage-notice';
 try{if(localStorage.getItem(key)===USAGE_NOTICE_VERSION)return;}catch{}
 applyAppearance({theme:'dark',...appearance()});
 const web=['slothtale.com','preview.slothtale.com'].includes(location.hostname);
 const dialog=wsEl(document.body,'dialog',null,'sheet');dialog.id='usageNotice';
 dialog.setAttribute('aria-labelledby','usageTitle');
 dialog.oncancel=event=>event.preventDefault();
 const header=wsEl(dialog,'div',null,'dialog-head'),title=wsEl(header,'h2');title.id='usageTitle';
 const toggle=wsEl(header,'button','English / 中文');
 const body=wsEl(dialog,'div',null,'dialog-body'),list=wsEl(body,'ul');
 const enter=wsEl(body,'button',null,'primary');
 let language=slothLanguage;
 function render(){
  dialog.lang=language==='zh'?'zh-CN':'en';
  title.textContent=t('使用须知',{},language);
  list.replaceChildren();
  const items=[
   [t('本地优先，不托管模型：',{},language),web?
    t('这是 SlothTale 网页版，程序在你的浏览器里运行，项目方接触不到你的聊天和记忆。聊天和记忆默认只存在你的浏览器里；开启同步后，会存到你自己绑定的私有仓库。回复由你自行接入的模型生成，内容取决于所选模型、服务商规则及你导入的角色卡。',{},language):
    t('SlothTale 是在浏览器里运行的客户端，项目本身不收集任何数据。聊天和记忆默认只存在你的浏览器里；开启同步后，会存到你自己绑定的私有仓库或你自己部署的站点。回复由你自行接入的模型生成，内容取决于所选模型、服务商规则及你导入的角色卡。',{},language)],
   [t('虚构互动，区分现实：',{},language),t('角色、记忆与对话均为 AI 生成的虚构内容，可能出错，请与现实生活保持区分。',{},language)],
   [t('仅限成年用户：',{},language),t('接入外部模型 API、管理本地数据及使用开放式 AI 交互需要独立判断与担责能力。本项目仅面向年满 18 周岁的成年用户，使用前请确认符合所用服务商条款及当地法律。',{},language)]
  ];
  for(const [label,text] of items){
   const item=wsEl(list,'li');wsEl(item,'strong',label);item.append(text);
  }
  enter.textContent=t('我已了解，确认已满 18 周岁并进入',{},language);
 }
 toggle.onclick=()=>{language=language==='zh'?'en':'zh';render();};
 render();dialog.showModal();
 await new Promise(resolve=>{enter.onclick=resolve;});
 try{localStorage.setItem(key,USAGE_NOTICE_VERSION);}catch{}
 dialog.close();dialog.remove();
}
