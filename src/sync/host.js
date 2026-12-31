const syncText=typeof t==='function'?t:(key,values)=>key.split('@@',1)[0].replace(/\{(\w+)\}/g,(_,k)=>values[k]);
async function syncSerializeV030(path, payload) {
  const credentialError=typeof t==='function'?t:key=>key;
  if (payload === undefined) return undefined;
  // Catch credentials pasted into an otherwise legitimate chat or character field.
  const remembered = db ? (await db._all('secrets')).map(item=>item.value) : [];
  const keys = [...remembered,...liveKeys.values()].filter(Boolean);
  const archiveSettings=path.startsWith('/companion/')&&payload?.body?.settings;
  return JSON.stringify(payload,(k,v)=>{
    const archiveOnlySettings=k==='settings'&&v===archiveSettings&&mzCompanionSettingsSafe(v);
    if ((!archiveOnlySettings&&/^(api[_-]?key|authorization|credentials|secrets|profiles|settings)$/i.test(k)) ||
        (typeof v === 'string' && keys.some(key=>v.includes(key)))) {
      throw Object.assign(Error(credentialError('这份内容含本机连接凭据或设置，已停止上传。请检查后重试。')), {localValidation:true});
    }
    return v;
  });
}

function syncRedactV030(text) {
  return API.redact(text, keyFor());
}

function cloudSourceInScopeV030(source) {
  if (!source) return false;
  return mzMe?.github ? source.scope === mzMe.email : !source.scope;
}

// The host owns credential access. The binding receives only operations for its repository.
function syncGithubStorageV030(repoId) {
  const key = 'sync-cred:github:' + repoId;
  return {
    read:() => db.getSecret(key),
    save:value => db.setSecret(key,value),
    forget:() => db.deleteSecret(key),
    reconcile(update) {
      return new Promise((resolve,reject) => {
        const tx = db.db.transaction(['meta','characters'],'readwrite');
        let cause;
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(cause || tx.error || Error(syncText('本机关联保存失败。')));
        try { update(tx.objectStore('meta'),tx.objectStore('characters')); }
        catch (error) { cause = error; tx.abort(); }
      });
    }
  };
}
