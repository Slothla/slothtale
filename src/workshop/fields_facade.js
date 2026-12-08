const workshopCredentialKeys=new Set(['apikey','apikeys','token','accesstoken','refreshtoken','authorization',
  'credential','credentials','secret','secrets','password','clientsecret','privatekey']);
function workshopCredentialKey(key){
  return workshopCredentialKeys.has(key.toLowerCase().replace(/[-_]/g,'')) ||
    /(?:^|[-_])api[-_]?keys?$/i.test(key) || /ApiKeys?$/.test(key);
}
const workshopSensitive = /^(?:__proto__|constructor|prototype|(?:[a-z0-9]+[-_])*api[_-]?keys?|client[_-]?secret|private[_-]?key|token|access[_-]?token|refresh[_-]?token|authorization|credentials?|secrets?|password|provider|profiles|settings|sourceId|cloudSource|scriptPermission|scriptControlsV026|scriptRestoredPermissionsV026|scriptPluginsV026|sharedRealmV028|mvuAuxUpdateV028|companionMacros|companionRegex|depthLimits?|mizuki_source_id|mizuki:local-.*|slothtale_private_.*)$/i;
const workshopRestrictedKey=k=>workshopSensitive.test(k)||workshopCredentialKey(k);

/* Original files may contain ordinary chat settings. Inspect credential syntax independently of role ownership. */
function workshopSourceHasCredentials(text) {
  const secretValue=v=>typeof v==='string' && (
    /^sk-[A-Za-z0-9_-]+$/.test(v) ||
    /^[A-Za-z0-9._+/=-]{24,}$/.test(v) &&
      (/\d/.test(v) || /[A-Z]/.test(v) && /[a-z]/.test(v) || /[+/=]/.test(v))
  );
  function credentialLine(line) {
    if(/\bAuthorization\s*:\s*Basic[ \t]+[A-Za-z0-9+/=_-]+|\bBearer[ \t]+[A-Za-z0-9._~+\/=-]{8,}|\bsk-[A-Za-z0-9_-]{16,}/i.test(line)) return true;
    const match=/^\s*(?:export[ \t]+)?["']?([\w-]+)["']?[ \t]*([=:])[ \t]*(\S.*)$/.exec(line);
    if(!match)return false;
    const value=match[3].replace(/\s+#.*$/, '').trim().replace(/^(["'])(.*)\1$/,'$2');
    if(/^key$/i.test(match[1]))return match[2]==='=' || secretValue(value);
    if(!workshopCredentialKey(match[1]))return false;
    if(/^authorization$/i.test(match[1]) && /^Basic\s+\S+/i.test(match[3]))return true;
    match[3]=match[3].replace(/\s+#.*$/, '');
    // A prose cue such as "password: the old story" is not a configuration assignment.
    return match[2]==='=' || /^(?:"[^"]+"|'[^']+'|[^\s]+)$/.test(match[3].trim()) &&
      (!/^(?:secrets?|password|authorization)$/i.test(match[1]) || /[0-9_./+=-]/.test(match[3]));
  }
  function structured(value) {
    const stack=[[value,false]];
    while(stack.length) {
      const [current,config]=stack.pop();
      if(typeof current==='string') {
        if(current.split(/\r\n?|\n/).some(credentialLine)) return true;
      } else if(current && typeof current==='object') {
        for(const [key,child] of Object.entries(current)) {
          if(workshopCredentialKey(key) || /^key$/i.test(key) && (key==='KEY' || config || secretValue(child))) return true;
          stack.push([child,config || /^(settings|credentials?|config|providers?|profiles?)$/i.test(key)]);
        }
      }
    }
    return false;
  }
  function inspect(line) {
    try { return structured(JSON.parse(line)); }
    catch { return credentialLine(line); }
  }
  try { return structured(JSON.parse(text)); }
  catch { return text.split(/\r\n?|\n/).some(inspect); }
}

/* The host supplies C1. Only its read-only content and classification APIs are used. */
function createWorkshopFields(contract) {
  const {fields,localFields}=contract;
  const [entries,read,stable,originals,snapshot]=['entries','read','stable','originals','snapshot']
    .map(name=>contract[name].bind(contract));
  const known = new Map([...fields, ...localFields].map(f => [JSON.stringify(f.path.split('.')), f]));
  const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const own = (o,k) => Object.hasOwn(o,k);
  const idOf = parts => JSON.stringify(parts);
  function partsOf(p) {
    if(Array.isArray(p)) return [...p];
    if(typeof p==='string') return p.split('.');
    throw Error('需要字段路径字符串或数组');
  }
  const areas = ['character','runtime','scenario','presentation','knowledge','visual','companionConfig',
    'relationshipSeed','sourcePreservation','authoring','reconstruction'];
  const authored = {
    character:['core','behavior','voice','appearance'],runtime:['rules','playerAgency','knowledgeBoundary'],
    scenario:['premise','initialState'],visual:['sceneProtocol'],relationshipSeed:['events','evidence','uncertainty'],
    authoring:['notes','targetHints','audit'],reconstruction:['evidenceIndex','timeline','rules','messages']
  };

  const reservedMaterial = new Set(['archive','relationshipSeed','companionSettings','authoring','reconstruction','tavern','meta','trackerRevision','cardVersion','updatedAt','slothtale_workshop_v1']);
  const deniedKey = k => workshopRestrictedKey(k) || reservedMaterial.has(k);
  function data(value, depth=0) {
    if (depth>80) throw Error('数据嵌套过深');
    if (value===null || typeof value==='string' || typeof value==='boolean' || Number.isFinite(value)) return;
    if (Array.isArray(value)) {
      if(Object.keys(value).length!==value.length) throw Error('数组含空位或附加属性');
      for(const child of value) data(child,depth+1);
      return;
    }
    if (!record(value) || Object.prototype.toString.call(value)!=='[object Object]') throw Error('需要 JSON 数据');
    for (const [k,v] of Object.entries(value)) {
      if (deniedKey(k)) throw Error('材料含受限属性');
      data(v,depth+1);
    }
  }
  function owner(f) {
    const {id,path:p} = f;
    if (id==='F15') return 'relationshipSeed';
    if (id==='F16') return 'authoring';
    if (f.scope) return null;
    if (f.unknown || /(?:^|\.)od\.(sources|mapping|version)$/.test(p)) return 'sourcePreservation';
    if (/(?:^|\.)od\.fields\.notes$/.test(p)) return 'authoring';
    if (id==='F03' && p.endsWith('.ed')) return 'runtime';
    if (id==='F04' && p.endsWith('.creator_notes')) return 'presentation';
    if (id==='F04' && /\.(system_prompt|post_history_instructions)$/.test(p)) return 'runtime';
    if (id==='F06' && ['avatar','voiceSamples'].includes(p)) return 'presentation';
    return ({F01:'character',F02:'presentation',F03:'character',F04:'character',F05:'scenario',F06:'character',
      F07:'knowledge',F08:'runtime',F09:'runtime',F10:'knowledge',F11:'runtime',F12:'presentation',
      F13:'visual',F14:'companionConfig'})[id];
  }
  const roots = ['cardV2.data','cardV2.data.extensions','cardV2.data.extensions.mizuki_smallpack_v06','cardV2.data.extensions.mizuki_od_v08'];
  // Unknown children stay opaque, including keys with literal dots. Never reinterpret a known container as unknown.
  function describe(parts) {
    if (!Array.isArray(parts) || !parts.length || parts.some(k=>typeof k!=='string'||!k.length)) return null;
    const field=known.get(idOf(parts));
    if (field) return {id:field.id,area:owner(field),parts};
    if (parts.length===3 && parts[0]==='workshop' && own(authored,parts[1]) && authored[parts[1]].includes(parts[2]))
      return {id:null,area:parts[1],parts};
    if(parts.some(deniedKey)) return null;
    const prefix=parts.slice(0,-1).join('.');
    const nested=roots.slice(2).some(root=>prefix.startsWith(root+'.') &&
      [...known.values()].some(f=>f.path.startsWith(prefix+'.')));
    if (!roots.includes(prefix) && !nested) return null;
    if(parts.slice(0,-1).some(k=>k.includes('.'))) return null;
    if ([...known.values()].some(f=>{const keys=partsOf(f.path);return keys.length>=parts.length&&parts.every((k,i)=>keys[i]===k);})) return null;
    return {id:'F12',area:'sourcePreservation',parts};
  }
  function collect(role) {
    const normalized=snapshot(role);
    const paths=entries(role).map(f=>f.parts);
    for(const f of localFields.filter(f=>owner(f))) paths.push(partsOf(f.path));
    for(const key of Object.keys(originals(role))) paths.push(JSON.parse(key));
    const cells=[], omissions=[];
    for(const parts of paths) {
      const field=describe(parts);
      const cell=read(field?.id==='F10'?normalized:role,parts);
      if(!field?.area) { if(cell.present) omissions.push(parts); continue; }
      // OD file bodies belong to explicitly selected source attachments, never the default manifest.
      if(cell.present && (idOf(parts)===idOf(['od','sources']) || idOf(parts)===idOf(['cardV2','data','extensions','mizuki_od_v08','od','sources']))) { omissions.push(parts);continue; }
      if(cell.present) {
        try { data(cell.value); }
        catch { omissions.push(parts); continue; }
      }
      cells.push({field,cell:structuredClone(cell)});
    }
    return {cells,omissions};
  }
  function normalizeCell(field,cell) {
    if(field.id!=='F10'||!cell.present) return cell;
    const wrapped=field.parts.reduceRight((value,key)=>({[key]:value}),cell.value);
    return read(snapshot(wrapped),field.parts);
  }
  return {areas,describe,collect,partsOf,idOf,stable,read,record,data,normalizeCell,sourceHasCredentials:workshopSourceHasCredentials,
    inventory:()=>structuredClone([...fields,...localFields])};
}
