/* Mizuki SmallPack v0.8 — native IndexedDB persistence. No third-party code. */
(() => {
  'use strict';
 const storeText=typeof t==='function'?t:(key,values)=>key.replace(/\{(\w+)\}/g,(_,k)=>values[k]);
  const DB_NAME = 'mizuki_smallpack_v06';
  const DB_VERSION = 2;
  const SNAPSHOT_LIMIT = 20;
  // 存储值与旧备份共用，只在显示时翻译。
  const untitledChat='未命名对话',trackerSnapshotReason='修改追踪器定义前',editSnapshotReason='修改前';
  const invalidSnapshotChat=()=>new Error(storeText('保存恢复点前需要有效的聊天 ID'));
  const archiveSnapshotReason=/*@if:site*/'云同步冲突'/*@else*/'自动恢复点'/*@endif*/;
  const now = () => new Date().toISOString();
  const uid = () => (globalThis.crypto?.randomUUID?.() || (Date.now().toString(36) + '_' + Math.random().toString(36).slice(2)));
  const clone = value => structuredClone(value);
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const request = req => new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error(storeText('读取本地数据失败')));
  });
  const transactionDone = tx => new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error(storeText('本地保存未完成；原有数据没有被覆盖')));
    tx.onerror = () => { /* onabort supplies the final transaction error. */ };
  });
  // Credentials belong only in the secrets store. This is deliberately applied
  // to settings, never to story text, character definitions or arbitrary lore.
  function withoutCredentials(value) {
    if (Array.isArray(value)) return value.map(withoutCredentials);
    if (!object(value)) return value;
    const result = Object.create(null);
    for (const [key, item] of Object.entries(value)) {
      if (/^(api[_-]?key|key|authorization|access[_-]?token|bearer[_-]?token|password|secret|secrets|credentials)$/i.test(key)) continue;
      result[key] = /^rememberKey$/i.test(key) ? false : withoutCredentials(item);
    }
    return result;
  }
  function settingsForStorage(value) {
    if (!object(value)) throw new Error(storeText('设置格式不正确，请先导出备份再重新导入'));
    const result = clone(value);
    function remove(obj) {
      if (!obj || typeof obj !== 'object') return;
      for (const key of Object.keys(obj)) {
        if (/^(api[_-]?key|key|authorization|access[_-]?token|bearer[_-]?token|password|secret|secrets|credentials)$/i.test(key)) delete obj[key];
        else remove(obj[key]);
      }
    }
    remove(result);
    return result;
  }
  function normalizeChat(input, defaultCharacterId) {
    if (!object(input) || !Array.isArray(input.messages)) throw new Error(storeText('聊天记录格式不完整，已停止导入；原文件和旧记录仍然保留'));
    const chat = clone(input);
    if (chat.id !== undefined && (typeof chat.id !== 'string' || !chat.id)) throw new Error(storeText('聊天 ID 不正确，已停止导入以保护旧记录'));
    chat.id ||= uid();
    if (!chat.characterId && defaultCharacterId) chat.characterId = defaultCharacterId;
    chat.createdAt ||= now();
    chat.updatedAt ||= chat.createdAt;
    const ids = new Set();
    chat.messages = chat.messages.map(inputMessage => {
      if (!object(inputMessage) || typeof inputMessage.role !== 'string' || typeof inputMessage.content !== 'string') {
        throw new Error(storeText('发现不完整的消息，已停止导入；请保留原始备份，不要清空浏览器数据'));
      }
      const message = clone(inputMessage);
      if (message.id !== undefined && (typeof message.id !== 'string' || !message.id)) throw new Error(storeText('消息 ID 不正确，已停止导入'));
      message.id ||= uid();
      if (ids.has(message.id)) throw new Error(storeText('同一聊天里存在重复消息 ID，已停止导入以保护记忆检查点'));
      ids.add(message.id);
      return message;
    });
    return chat;
  }
  function normalizeCharacter(input) {
    if (!object(input) || typeof input.id !== 'string' || !input.id) throw new Error(storeText('角色缺少有效 ID，无法保存'));
    return clone(input);
  }
  // Restore allocates fresh IDs. A role merge uses the same mapping but may
  // collapse two references. Keep the first slot and the original speaker names.
  function remapGroup(record, ids) {
    const group=record.group;
    if(!group)return;
    const map=id=>ids[id]||id;
    const remap=rows=>{
      const seen=new Set();
      return rows.filter(row=>{
        row.roleId=map(row.roleId);
        if(seen.has(row.roleId))return false;
        seen.add(row.roleId);return true;
      });
    };
    if(record.mode==='group'){
      group.hostId=map(group.hostId);
      group.members=remap(group.members);
      group.speakOrder=[...new Set(group.speakOrder.map(map))];
    }else{
      group.roster=remap(group.roster);
      for(const m of record.messages)for(const reply of [m,...(m.replyVersions||[])])
        if(reply.speakerId)reply.speakerId=map(reply.speakerId);
    }
  }
  function metadata(chat) {
    let pending = false, completedRounds = 0;
    for (const message of chat.messages) {
      if (message.role === 'user') pending = true;
      else if (message.role === 'assistant' && message.kind !== 'greeting' && !message.partial && pending) { completedRounds++; pending = false; }
    }
    return {
      id: chat.id, characterId: chat.characterId || null,
      title: chat.title || untitledChat, language: chat.language || 'zh',
      ...(chat.titleSet ? {titleSet:true} : {}),
      ...(chat.group ? {group:true} : {}),
      ...(chat.plain ? {plain:true,plainPinned:!!chat.plainPinned} : {}),
      createdAt: chat.createdAt, updatedAt: chat.updatedAt,
      messageCount: chat.messages.length, completedRounds,
      preview: previewOf(chat), lastAt: chat.plain ? chat.messages.at(-1)?.createdAt || chat.createdAt : lastActivity(chat),
      ...(chat.companion ? {companion:true,companionKind:['work','mixed'].includes(chat.companion.kind)?chat.companion.kind:'companion'} : {}), ...(chat.sourceTranscript ? {sourceTranscript:true} : {}),
      archivedAt: chat.archivedAt || null, deleted: !!chat.archivedAt,
      forkedFrom: chat.forkedFrom ? clone(chat.forkedFrom) : null
    };
  }
  function lastMessage(chat) {
    for (let i = chat.messages.length - 1; i >= 0; i--) { const m = chat.messages[i]; if (m && typeof m.content === 'string' && m.content.trim()) return m; }
    return null;
  }
  function previewOf(chat) {
    const m = lastMessage(chat); if (!m) return '';
    const text = m.content.replace(/<!--[\s\S]*?(?:-->|$)/g, ' ').replace(/<[^>]{0,400}>/g, ' ').replace(/[*_~`#>＊]+/g, '').replace(/\s+/g, ' ').trim();
    return (m.role === 'user' ? '你：' : '') + Array.from(text).slice(0, 60).join('');
  }
  function lastActivity(chat) { const m = lastMessage(chat), a = String((m && (m.continuedAt || m.editedAt || m.createdAt)) || chat.updatedAt || ''), b = String(chat.createdAt || ''); return a > b ? a : b; }
  function writeChat(tx, chat) {
    tx.objectStore('chats').put(chat);
    tx.objectStore('chatIndex').put(metadata(chat));
  }
  async function fingerprint(raw) {
    if (globalThis.crypto?.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
      return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    }
    // Used only for an advisory "legacy file changed" notice, never as an ID
    // or as permission to discard data. The full original remains untouched.
    let hash = 2166136261;
    for (let i = 0; i < raw.length; i++) hash = Math.imul(hash ^ raw.charCodeAt(i), 16777619);
    return 'fallback-' + raw.length + '-' + (hash >>> 0).toString(16);
  }
  class MizukiStore {
    constructor(db, options = {}) {
      this.db = db; this.closed = false;
      // v0.30.1: once another page has taken over the single-writer lock, this page must not write.
      // Every readwrite transaction on this connection passes through here, including the ones
      // other modules open directly on store.db.
      const openTransaction = db.transaction.bind(db);
      db.transaction = (stores, mode, ...rest) => {
        if (mode === 'readwrite' && MizukiStore.writeLockLost) throw new Error(storeText('这一页的记录已被另一页接管，这次改动没有保存。请到接管的那一页继续。'));
        return openTransaction(stores, mode, ...rest);
      };
      this.onVersionChange = options.onVersionChange || null;
      db.onversionchange = event => {
        this.close();
        if (typeof this.onVersionChange === 'function') this.onVersionChange(event);
      };
    }
    static async open(options = {}) {
      if (!globalThis.indexedDB) throw new Error(storeText('这个浏览器不能使用本地数据库，请用普通模式的 Edge 或 Chrome 打开'));
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(options.name || DB_NAME, DB_VERSION);
        let blocked = false;
        req.onupgradeneeded = event => {
          const db = req.result;
          if (event.oldVersion === 0) {
            for (const [name, keyPath] of [['meta','key'],['chatIndex','id'],['chats','id'],['characters','id'],['secrets','key'],['snapshots','id']]) {
              db.createObjectStore(name, { keyPath });
            }
            req.transaction.objectStore('snapshots').createIndex('chatId', 'chatId', { unique: false });
          }
          db.createObjectStore('roleAssets', { keyPath: 'roleId' });
          db.createObjectStore('assetBlobs', { keyPath: 'hash' });
        };
        req.onerror = () => reject(req.error || new Error(storeText('无法打开本地数据库，请关闭隐私模式后重试')));
        req.onblocked = () => { blocked = true; reject(new DOMException(storeText('另一页正在使用旧版数据库。请关闭其他 SlothTale 页面，再刷新本页。'),'UpgradeBlockedError')); };
        req.onsuccess = () => {
          if (blocked) { req.result.close(); return; }
          req.result.onversionchange = () => req.result.close();
          resolve(req.result);
        };
      });
      return new MizukiStore(db, options);
    }
    close() { this.closed = true; this.db.close(); }
    async _read(storeName, key) {
      const tx = this.db.transaction(storeName, 'readonly');
      const done = transactionDone(tx);
      const [value] = await Promise.all([request(tx.objectStore(storeName).get(key)), done]);
      return value;
    }
    async _all(storeName) {
      const tx = this.db.transaction(storeName, 'readonly');
      const done = transactionDone(tx);
      const [value] = await Promise.all([request(tx.objectStore(storeName).getAll()), done]);
      return value;
    }
    async _put(storeName, value) {
      const tx = this.db.transaction(storeName, 'readwrite');
      const done = transactionDone(tx);
      tx.objectStore(storeName).put(value);
      await done;
    }
    async getMeta(key) { return (await this._read('meta', key))?.value; }
    getRoleAssets(roleId) { return this._read('roleAssets', roleId); }
    getAssetBlob(hash) { return this._read('assetBlobs', hash); }
    _addAssetBlob(store, blob) {
      const exists = store.getKey(blob.hash);
      exists.onsuccess = () => {
        if (exists.result === undefined) store.add({ schema: 1, createdAt: now(), ...blob });
      };
    }
    async putAssetBlob(blob) {
      const tx = this.db.transaction('assetBlobs', 'readwrite'), done = transactionDone(tx);
      this._addAssetBlob(tx.objectStore('assetBlobs'), blob);
      await done;
    }
    async putAssetThumbnail(hash, data) {
      const tx = this.db.transaction('assetBlobs', 'readwrite'), store = tx.objectStore('assetBlobs');
      const done = transactionDone(tx), original = store.getKey(hash);
      // The role may have been deleted while the browser decoded the image.
      original.onsuccess = () => {
        if (original.result !== undefined) store.put({ hash: 'thumb:' + hash, data });
      };
      await done;
    }
    async putRoleAssets(directory, upload) {
      const row = { ...directory, schema: 1, updatedAt: now() };
      if (upload) {
        // Publish the original and its reference together, including on quota failure.
        const tx = this.db.transaction(['roleAssets', 'assetBlobs'], 'readwrite');
        const done = transactionDone(tx);
        this._addAssetBlob(tx.objectStore('assetBlobs'), upload);
        tx.objectStore('roleAssets').put(row);
        await done;
      } else await this._put('roleAssets', row);
      globalThis.RoleAssets?.release(directory.roleId);
      await this.deleteUnreferencedAssetBlobs();
    }
    async copyRoleAssets(from, roleId) {
      const directory = await this.getRoleAssets(from);
      if (directory) await this.putRoleAssets({ ...directory, roleId });
    }
    async deleteUnreferencedAssetBlobs() {
      // Scan and delete in the same transaction. Never read the image bodies.
      const tx = this.db.transaction(['roleAssets', 'assetBlobs'], 'readwrite');
      const done = transactionDone(tx), blobs = tx.objectStore('assetBlobs');
      const directories = tx.objectStore('roleAssets').getAll(), keys = blobs.getAllKeys();
      keys.onsuccess = () => {
        const used = new Set();
        for (const directory of directories.result) {
          for (const item of directory.items) if (item.hash) used.add(item.hash);
        }
        for (const hash of keys.result) if (!used.has(hash.replace(/^thumb:/, ''))) blobs.delete(hash);
      };
      await done;
    }
    async setMeta(key, value) { await this._put('meta', { key, value: clone(value) }); }
    // The callback is synchronous: outbound hashing and all network IO happen outside IDB.
    async changeRoleLifecycleV035(id, action, expected, binding, check){
      const tx=this.db.transaction(['characters','meta'],'readwrite'),done=transactionDone(tx);
      const roles=tx.objectStore('characters'),meta=tx.objectStore('meta'),key='role-lifecycle:v035:'+id;
      try{
        const [role,prior,links]=await Promise.all([request(roles.get(id)),request(meta.get(key)),binding(meta,id)]);
        const old=prior?.value;
        if(!role||role.roleArchived!==expected.archived||(old?.token||null)!==expected.token)
          throw Error(storeText('角色状态已改变，请重新打开。'));
        check();
        if(action==='archive'&&!role.roleArchived){
          const bindings=[...links];
          if(old?.state==='restore-check')for(const prior of old.bindings){
            if(!bindings.some(current=>Object.keys(prior).length===Object.keys(current).length&&
               Object.keys(prior).every(k=>Object.hasOwn(current,k)&&current[k]===prior[k])))bindings.push(prior);
          }
          const token=uid(),record={schema:1,localId:id,state:'archived-local',token,bindings};
          role.roleArchived=token;roles.put(role);meta.put({key,value:record});
          await done;
          globalThis.RoleAssets?.release(id);
          return record;
        }
        if(action!=='restore'||!role.roleArchived)throw Error(storeText('角色已由另一入口处理。'));
        const record={schema:1,localId:id,state:'restore-check',token:uid(),bindings:old?.bindings??links};
        delete role.roleArchived;roles.put(role);
        if(record.bindings.length)meta.put({key,value:record});else meta.delete(key);
        await done;return record;
      }catch(error){try{tx.abort();}catch{}await done.catch(()=>{});throw error;}
    }
    async updateCardAssociation(id,key,apply,barrierKey=null,updateSource=null,lifecycle=null) {
      const tx=this.db.transaction(['characters','meta'],'readwrite'),done=transactionDone(tx);
      const meta=tx.objectStore('meta');
      try {
        const related=lifecycle?.related;
        const [role,link,barrier,life,journal,other]=await Promise.all([
          request(tx.objectStore('characters').get(id)),request(meta.get(key)),
          barrierKey ? request(meta.get(barrierKey)) : null,
            request(meta.get('role-lifecycle:v035:'+id)),lifecycle?.journal?request(meta.get(lifecycle.journal)):null,
          related?request(meta.get(related.key)):null
        ]);
        lifecycle?.check(life?.value,journal?.value);
          const next=apply(role||null,link?.value||{},barrier?.value);
        if(related&&other&&related.update(other.value))meta.put(other);
        if(lifecycle?.finish)meta.delete('role-lifecycle:v035:'+id);
        if(next!==undefined){
          meta.put({key,value:next});
          if(updateSource&&role&&updateSource(role,next))tx.objectStore('characters').put(role);
        }
        await done;
        return next??link?.value;
      } catch(error) {
        try{tx.abort();}catch{}
        await done.catch(()=>{});
        throw error;
      }
    }
    async getSettings() { return (await this.getMeta('settings')) || null; }
    async putSettings(settings) { await this.setMeta('settings', settingsForStorage(settings)); }
    async getSecret(key) { return (await this._read('secrets', key))?.value || ''; }
    async setSecret(key, value) {
      if (typeof value !== 'string') throw new Error(storeText('API Key 格式不正确'));
      if (!value) return this.deleteSecret(key);
      await this._put('secrets', { key, value });
    }
    async deleteSecret(key) {
      const tx = this.db.transaction('secrets', 'readwrite'), done = transactionDone(tx);
      tx.objectStore('secrets').delete(key); await done;
    }
    async listChats({ includeDeleted = false, characterId } = {}) {
      const values = await this._all('chatIndex');
      return values.filter(chat => (includeDeleted || !chat.archivedAt) && (!characterId || chat.characterId === characterId))
        .sort((a,b) => String(b.lastAt || b.updatedAt || '').localeCompare(String(a.lastAt || a.updatedAt || '')));
    }
    async reindexIfNeeded() {
      const index = await this._all('chatIndex');
      if (!index.some(record => !('preview' in record))) return 0;
      const chats = await this._all('chats');
      const tx = this.db.transaction('chatIndex', 'readwrite'), done = transactionDone(tx);
      for (const chat of chats) tx.objectStore('chatIndex').put(metadata(chat));
      await done; return chats.length;
    }
    async getChat(id) { return (await this._read('chats', id)) || null; }
    async putChat(chat) { return (await this.putChats([chat]))[0]; }
    async putChats(chats) {
      const normalized = chats.map(chat => normalizeChat(chat));
      if (new Set(normalized.map(chat => chat.id)).size !== normalized.length) throw new Error(storeText('一次保存包含重复聊天 ID，已停止以防覆盖'));
      const tx = this.db.transaction(['chats','chatIndex'], 'readwrite'), done = transactionDone(tx);
      try { normalized.forEach(chat => writeChat(tx, chat)); }
      catch (error) { try {tx.abort();} catch {} await done.catch(()=>{}); throw error; }
      await done;
      return normalized.map(chat => metadata(chat));
    }
    async commitPhoto(chat,key,date){
      const normalized=chat?normalizeChat(chat):null;
      const tx=this.db.transaction(normalized?['chats','chatIndex','meta']:['meta'],'readwrite');
      const done=transactionDone(tx),meta=tx.objectStore('meta');
      const previous=(await request(meta.get(key)))?.value;
      const value={date,count:(previous?.date===date?previous.count:0)+1};
      if(normalized)writeChat(tx,normalized);
      meta.put({key,value});
      await done;
      return value;
    }
    async discardUnsentAttachmentChat(id, previousId, previousCharacterId, restoreSelection=true) {
      const tx=this.db.transaction(['chats','chatIndex','meta'],'readwrite'), done=transactionDone(tx);
      tx.objectStore('chats').delete(id);tx.objectStore('chatIndex').delete(id);
      const meta=tx.objectStore('meta');
      if(restoreSelection){meta.put({key:'activeId',value:previousId});meta.put({key:'activeCharacterId',value:previousCharacterId});}
      await done;
    }
    async commitRoleMergeV028(before,after,manifestKey,manifest,journalKey,journal){
      const normalized=after.map(chat=>normalizeChat(chat));
      const tx=this.db.transaction(['chats','chatIndex','meta','characters'],'readwrite'),done=transactionDone(tx);
      let error;
      try{
        const checks=before.map(chat=>request(tx.objectStore('chats').get(chat.id)));
        const originals=await Promise.all(checks);
        if(originals.some((chat,i)=>JSON.stringify(chat)!==JSON.stringify(before[i])))throw new Error(storeText('对话刚在其他页面被修改，请刷新后重试。'));
        const roles=tx.objectStore('characters'),ids=Object.create(null);
        ids[journal.sourceId]=journal.targetId;
        for(const role of await request(roles.getAll())){
          if(role.mode!=='group'||!role.group.members.some(m=>m.roleId===journal.sourceId))continue;
          remapGroup(role,ids);roles.put(role);
          const index=await request(tx.objectStore('chatIndex').getAll());
          for(const row of index.filter(item=>item.characterId===role.id)){
            const chat=await request(tx.objectStore('chats').get(row.id));
            remapGroup(chat,ids);writeChat(tx,chat);
          }
        }
        for(const chat of normalized)writeChat(tx,chat);
        if(manifestKey)tx.objectStore('meta').put({key:manifestKey,value:manifest});
        tx.objectStore('meta').put({key:journalKey,value:journal});
      }catch(e){error=e;tx.abort();}
      await done.catch(e=>{error??=e;});if(error)throw error;
    }
    async saveCloudChanges(key, manifest, chats) {
      const normalized = chats.map(chat => normalizeChat(chat));
      const tx = this.db.transaction(['chats','chatIndex','meta'], 'readwrite');
      const done = transactionDone(tx);
      try {
        for (const chat of normalized) writeChat(tx, chat);
        tx.objectStore('meta').put({key, value: manifest});
      } catch (error) { tx.abort(); await done.catch(()=>{}); throw error; }
      await done;
    }
    async archiveChat(id) {
      const chat = await this.getChat(id);
      if (!chat) throw new Error(storeText('没有找到这段聊天，请刷新列表'));
      chat.archivedAt = now(); chat.updatedAt = now();
      await this.putChat(chat); return chat;
    }
    async restoreChat(id) {
      const chat = await this.getChat(id);
      if (!chat) throw new Error(storeText('没有找到可恢复的聊天，请检查备份文件'));
      delete chat.archivedAt; chat.updatedAt = now();
      await this.putChat(chat); return chat;
    }
    async putRoleVersion(character,key,history,source='role-version') {
      return this._writeCharacterV028(character.id,()=>clone(character),{source,historyKey:key,history,create:true});
    }
    async _writeCharacterV028(id,apply,{source='character-update',historyKey=null,history,create=false,restoreAppearance=false,receipt,appearanceFields,validate,restoreOriginals}={}) {
      if(receipt){
        if(typeof historyKey!=='string'||!historyKey||[receipt.key,receipt.originals?.key].includes(historyKey))throw Error(storeText('接收事务的版本键无效'));
        const tx=this.db.transaction(['characters','meta'],'readwrite'),done=transactionDone(tx);
        const roles=tx.objectStore('characters'),meta=tx.objectStore('meta');
        const record=roles.get(id),ledger=meta.get(historyKey),link=receipt.key?meta.get(receipt.key):null;
        const raw=receipt.originals?meta.get(receipt.originals.key):null;
        const barrier=receipt.barrierKey?meta.get(receipt.barrierKey):null;
        const life=receipt.lifecycle?meta.get('role-lifecycle:v035:'+id):null;
        const journal=receipt.lifecycle?.journal?meta.get(receipt.lifecycle.journal):null;
        let pending=2+Number(!!life)+Number(!!journal)+Number(!!link)+Number(!!raw)+Number(!!barrier),result,log,error;
        const commit=()=>{
          if(--pending)return;
          try{
            const before=record.result||null,entries=ledger.result?.value||[],association=link?.result?.value;
            receipt.lifecycle?.check(life?.result?.value,journal?.result?.value);
            receipt.checkBarrier?.(barrier?.result?.value);
            if(barrier?.result&&barrier.result.value?.phase!=='ready')throw Error(storeText('数据集处于只读状态。'));
            if(raw&&!receipt.originals.check(raw.result?.value))throw Error(storeText('原件材料已改变，请重新核对'));
            const candidate=apply(clone(before),clone(association));
            if(!candidate||candidate.id!==id)throw Error(storeText('接收目标已改变，请重新核对'));
            result=normalizeCharacter(candidate);
            const guard=globalThis.MizukiAppearanceGuardV028,attempt=clone(result);
            const blocked=guard.protect(before,result,source,{restoreAppearance,appearanceFields});
            log=guard.entry(before,attempt,result,source,blocked);
            const next=receipt.history(before,result,entries);
            if(next)meta.put({key:historyKey,value:next});
            validate?.(before,result);
            roles.put(result);
            if(link)meta.put({key:receipt.key,value:receipt.link(association,result,blocked)});
            if(raw)meta.put({key:receipt.originals.key,value:receipt.originals.value});
            guard.append(tx,log);
          }catch(e){error=e;try{tx.abort();}catch{}}
        };
        record.onsuccess=ledger.onsuccess=commit;if(link)link.onsuccess=commit;if(raw)raw.onsuccess=commit;if(barrier)barrier.onsuccess=commit;if(life)life.onsuccess=commit;if(journal)journal.onsuccess=commit;
        try{await done;}catch(e){throw error||e;}
        globalThis.MizukiAppearanceGuardV028.notify(log);return result;
      }
      const tx=this.db.transaction(['characters','meta'],'readwrite'),done=transactionDone(tx);
      const store=tx.objectStore('characters'),record=store.get(id);
      const ledger=historyKey?tx.objectStore('meta').get(historyKey):null;
      const rawKey='role-originals:'+id;
      const raw=(ledger&&validate)||restoreOriginals?tx.objectStore('meta').get(rawKey):null;
      let result,error,ready=0,log;
      const write=()=>{
        if(++ready!==1+Number(!!ledger)+Number(!!raw)||(!record.result&&!create))return;
        try{
          const before=record.result?clone(record.result):null;
          result=record.result||{id};
          const stored=raw?.result?.value;
          if(restoreOriginals&&!restoreOriginals.check(stored))throw Error(storeText('原件材料已改变，请重新打开预览'));
          const change=apply(result,ledger?.result?.value,stored);
          if(change===false)return;
          if(create)result=change;
          const attempt=clone(result),guard=globalThis.MizukiAppearanceGuardV028;
          const blocked=guard.protect(before,result,source,{restoreAppearance,appearanceFields});
          result=normalizeCharacter(result);validate?.(before,result);store.put(result);
          if(restoreOriginals)tx.objectStore('meta').put({key:rawKey,value:restoreOriginals.value});
          log=guard.entry(before,attempt,result,source,blocked);guard.append(tx,log);
          if(ledger){
            const entries=history===undefined?change:history;
            if(Array.isArray(entries)&&entries.length&&entries.at(-1)?.card){
              const last=entries.at(-1).card;
              if(last.fieldSchema===1){
                delete last.photoReferenceStamp;
                // The caller already projected the accepted fields. Reflect only guard corrections.
                for(const field of blocked){last.photoAppearance??={};last.photoAppearance[field]=clone(result.photoAppearance[field]);}
              }else for(const field of ['photoAppearance','photoReferenceStamp'])if(Object.hasOwn(result,field))last[field]=clone(result[field]);
            }
            tx.objectStore('meta').put({key:historyKey,value:entries});
          }
        }catch(e){error=e;try{tx.abort();}catch{}}
      };
      record.onsuccess=write;if(ledger)ledger.onsuccess=write;if(raw)raw.onsuccess=write;
      try{await done;}catch(e){throw error||e;}
      globalThis.MizukiAppearanceGuardV028.notify(log);
      return result||null;
    }
    // Only the named role, its history/archive and the tracker's one affected chat.
    async commitRoleEdit(plan, applyRole, validate, equal) {
      const {id, archive, tracker}=plan;
      if(typeof id!=='string'||!id||typeof applyRole!=='function'||typeof validate!=='function'||typeof equal!=='function')throw Error(storeText('无效的角色提交计划'));
      const chatId=tracker?.chat?.id;
      if(tracker&&(!tracker.backup||!tracker.beforeRole||tracker.beforeRole.id!==id||
        (tracker.chat&&(tracker.chat.characterId!==id||tracker.beforeChat?.id!==chatId||tracker.beforeChat.characterId!==id))))
        throw Error(storeText('追踪器恢复点与当前角色不匹配'));
      const stores=chatId?['characters','meta','chats','chatIndex','snapshots']:['characters','meta'];
      const tx=this.db.transaction(stores,'readwrite'),done=transactionDone(tx);
      const roles=tx.objectStore('characters'),meta=tx.objectStore('meta');
      const historyKey='role-history:'+id,archiveKey='companion:'+id;
      const reads={role:roles.get(id),history:meta.get(historyKey),originals:meta.get('role-originals:'+id)};
      if(archive)reads.archive=meta.get(archiveKey);
      if(chatId){
        reads.chat=tx.objectStore('chats').get(chatId);
        reads.snapshots=tx.objectStore('snapshots').index('chatId').getAll(chatId);
      }
      let pending=Object.keys(reads).length,result,error,log;
      const finish=()=>{
        if(--pending)return;
        try{
          const before=reads.role.result;
          if(!before||before.roleArchived)throw Error(storeText('角色已移除或归档，请重新核对'));
          if(archive&&(before.mode!=='companion'||(Object.hasOwn(archive,'exists')&&!!reads.archive.result!==archive.exists)||!equal(reads.archive.result?.value,archive.before)))
            throw Error(storeText('手工档案已改变，请重新预览'));
          if(tracker&&(before.mode==='companion'||!equal(before,tracker.beforeRole)||
              (chatId&&(!reads.chat.result||!equal(reads.chat.result,tracker.beforeChat)))))
            throw Error(storeText('追踪器或关联聊天已改变，请重建恢复点'));
          const change=applyRole(clone(before),reads.history.result?.value||[],reads.originals.result?.value);
          result=before;
          if(change){
            const candidate=normalizeCharacter(change.role);
            if(candidate.id!==id||(change.history!==null&&!Array.isArray(change.history)))throw Error(storeText('角色版本计划无效'));
            const guard=globalThis.MizukiAppearanceGuardV028,attempt=clone(candidate);
            const blocked=guard.protect(before,candidate,'role-edit',{appearanceFields:change.appearanceFields});
            if(blocked.length)throw Error(storeText('外貌变更需要重新核对'));
            validate(before,candidate);
            roles.put(candidate);if(change.history!==null)meta.put({key:historyKey,value:change.history});
            log=guard.entry(before,attempt,candidate,'role-edit',blocked);guard.append(tx,log);
            result=candidate;
          }
          if(archive)meta.put({key:archiveKey,value:archive.value});
          if(tracker){
            if(!change)throw Error(storeText('缺少追踪器角色版本'));
            meta.put({key:'beforeTrackerDefinitionChange',value:{at:plan.at,characterId:id,backup:tracker.backup}});
            if(chatId){
              const snapshots=tx.objectStore('snapshots'),rows=reads.snapshots.result;
              rows.sort((a,b)=>(b.sequence||0)-(a.sequence||0)||b.createdAt.localeCompare(a.createdAt));
              for(const row of rows.slice(SNAPSHOT_LIMIT-1))snapshots.delete(row.id);
              snapshots.put({id:tracker.snapshotId,chatId,reason:trackerSnapshotReason,createdAt:plan.at,
                sequence:(rows[0]?.sequence||0)+1,chat:reads.chat.result});
              writeChat(tx,normalizeChat(tracker.chat));
            }
          }
        }catch(e){error=e;try{tx.abort();}catch{}}
      };
      for(const req of Object.values(reads))req.onsuccess=finish;
      try{await done;}catch(e){throw error||e;}
      return result;
    }

    async updateCharacter(id,apply,historyKey=null,source='character-update',options={}) {
      return this._writeCharacterV028(id,apply,{...options,historyKey,source});
    }
    async putCharacter(character,source='character-put',options={}) {
      const saved=await this._writeCharacterV028(character.id,()=>clone(character),{...options,source,create:true});
      if(saved&&!Object.isFrozen(character))Object.assign(character,saved);return saved;
    }
    async getCharacter(id) { return (await this._read('characters', id)) || null; }
    async listCharacters() { return this._all('characters'); }
    async updateCompanionArchive(key, initial, apply, chat) {
      const stores = chat ? ['meta','chats','chatIndex'] : ['meta'];
      const tx=this.db.transaction(stores,'readwrite'), store=tx.objectStore('meta'), done=transactionDone(tx);
      let result,error;
      const request=store.get(key);
      request.onsuccess=()=>{
        try {
          const archive={...initial,...request.result?.value};
          result=apply(archive);
          if(chat)writeChat(tx,normalizeChat(chat));
          store.put({key,value:archive});
        } catch(e) {error=e;tx.abort();}
      };
      try{await done;}catch(e){throw error||e;}
      return result;
    }
    async applyImportedDraft({ character, chat, source, sources = source ? [source] : [], archive, updateCharacter, workshopNew, importJobPolicy = 'legacy-consume' }) {
      const normalizedCharacter = normalizeCharacter(character);
      if (!['legacy-consume','preserve'].includes(importJobPolicy)) throw Error(storeText('导入策略无效'));
      if (workshopNew) {
        const {operationId,artifactHash,confirmedPlanHash,initialHistory}=workshopNew;
        if (importJobPolicy!=='preserve' || updateCharacter || sources.length || chat ||
            !/^[a-zA-Z0-9_-]{1,128}$/.test(operationId) ||
            ![artifactHash,confirmedPlanHash].every(h=>typeof h==='string' && /^[a-f0-9]{64}$/.test(h)) ||
            typeof initialHistory!=='function') throw Error(storeText('新建计划无效'));
        const id=normalizedCharacter.id, key='workshop-import:v1:'+operationId;
        const tx=this.db.transaction(['characters','meta'],'readwrite'), done=transactionDone(tx);
        const roles=tx.objectStore('characters'), meta=tx.objectStore('meta');
        let result=normalizedCharacter, cause;
        function stop(error){cause=error;try{tx.abort();}catch{}}
        try {
          const receipt=meta.get(key);
          receipt.onsuccess=()=>{
            try {
              if(receipt.result){
                const prior=receipt.result.value;
                if(prior.id!==id || prior.artifactHash!==artifactHash || prior.confirmedPlanHash!==confirmedPlanHash)
                  throw Error(storeText('此操作已绑定其他计划，请重新预览'));
                const found=roles.get(id);
                found.onsuccess=()=>{if(found.result)result=found.result;else stop(Error(storeText('导入收据对应角色已不存在')));};
                return;
              }
              const guard=globalThis.MizukiAppearanceGuardV028;
              const blocked=guard.protect(null,result,'workshop-import');
              guard.append(tx,guard.entry(null,result,result,'workshop-import',blocked));
              roles.add(result);
              meta.add({key:'role-history:'+id,value:initialHistory(result)});
              if(archive)meta.add({key:'companion:'+id,value:archive});
              meta.add({key,value:{operationId,id,artifactHash,confirmedPlanHash}});
            } catch(error){stop(error);}
          };
        } catch(error){stop(error);}
        try {await done;} catch(error){throw cause||error;}
        return result;
      }
      const normalizedChat = chat ? normalizeChat(chat, normalizedCharacter.id) : null;
      if (normalizedChat && normalizedChat.characterId !== normalizedCharacter.id) throw new Error(storeText('草稿对应的角色和聊天不一致，已停止保存；请重新选择当前角色的聊天'));
      const tx = this.db.transaction(['characters','chats','chatIndex','meta'], 'readwrite'), done = transactionDone(tx);
      let normalizedRole=normalizedCharacter,applyError;
      try {
        const roles=tx.objectStore('characters');
        if(updateCharacter){
          const get=roles.get(normalizedCharacter.id);
          get.onsuccess=()=>{
            if(!get.result){tx.abort();return;}
            try{const before=clone(get.result);normalizedRole=updateCharacter(get.result);const attempt=clone(normalizedRole),guard=globalThis.MizukiAppearanceGuardV028,blocked=guard.protect(before,normalizedRole,'draft-import');guard.append(tx,guard.entry(before,attempt,normalizedRole,'draft-import',blocked));roles.put(normalizeCharacter(normalizedRole));}catch(error){applyError=error;tx.abort();}
          };
        }else{roles.add(normalizedCharacter);const guard=globalThis.MizukiAppearanceGuardV028;guard.append(tx,guard.entry(null,normalizedCharacter,normalizedCharacter,'draft-import'));}
        for (const transcript of sources) writeChat(tx, normalizeChat(transcript, normalizedCharacter.id));
        if (archive) tx.objectStore('meta').put({key:'companion:' + normalizedCharacter.id,value:archive});
        if (importJobPolicy==='legacy-consume' && (sources.length || archive)) tx.objectStore('meta').delete('importJob');
        if (normalizedChat) writeChat(tx, normalizedChat);
      } catch (error) { try { tx.abort(); } catch {} await done.catch(() => {}); throw error; }
      try{await done;}catch(error){throw applyError||error;}
      return normalizedRole;
    }
    async saveCompanionSnapshot(characterId,archive,reason=archiveSnapshotReason) {
      const record={id:uid(),kind:'companion',characterId,chatId:'companion:'+characterId,
        createdAt:now(),reason,archive:clone(archive)};
      const tx=this.db.transaction('snapshots','readwrite'),done=transactionDone(tx),store=tx.objectStore('snapshots');
      const existing=store.index('chatId').getAll(record.chatId);
      existing.onsuccess=()=>{
        const rows=existing.result.filter(row=>row.kind==='companion').sort((a,b)=>(b.sequence||0)-(a.sequence||0));
        record.sequence=rows.reduce((n,row)=>Math.max(n,row.sequence||0),0)+1;
        rows.slice(SNAPSHOT_LIMIT-1).forEach(row=>store.delete(row.id));store.put(record);
      };
      await done;return record.id;
    }
    async listCompanionSnapshots(characterId) {
      const tx=this.db.transaction('snapshots','readonly'),done=transactionDone(tx);
      const [rows]=await Promise.all([request(tx.objectStore('snapshots').index('chatId').getAll('companion:'+characterId)),done]);
      return rows.filter(row=>row.kind==='companion').sort((a,b)=>(b.sequence||0)-(a.sequence||0));
    }
    async deleteCompanionSnapshot(id) {
      const record=await this._read('snapshots',id);if(record?.kind!=='companion')return;
      const tx=this.db.transaction('snapshots','readwrite'),done=transactionDone(tx);tx.objectStore('snapshots').delete(id);await done;
    }
    async snapshotChat(chat, reason = editSnapshotReason) {
      if (typeof chat?.id !== 'string' || !chat.id) throw invalidSnapshotChat();
      const record = { id: uid(), chatId: chat.id, reason, createdAt: now(), chat: normalizeChat(chat) };
      const tx = this.db.transaction('snapshots', 'readwrite'), done = transactionDone(tx);
      const store = tx.objectStore('snapshots');
      const existingRequest = store.index('chatId').getAll(chat.id);
      existingRequest.onsuccess = () => {
        const records = existingRequest.result.sort((a,b) => (b.sequence || 0) - (a.sequence || 0) || b.createdAt.localeCompare(a.createdAt));
        record.sequence = records.reduce((highest, item) => Math.max(highest, item.sequence || 0),0) + 1;
        records.slice(SNAPSHOT_LIMIT - 1).forEach(item => store.delete(item.id));
        store.put(record);
      };
      await done; return record.id;
    }
    async listSnapshots(chatId) {
      const tx = this.db.transaction('snapshots', 'readonly'), done = transactionDone(tx);
      const [records] = await Promise.all([request(tx.objectStore('snapshots').index('chatId').getAll(chatId)),done]);
      return records.sort((a,b) => (b.sequence || 0) - (a.sequence || 0) || b.createdAt.localeCompare(a.createdAt)).map(record => ({
        id: record.id, chatId: record.chatId, reason: record.reason, createdAt: record.createdAt,
        title: record.chat.title || untitledChat, messageCount: record.chat.messages.length
      }));
    }
    async restoreSnapshot(snapshotId) {
      const record = await this._read('snapshots', snapshotId);
      if (!record) throw new Error(storeText('这份恢复点已不存在，请检查较早的导出备份'));
      const restored = clone(record.chat);
      const timestamp = now();
      restored.id = uid();
      restored.title = (record.chat.title || untitledChat) + ' · 恢复副本';
      delete restored.archivedAt;
      restored.forkedFrom = {
        chatId: record.chatId, title: record.chat.title || untitledChat,
        messageId: restored.messages.at(-1)?.id || null, at: timestamp
      };
      restored.createdAt = timestamp; restored.updatedAt = timestamp; restored.restoredAt = timestamp;
      await this.putChat(restored); return restored;
    }
    async exportAll() {
      const tx = this.db.transaction(['chats','characters','meta','snapshots'], 'readonly'), done = transactionDone(tx);
      const [chats, characters, settingsRecord, activeRecord, activeCharacterRecord, recoverySnapshots] = await Promise.all([
        request(tx.objectStore('chats').getAll()), request(tx.objectStore('characters').getAll()),
        request(tx.objectStore('meta').get('settings')), request(tx.objectStore('meta').get('activeId')),
        request(tx.objectStore('meta').get('activeCharacterId')), request(tx.objectStore('snapshots').getAll()), done
      ]);
      const archives = (await Promise.all(characters.map(async c=>[c.id,await this.getMeta('companion:'+c.id)]))).filter(([,value])=>value);
      return {
        format: 'mizuki-local-chat-backup', version: 2, appVersion: 'v0.36.0', exportedAt: now(),
        settings: withoutCredentials(settingsRecord?.value || {}),
        activeId: activeRecord?.value || null, activeCharacterId: activeCharacterRecord?.value || null,
        characters, chats, recoverySnapshots:recoverySnapshots.filter(record=>record.kind!=='companion'),
        ...(recoverySnapshots.some(record=>record.kind==='companion')?
          {companionArchiveSnapshots:recoverySnapshots.filter(record=>record.kind==='companion')}:{}),
        ...(archives.length ? {companionArchives:Object.fromEntries(archives)} : {})
      };
    }
    async migrateLegacy({ storageKey, defaultSettings, defaultCharacter, onBeforeMigration }) {
      if (!storageKey || !object(defaultSettings)) throw new Error(storeText('缺少迁移配置，已暂停以保护旧记录'));
      const character = normalizeCharacter(defaultCharacter);
      const migrationKey = 'migration:' + storageKey;
      const marker = await this.getMeta(migrationKey);
      let raw;
      try { raw = localStorage.getItem(storageKey); }
      catch (error) {
        if (marker?.status === 'complete') return { status: 'already-migrated', migrated: false, localStorageUnavailable: true, count: marker.count };
        throw new Error(storeText('无法检查旧版聊天记录。请用原来的浏览器普通窗口访问 http://127.0.0.1:18771/ ，不要清空浏览器数据'));
      }
      if (marker?.status === 'complete') return {
        status: 'already-migrated', migrated: false, count: marker.count,
        legacyChanged: !!raw && marker.sourceFingerprint !== await fingerprint(raw)
      };
      if (raw === null) {
        const tx = this.db.transaction(['meta','characters'], 'readwrite'), done = transactionDone(tx);
        const meta = tx.objectStore('meta'), chars = tx.objectStore('characters');
        const settingsReq = meta.get('settings');
        settingsReq.onsuccess = () => { if (!settingsReq.result) meta.put({key:'settings', value:settingsForStorage(defaultSettings)}); };
        const charReq = chars.get(character.id);
        charReq.onsuccess = () => { if (!charReq.result) chars.put(character); };
        meta.put({key:'defaultCharacterId',value:character.id});
        await done;
        return { status: 'fresh', migrated: false, count: 0 };
      }
      let legacy;
      try { legacy = JSON.parse(raw); }
      catch { throw new Error(storeText('旧版数据不是完整 JSON，已停止迁移。请先保存旧数据，不要重置或清空浏览器')); }
      if (!object(legacy) || legacy.version !== 1 || !Array.isArray(legacy.chats) || !object(legacy.settings)) {
        throw new Error(storeText('旧版数据结构无法确认，已停止迁移；原记录仍保留，请从旧版导出备份后导入'));
      }
      const chats = legacy.chats.map(chat => normalizeChat(chat, character.id));
      const ids = new Set();
      for (const chat of chats) {
        if (ids.has(chat.id)) throw new Error(storeText('旧数据含重复聊天 ID，已停止迁移以防覆盖；原记录仍在'));
        ids.add(chat.id);
      }
      const existingChats = await this.listChats({includeDeleted:true});
      if (existingChats.length) throw new Error(storeText('本地数据库已经有聊天，但旧版迁移尚未完成。为避免覆盖，请导出当前数据后，用“导入备份”合并旧记录'));
      const sourceFingerprint = await fingerprint(raw);
      const backup = clone(legacy);
      for (const key of Object.keys(backup)) if (/^(api[_-]?key|authorization|secret|secrets|credentials)$/i.test(key)) delete backup[key];
      backup.settings = withoutCredentials(backup.settings);
      backup.format = 'mizuki-local-chat-backup';
      backup.exportedAt = now(); backup.migrationSource = 'v0.1–v0.5';
      if (typeof onBeforeMigration !== 'function') throw new Error(storeText('迁移前备份尚未准备好，已停止；旧记录仍在'));
      // The caller attempts a JSON download before any migrated record is written.
      // Browser APIs cannot prove that the user saved a download to disk.
      await onBeforeMigration(backup);
      const settings = settingsForStorage({...defaultSettings,...legacy.settings});
      let rememberedKey = '';
      if (legacy.settings.rememberKey) {
        try { rememberedKey = localStorage.getItem(storageKey + '_key') || ''; }
        catch { throw new Error(storeText('无法读取旧版记住的 Key，已暂停迁移；请先在旧版取消记住 Key 后再升级，或重新允许本地存储')); }
      }
      const completed = { status:'complete', completedAt:now(), sourceFingerprint, count:chats.length, originalLocalStorageRetained:true };
      const tx = this.db.transaction(['chats','chatIndex','characters','meta','secrets'], 'readwrite');
      const done = transactionDone(tx);
      let verificationError = null;
      try {
        const meta = tx.objectStore('meta');
        const roles=tx.objectStore('characters'),oldRole=roles.get(character.id);oldRole.onsuccess=()=>{const guard=globalThis.MizukiAppearanceGuardV028,attempt=clone(character),blocked=guard.protect(oldRole.result,character,'legacy-migration');roles.put(character);guard.append(tx,guard.entry(oldRole.result,attempt,character,'legacy-migration',blocked));};
        chats.forEach(chat => writeChat(tx, chat));
        meta.put({key:'settings',value:settings});
        meta.put({key:'activeId',value:ids.has(legacy.activeId) ? legacy.activeId : (chats[0]?.id || null)});
        meta.put({key:'activeCharacterId',value:character.id});
        meta.put({key:'defaultCharacterId',value:character.id});
        meta.put({key:'migrationBackup:' + storageKey,value:backup});
        // Unknown top-level fields remain in a recoverable copy, including legacy
        // checkpoints. Secrets have already been removed from this copy.
        if (rememberedKey) tx.objectStore('secrets').put({key:'openrouter',value:rememberedKey});
        let pending = chats.length * 2 + 3;
        const verified = () => { if (--pending === 0) meta.put({key:migrationKey,value:completed}); };
        const verify = (req, expected) => {
          req.onsuccess = () => {
            if (JSON.stringify(req.result) !== JSON.stringify(expected)) {
              verificationError = new Error(storeText('迁移核对没有通过，已撤销本次迁移；旧版数据仍然保留'));
              tx.abort(); return;
            }
            verified();
          };
        };
        chats.forEach(chat => {
          verify(tx.objectStore('chats').get(chat.id), chat);
          verify(tx.objectStore('chatIndex').get(chat.id), metadata(chat));
        });
        verify(meta.get('settings'), {key:'settings',value:settings});
        verify(meta.get('migrationBackup:' + storageKey), {key:'migrationBackup:' + storageKey,value:backup});
        verify(tx.objectStore('characters').get(character.id), character);
      } catch (error) {
        try { tx.abort(); } catch { /* Already aborted. */ }
        await done.catch(() => {}); throw error;
      }
      try { await done; } catch (error) { throw verificationError || error; }
      return { status:'migrated', migrated:true, count:chats.length, activeId:ids.has(legacy.activeId) ? legacy.activeId : (chats[0]?.id || null), backupTriggered:true };
    }
    async importBackup(data,attach=null) {
      if (!object(data) || ![1,2].includes(data.version) || !Array.isArray(data.chats) ||
          (data.format && data.format !== 'mizuki-local-chat-backup')) {
        throw new Error(storeText('这不是 SlothTale 的聊天备份，请选择本程序导出的 JSON 文件'));
      }
      const defaultCharacterId = await this.getMeta('defaultCharacterId');
      const characters = data.characters === undefined ? [] : data.characters;
      if (!Array.isArray(characters)) throw new Error(storeText('备份中的角色列表格式不正确，已停止导入'));
      const pluginImportV026=globalThis.MizukiScriptsBackupV026?.prepare(data);
      const normalizedCharacters = characters.map(normalizeCharacter).map(c=>globalThis.MizukiScriptsBackupV026?.resetRole(c)||c);
      const chats = data.chats.map(chat => normalizeChat(chat, defaultCharacterId));
      const duplicateCheck = (items, label) => {
        const ids = new Set(); for (const item of items) { if (ids.has(item.id)) throw new Error(storeText('备份中有重复{label} ID，已停止导入',{label})); ids.add(item.id); }
      };
      duplicateCheck(normalizedCharacters,'角色'); duplicateCheck(chats,'聊天');
      const existingCharacters = await this.listCharacters();
      const existingIds = new Set(existingCharacters.map(item => item.id));
      const chatIdMap = Object.assign(Object.create(null),Object.fromEntries(chats.map(chat => [chat.id, uid()])));
      const characterIdMap = Object.assign(Object.create(null),Object.fromEntries(normalizedCharacters.map(character => [character.id, uid()])));
      if(attach){
        if(normalizedCharacters.length!==1||normalizedCharacters[0].id!==attach.from||!existingIds.has(attach.to))throw new Error(storeText('角色挂载目标已变化，请重新选择'));
        characterIdMap[attach.from]=attach.to;
      }
      const importedCharacters = normalizedCharacters.filter(c=>c.id!==attach?.from).map(character => ({...character, id:characterIdMap[character.id], importedFromId:character.importedFromId||character.id}));
      for(const c of importedCharacters)if(c.mode==='group'){
        const g=c.group;
        if(!Array.isArray(g?.members)||!Array.isArray(g.speakOrder)||g.members.length>8||
          g.members.some(m=>typeof m?.roleId!=='string'))throw new Error(storeText('备份的群成员列表不完整'));
        remapGroup(c,characterIdMap);
      }
      const importedChats = chats.map(chat => {
        const copy = clone(chat), oldId = copy.id;
        copy.id = chatIdMap[oldId]; copy.importedFromId = oldId;
        remapGroup(copy,characterIdMap);
        if (characterIdMap[copy.characterId]) copy.characterId = characterIdMap[copy.characterId];
        else if (!existingIds.has(copy.characterId)) {
          throw new Error(storeText('备份缺少某个聊天对应的角色，请使用“导出全部”生成的完整备份后重试'));
        }
        if (copy.forkedFrom?.chatId && chatIdMap[copy.forkedFrom.chatId]) copy.forkedFrom.chatId = chatIdMap[copy.forkedFrom.chatId];
        for (const chapter of copy.chapters || []) if (chatIdMap[chapter.sourceChatId]) chapter.sourceChatId = chatIdMap[chapter.sourceChatId];
        if(copy.companion?.recentExcludeId&&chatIdMap[copy.companion.recentExcludeId])copy.companion.recentExcludeId=chatIdMap[copy.companion.recentExcludeId];
        copy.importedAt = now();
        return copy;
      });
      const rawArchiveSnapshots=data.companionArchiveSnapshots||[];
      if(!Array.isArray(rawArchiveSnapshots))throw new Error(storeText('备份中的档案恢复点格式不正确，已停止导入'));
      const importedArchiveSnapshots=[];
      for(const record of rawArchiveSnapshots){
        // 旧版单段备份混入了未随文件导出的其他角色的档案恢复点。
        if(data.backupScope==='chat'&&record?.kind==='companion'&&typeof record.characterId==='string'&&
           record.characterId&&!characterIdMap[record.characterId])continue;
        if(!object(record)||record.kind!=='companion'||!characterIdMap[record.characterId]||!object(record.archive))
          throw new Error(storeText('备份含不完整的档案恢复点，已停止导入'));
        const copy=clone(record);copy.id=uid();copy.characterId=characterIdMap[record.characterId];copy.chatId='companion:'+copy.characterId;
        const remap=value=>{if(!value||typeof value!=='object')return;
          if(typeof value.chatId==='string'&&chatIdMap[value.chatId])value.chatId=chatIdMap[value.chatId];
          if(value.sourceKinds&&typeof value.sourceKinds==='object')value.sourceKinds=Object.fromEntries(Object.entries(value.sourceKinds).map(([id,kind])=>[chatIdMap[id]||id,kind]));
          for(const key of ['ruleSources','importSources'])if(value[key]&&typeof value[key]==='object')value[key]=Object.fromEntries(Object.entries(value[key]).map(([text,ids])=>[text,Array.isArray(ids)?ids.map(id=>chatIdMap[id]||id):ids]));
          for(const child of Object.values(value))remap(child);};remap(copy.archive);
        importedArchiveSnapshots.push(copy);
      }
      const rawSnapshots = data.recoverySnapshots || [];
      if (!Array.isArray(rawSnapshots)) throw new Error(storeText('备份中的恢复点格式不正确，已停止导入'));
      const importedSnapshots = rawSnapshots.map(record => {
        if (!object(record) || !chatIdMap[record.chatId] || !object(record.chat)) throw new Error(storeText('备份含不完整的恢复点，已停止导入'));
        const copy = clone(record); copy.id = uid(); copy.chatId = chatIdMap[record.chatId];
        copy.chat = normalizeChat(record.chat, defaultCharacterId); copy.chat.id = copy.chatId;
        remapGroup(copy.chat,characterIdMap);
        if (characterIdMap[copy.chat.characterId]) copy.chat.characterId = characterIdMap[copy.chat.characterId];
        if (copy.chat.forkedFrom?.chatId && chatIdMap[copy.chat.forkedFrom.chatId]) copy.chat.forkedFrom.chatId = chatIdMap[copy.chat.forkedFrom.chatId];
        if(copy.chat.companion?.recentExcludeId&&chatIdMap[copy.chat.companion.recentExcludeId])copy.chat.companion.recentExcludeId=chatIdMap[copy.chat.companion.recentExcludeId];
        return copy;
      });
      const tx = this.db.transaction(['chats','chatIndex','characters','snapshots','meta'],'readwrite'), done = transactionDone(tx);
      const importedSettings = withoutCredentials(data.settings || {});
      try {
        importedCharacters.forEach(character => tx.objectStore('characters').put(character));
        importedChats.forEach(chat => writeChat(tx,chat));
        importedSnapshots.forEach(record => tx.objectStore('snapshots').put(record));
        importedArchiveSnapshots.forEach(record=>tx.objectStore('snapshots').put(record));
        for (const [id, archive] of Object.entries(data.companionArchives || {})) {
          if (id===attach?.from || !characterIdMap[id] || !object(archive)) continue;
          const copy = clone(archive);
          const remapCompanionIds=value=>{if(!value||typeof value!=='object')return;
            if(typeof value.chatId==='string'&&chatIdMap[value.chatId])value.chatId=chatIdMap[value.chatId];
            if(value.sourceKinds&&typeof value.sourceKinds==='object')value.sourceKinds=Object.fromEntries(Object.entries(value.sourceKinds).map(([id,kind])=>[chatIdMap[id]||id,kind]));
            for(const key of ['ruleSources','importSources'])if(value[key]&&typeof value[key]==='object')value[key]=Object.fromEntries(Object.entries(value[key]).map(([text,ids])=>[text,Array.isArray(ids)?ids.map(id=>chatIdMap[id]||id):ids]));
            for(const child of Object.values(value))remapCompanionIds(child);};remapCompanionIds(copy);
          for (const day of Object.values(copy.days || {})) {
            for (const record of [day, ...(day.history || [])]) {
              for (const ref of [...(record.refs || []), ...(record.quotes || [])]) {
                if (chatIdMap[ref.chatId]) ref.chatId = chatIdMap[ref.chatId];
              }
            }
          }
          tx.objectStore('meta').put({key:'companion:' + characterIdMap[id],value:copy});
        }
        if(pluginImportV026){
          const meta=tx.objectStore('meta'),key='mizuki:plugins:v026';
          let plugins=pluginImportV026;
          if(chats.length===1&&normalizedCharacters.length===1){
            const installed=(await request(meta.get(key)))?.value||[];
            const known=new Set(installed.map(plugin=>plugin.id));
            plugins=[...installed,...plugins.filter(plugin=>!known.has(plugin.id))];
            const limits=globalThis.MizukiPluginFormatV026;
            if(plugins.length>limits.MAX_PLUGINS||plugins.reduce((sum,p)=>sum+p.bytes,0)>limits.MAX_TOTAL)throw new Error(storeText('合并后的插件数量或体积超过上限'));
          }
          meta.put({key,value:plugins});
        }
        tx.objectStore('meta').put({key:'lastImport',value:{at:now(),settings:importedSettings,count:importedChats.length}});
      } catch (error) {try {tx.abort();} catch {} await done.catch(()=>{});throw error;}
      await done;
      await globalThis.MizukiScriptsBackupV026?.didImport();
      return {chatIdMap,characterIdMap,importedCount:importedChats.length,settings:importedSettings};
    }
  }
  MizukiStore.untitledChat = untitledChat;
  MizukiStore.trackerSnapshotReason = trackerSnapshotReason;
  MizukiStore.DB_NAME = DB_NAME;
  MizukiStore.SNAPSHOT_LIMIT = SNAPSHOT_LIMIT;
  MizukiStore.writeLockLost = false;
  globalThis.MizukiStore = MizukiStore;
})();

