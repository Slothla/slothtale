const USAGE_NOTICE_VERSION='1';
async function confirmUsageNotice(){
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
 let zh=/^zh\b/i.test(navigator.language);
 function render(){
  dialog.lang=zh?'zh-CN':'en';
  title.textContent=zh?'使用须知':'Before You Start';
  list.replaceChildren();
  const items=zh?[
   ['本地优先，不托管模型：',web?
    '这是 SlothTale 网页版，程序在你的浏览器里运行，项目方接触不到你的聊天和记忆。聊天和记忆默认只存在你的浏览器里；开启同步后，会存到你自己绑定的私有仓库。回复由你自行接入的模型生成，内容取决于所选模型、服务商规则及你导入的角色卡。':
    'SlothTale 是在浏览器里运行的客户端，项目本身不收集任何数据。聊天和记忆默认只存在你的浏览器里；开启同步后，会存到你自己绑定的私有仓库或你自己部署的站点。回复由你自行接入的模型生成，内容取决于所选模型、服务商规则及你导入的角色卡。'],
   ['虚构互动，区分现实：','角色、记忆与对话均为 AI 生成的虚构内容，可能出错，请与现实生活保持区分。'],
   ['仅限成年用户：','接入外部模型 API、管理本地数据及使用开放式 AI 交互需要独立判断与担责能力。本项目仅面向年满 18 周岁的成年用户，使用前请确认符合所用服务商条款及当地法律。']
  ]:[
   ['Local-first, no hosted models: ',web?
    "This is the SlothTale web version. It runs in your browser, and we never see your chats or memory. Chats and memory stay in your browser by default; if you turn on sync, they go to your own private repository. Replies come from the model provider you connect, and depend on that model, the provider's rules and the character cards you import.":
    "SlothTale is a client that runs in your browser, and the project itself collects no data. Chats and memory stay in your browser by default; if you turn on sync, they go to your own private repository or a site you host yourself. Replies come from the model provider you connect, and depend on that model, the provider's rules and the character cards you import."],
   ['AI-generated fiction: ','Characters, memories, and conversations are AI-generated fiction and may be inaccurate. Please keep them separate from real life.'],
   ['For adult users (18+): ',"Connecting external APIs, managing local data, and engaging with open-ended AI roleplay or companionship require independent judgment and responsibility. This tool is intended for users aged 18 and older. Please follow your provider's terms and local laws."]
  ];
  for(const [label,text] of items){
   const item=wsEl(list,'li');wsEl(item,'strong',label);item.append(text);
  }
  enter.textContent=zh?'我已了解，确认已满 18 周岁并进入':"I'm 18+ and understand — Continue";
 }
 toggle.onclick=()=>{zh=!zh;render();};
 render();dialog.showModal();
 await new Promise(resolve=>{enter.onclick=resolve;});
 try{localStorage.setItem(key,USAGE_NOTICE_VERSION);}catch{}
 dialog.close();dialog.remove();
}
