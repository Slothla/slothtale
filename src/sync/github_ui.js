const syncGithubSettingsText = {
  title:syncText('GitHub 同步'),
  privacy:syncText('云端内容保存在你自己的 GitHub 私有仓库里。API Key 和连接设置只保存在这台设备上。人设档案可单独开启同步。'),
  intro:syncText('同步数据保存在你自己的 GitHub 私有仓库里。应用直接连接 GitHub，作者无法查看仓库。令牌只保存在这台设备上。'),
  setup:[
    syncText('在 GitHub 新建 Private 仓库，勾选「Add a README」。'),
    syncText('在 Settings → Developer settings → Personal access tokens → Fine-grained tokens 新建令牌。只选这一个仓库，只授予 Contents: Read and write，并设置到期日。'),
    syncText('在每台设备上分别绑定同一个仓库，粘贴令牌。'),
  ],
  notes:[
    syncText('Git 会保留历史。删除的内容仍留在历史提交中。GitHub 建议仓库小于 1 GB，强烈建议小于 5 GB。参考照较多或频繁修改会让仓库逐渐变大。'),
    syncText('GitHub 限制写入频率。首次上传大量数据可能超过一小时，期间可以照常使用本机内容。'),
    syncText('聊天记录很多（尤其是长期陪伴）时，仓库会很快变大，同步也会变慢。数据量大时建议改用其他存储方式。'),
    syncText('测试结束或不再使用同步时，请到 GitHub 撤销令牌。'),
  ],
  invalidRepo:syncText('请填写 owner/repo 或完整的 GitHub 仓库链接。'),
  missingToken:syncText('请输入 GitHub 令牌。'),
  invalidToken:syncText('令牌里有空格、中文或不可见字符，请重新复制。'),
  initialize:syncText('将在仓库中创建 mizuki-sync/ 目录，其他文件保持原样。'),
  unbind:syncText('解绑后，本机的角色、对话和记忆档案全部保留。'),
  readOnly:syncText('同步已暂停，本机仍可继续编辑。如果你在 GitHub 网页上手动改过或删过仓库里的文件：到仓库的提交历史里撤回那次修改，再点「立即同步」。\n\n不确定的话：点「以远端为准重建」，可先核验远端，现有映射和本机内容都会保留。\n\n也可以先查看缺失清单核对仓库文件与本机副本。'),
  rebuild:syncText('本次只核验远端，不会把条目改为「仅本机」。本机内容和远端文件全部保留。'),
  issues:{MissingBoth:syncText('描述和正文均缺失'),MissingBody:syncText('缺少正文'),MissingDescriptor:syncText('缺少描述'),
    MissingBucket:syncText('整桶缺失'),InvalidPath:syncText('路径或文件类型异常'),BodyMismatch:syncText('正文 SHA 或大小不符'),
    TombstoneBody:syncText('墓碑残留正文'),SeqRollback:syncText('版本号回退'),SameSeqChanged:syncText('同版本描述变化'),
    InvalidObject:syncText('对象格式异常'),MissingParent:syncText('关联主卡缺失或无效'),UnknownAppearance:syncText('外貌身份无法确认')},
  states:{unbound:syncText('未绑定'),starting:syncText('启动中'),ready:syncText('就绪'),paused:syncText('暂停'),readonly:syncText('只读')},
  reasons:{
    MissingToken:syncText('请为当前仓库补录令牌。'),
    Unauthorized:syncText('请检查令牌是否已过期或撤销，然后更换令牌。'),
    Forbidden:syncText('请检查令牌是否允许访问这个仓库，并授予 Contents 读写权限。'),
    NotPrivate:syncText('请将仓库设为 Private 后再试。'),
    EmptyRepo:syncText('请先在 GitHub 为仓库添加 README，提交后再试。'),
    MissingDataset:syncText('请核对仓库；若这是用于同步的新仓库，请勾选「这是第一次用来同步的新仓库，帮我初始化同步目录」后再绑定。'),
    IdentityMismatch:syncText('请核对仓库及其默认分支，确认后重新绑定。'),
    UnknownFormat:syncText('请核对仓库是否是原来的同步仓库，并确认当前应用支持该数据格式。'),
    MissingDescriptor:syncText('请检查远端同步文件，可查看缺失清单。'),
    HistoryRewritten:syncText('分支历史已被改写，无法核对旧提交。请到 GitHub 核对提交历史。'),
    ForkedObject:syncText('请核对远端中发生冲突的同步内容，并查看缺失清单。'),
    RefRejected:syncText('请检查默认分支的写入权限和保护规则。'),
    NetworkError:syncText('网络连接异常，联网后可点「立即同步」重试。'),
    ServiceUnavailable:syncText('GitHub 服务暂时不可用，请稍后点「立即同步」重试。'),
    RateLimited:syncText('请在 GitHub 限流结束后重试。'),
    BindingUnavailable:syncText('请检查网络和仓库，刷新后重试。'),
    Unavailable:syncText('请检查仓库和默认分支是否仍可访问。'),
  },
};

function syncGithubSettingsReason(reason,retryAt) {
  if (reason==='RateLimited' && Number.isFinite(retryAt) && retryAt>Date.now()) {
    const time=typeof fmtTime==='function'?fmtTime(retryAt):new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(retryAt);
    return syncText('GitHub 限流，约 {time} 恢复',{time});
  }
  const reasons=syncGithubSettingsText.reasons;
  return Object.hasOwn(reasons,reason)?reasons[reason]:reasons.BindingUnavailable;
}

function syncGithubRepositoryInput(value) {
  const match=value.trim().match(/^(?:https:\/\/github\.com\/)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/?$/i);
  if (!match || match.slice(1).some(part=>part==='.'||part==='..')) return null;
  return {owner:match[1],repo:match[2]};
}

function syncGithubRenderBindForm(host,config,report) {
  const text=syncGithubSettingsText,form=wsEl(host,'form');
  let repository,create;
  if (!config) {
    const label=wsEl(form,'label',null,'field');
    wsEl(label,'span',syncText('仓库'));
    repository=wsEl(label,'input');
    repository.placeholder='owner/repo';
    repository.autocapitalize='none';
    repository.spellcheck=false;
  }
  const label=wsEl(form,'label',null,'field');
  wsEl(label,'span',config?syncText('新令牌'):syncText('令牌'));
  const password=wsEl(label,'input');
  password.type='password';
  password.autocomplete='off';
  password.spellcheck=false;
  if (!config) {
    const choice=wsEl(form,'label',null,'check');
    create=wsEl(choice,'input');
    create.type='checkbox';
    choice.append(syncText('这是第一次用来同步的新仓库，帮我初始化同步目录'));
    wsEl(form,'p',syncText('仓库里已有同步目录时会直接沿用，不会覆盖；仓库里其他文件不受影响。'),'help');
  }
  const invalid=/[^\x21-\x7e]/;
  password.onpaste=event=>{
    if (!invalid.test(event.clipboardData?.getData('text').trim()||'')) return;
    event.preventDefault();
    password.value='';
    report(text.invalidToken);
  };
  const actions=wsEl(form,'div',null,'actions');
  const submitLabel=config?syncText('保存新令牌'):syncText('绑定');
  const submit=wsEl(actions,'button',submitLabel,'primary');
  submit.type='submit';
  if (config) wsButton(actions,syncText('取消'),()=>{
    password.value='';
    host.hidden=true;
    report('');
  });
  form.onsubmit=event=>{
    event.preventDefault();
    if (submit.disabled) return;
    report('');
    const token=password.value.trim();
    password.value='';
    const target=config||syncGithubRepositoryInput(repository.value);
    if (!target) {report(text.invalidRepo);return;}
    if (!token) {report(text.missingToken);return;}
    if (invalid.test(token)) {report(text.invalidToken);return;}
    const initialize=!!create?.checked;
    return runUI(async()=>{
      let reloading=false;
      submit.disabled=true;
      if (!config) submit.textContent=syncText('绑定中…');
      try {
        if (initialize && !await siteConfirm(text.initialize,syncText('初始化 GitHub 同步'),syncText('初始化并绑定'))) return;
        await syncGithubBindV030({owner:target.owner,repo:target.repo,token,create:initialize});
        reloading=true;
      } catch (error) {
        report(syncGithubSettingsReason(error?.reason,error?.retryAt));
      } finally {
        if (!reloading) {
          submit.textContent=submitLabel;
          submit.disabled=false;
        }
      }
    });
  };
  return password;
}

async function syncGithubConfirmUnbind() {
  const answer=askChoice(syncText('解绑 GitHub 同步'),syncGithubSettingsText.unbind,[['cancel',syncText('取消')],['yes',syncText('解绑')]]);
  const actions=$('mzChoiceActions');
  const label=document.createElement('label');
  label.className='check';
  actions.before(label);
  const check=wsEl(label,'input');
  check.type='checkbox';
  check.checked=true;
  label.append(syncText('同时从这台设备删除令牌'));
  try {
    if ((await answer).value==='yes') await syncGithubUnbindV030({forgetToken:check.checked});
  } finally {label.remove();}
}

function syncGithubRefreshSettingsV035() {
  const status=mzMe?.github ? syncGithubStatusV030() : {state:'unbound'};
  const settings=document.querySelector('#wsNavItems [data-path=settings]');
  settings?.classList.toggle('sync-state-paused',status.state==='paused');
  settings?.classList.toggle('sync-state-readonly',status.state==='readonly');
  $('syncGithubSettings')?.refresh?.(status);
}
if (typeof window!=='undefined' && typeof window.addEventListener==='function') {
  for (const event of ['mizuki-sync-status','online','offline']) {
    window.addEventListener(event,syncGithubRefreshSettingsV035);
  }
}

function syncGithubRenderSettingsV030(host,renderPreferences) {
  host.hidden=false;
  const mounted=$('syncGithubSettings');
  if (mounted) {
    syncGithubRefreshSettingsV035();
    return;
  }
  const text=syncGithubSettingsText,config=syncGithubConfigV030();
  const heading=host.querySelector('h3');
  heading.textContent=text.title;
  const panel=document.createElement('div');
  panel.id='syncGithubSettings';
  heading.after(panel);
  const select=$('wsDefault'),setting=$('mzAutoPrivate');
  const preferences=[select.closest('label'),setting.closest('label')];
  for (const control of preferences) control.hidden=true;
  $('wsExport').hidden=$('mzSiteSettings').hidden=true;

  const feedback=wsEl(panel,'p','','bad');
  feedback.setAttribute('role','alert');
  const report=message=>{feedback.textContent=message;};
  if (!config) {
    wsEl(panel,'p',text.intro);
    const steps=wsEl(panel,'ol');
    for (const step of text.setup) wsEl(steps,'li',step);
    for (const note of text.notes) wsEl(panel,'p',note,'help');
    syncGithubRenderBindForm(panel,null,report);
    panel.append(feedback);
    return;
  }

  const repo=wsEl(panel,'p',config.owner+'/'+config.repo);
  repo.style.overflowWrap='anywhere';
  const status=wsEl(panel,'p');
  status.setAttribute('role','status');
  const notice=wsEl(panel,'p',text.readOnly,'bad sync-github-readonly-help');
  const actions=wsEl(panel,'div',null,'actions');
  const sync=wsButton(actions,syncText('立即同步'),()=>mzSync(),'primary');
  wsButton(actions,syncText('更换令牌'),()=>{
    if (replace.hidden) {
      report('');
      replace.hidden=false;
      password.focus();
    }
  });
  wsButton(actions,syncText('解绑'),async()=>{
    report('');
    try {await syncGithubConfirmUnbind();}
    catch {report(syncGithubSettingsReason());}
  },'danger');
  const rebuild=wsButton(actions,syncText('以远端为准重建'),async()=>{
    report('');
    if (!await siteConfirm(text.rebuild,syncText('以远端为准重建'),syncText('继续'))) return;
    if (!await siteConfirm(text.rebuild,syncText('再次确认重建'),syncText('确认重建'))) return;
    const result=await syncGithubRebuildV030(config);
    syncGithubRefreshSettingsV035();
    report(result.verified?syncText('已完成只读核验。恢复同步要等完整核对流程上线后才能使用，本机内容全部保留。'):
      syncGithubSettingsReason(result.reason,result.retryAt));
  },'danger');

  let controller=null, continuation=null;
  const results=wsEl(panel,'section');
  results.hidden=true;
  const summary=wsEl(results,'p');
  summary.setAttribute('aria-live','polite');
  const rows=wsEl(results,'ul');
  results.style.overflowWrap='anywhere';
  const inspect=wsButton(actions,syncText('查看缺失清单'),async()=>{
    if (controller) return;
    controller=new AbortController();
    inspect.disabled=true;
    cancel.disabled=false;
    cancel.hidden=false;
    results.hidden=false;
    summary.textContent=syncText('正在检查仓库结构…');
    rows.replaceChildren();
    try {
      const result=await syncGithubDiagnoseV035({signal:controller.signal,continuation});
      continuation=result.continuation;
      const count=syncText('已发现 {count} 项',{count:result.issues.length});
      summary.textContent=(result.complete?syncText('本次仓库结构检查完成，{summary}。仅核对当前结构及可验证的历史记录，未逐份下载正文。',{summary:count}):
        syncText('{summary}，尚未扫描完。{status}',{summary:count,status:result.cancelled?syncText('已取消。'):result.budgetReached?syncText('已达到本轮请求预算。'):
        syncGithubSettingsReason(result.reason,result.retryAt)}))+(result.head?syncText(' 快照 {sha}',{sha:result.head.slice(0,12)}):'');
      if (result.barrierReason==='HistoryRewritten' && result.reason!=='HistoryRewritten')
        summary.textContent+=' '+text.reasons.HistoryRewritten;
      for (const item of result.issues) {
        const label={cards:syncText('角色卡@@同步类别'),chats:syncText('聊天'),companion:syncText('陪伴档案')}[item.kind]||item.kind;
        const pending=item.copies.some(c=>c.subtype==='unverifiedChat');
        const copies=item.copies.filter(c=>c.subtype!=='unverifiedChat').map(c=>c.subtype==='appearance'?syncText('私人外貌 · {title}',{title:c.title}):c.title);
        wsEl(rows,'li',[label,item.id,item.detail,text.issues[item.reason]||item.reason,
          item.id?(copies.length?syncText('本机副本：{copies}',{copies:typeof tList==='function'?tList(copies):copies.join('、')}):pending?syncText('已有本机聊天映射，正文待核实'):syncText('未核实到完整本机副本')):''].filter(Boolean).join(' · '));
      }
    } catch (e) {
      continuation=null;
      summary.textContent=syncText('尚未扫描完。{status}',{status:syncGithubSettingsReason(e.reason,e.retryAt)});
    } finally {
      controller=null;
      cancel.hidden=true;
      inspect.disabled=false;
      inspect.textContent=continuation?syncText('继续检查'):syncText('重新检查缺失清单');
    }
  });
  const cancel=wsEl(actions,'button',syncText('取消检查'));
  cancel.type='button';
  cancel.onclick=()=>controller?.abort();
  cancel.hidden=true;

  const replace=wsEl(panel,'div');
  replace.hidden=true;
  const password=syncGithubRenderBindForm(replace,config,report);
  panel.append(feedback);
  let timer,prefsReady=false;
  function refreshButtons({state,reason,retryAt}=syncGithubStatusV030()) {
    const busy=loading || operationBusy;
    const retryable=state==='paused' && (['NetworkError','ServiceUnavailable','RefRejected'].includes(reason) ||
      (reason==='RateLimited' && retryAt<=Date.now()));
    sync.disabled=busy || (state!=='ready' && !retryable);
    inspect.disabled=busy || !!controller;
    cancel.disabled=!controller;
  }
  panel.refreshButtons=refreshButtons;
  function refresh({state,reason,retryAt}) {
    clearTimeout(timer);
    const wait=retryAt-Date.now();
    status.textContent=text.states[state]+(reason?' · '+syncGithubSettingsReason(reason,retryAt):'');
    for (const coloredState of ['ready','paused','readonly']) {
      status.classList.toggle('sync-state-'+coloredState,state===coloredState);
    }
    notice.hidden=rebuild.hidden=inspect.hidden=state!=='readonly';
    refreshButtons({state,reason,retryAt});
    if (state==='starting' || wait>0) timer=setTimeout(syncGithubRefreshSettingsV035,state==='starting'?200:wait+1);
    if (state!=='starting' && state!=='unbound' && !prefsReady) {
      if (!mzSyncStarted) {
        try {mzPrefs=JSON.parse(localStorage.getItem('mizuki.site.'+mzMe.email)||'{}')||{};}
        catch {mzPrefs={};}
      }
      renderPreferences();
      for (const control of preferences) control.hidden=false;
      prefsReady=true;
    }
    if (prefsReady) setting.checked=!!mzPrefs.autoPrivate;
  }
  panel.refresh=refresh;
  syncGithubRefreshSettingsV035();
}

// The shared settings sweep resets every control, including when runUI releases its lock.
const syncGithubPreviousUpdateButtons=updateButtons;
updateButtons=function(...args){
  const result=syncGithubPreviousUpdateButtons.apply(this,args);
  $('syncGithubSettings')?.refreshButtons?.();
  return result;
};

const syncGithubPreviousEnsureCard=mzEnsureCard;
mzEnsureCard=async function(id,options,...rest){
  if (mzMe?.github && options?.approvedPrivate && !mzCards.get(id)?.remoteId) {
    showToast(syncText('正在上传角色卡，第一次会慢一点'));
  }
  return syncGithubPreviousEnsureCard(id,options,...rest);
};
