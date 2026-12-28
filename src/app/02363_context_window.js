const CARD=JSON.parse(document.getElementById('card-json').textContent);
const ORIGINAL_V2=JSON.parse(document.getElementById('original-v2').textContent);
const Content=window.MizukiContent, Usage=window.MizukiUsage;
// Some callers pass the chat Key even for auxiliary requests. Only use the Key
// for the explicitly selected auxiliary profile when switching services.
const separateAuxProfiles=new WeakSet(),providerAPI=window.MizukiAPI;
const API=Object.freeze({...providerAPI,request(options){
 if(separateAuxProfiles.has(options.profile))options={...options,key:keyFor(options.profile)};
 return providerAPI.request(options);
}});
/* v0.8.2: pure, non-mutating batched context window planning. */
const ContextWindow = (() => {
  'use strict';
  const number = value => {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string' && value.trim() !== '') {
      const n = Number(value);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  };
  const integer = (value, fallback, minimum = 2) => {
    const n = number(value);
    return n === null ? fallback : Math.max(minimum, Math.min(Number.MAX_SAFE_INTEGER - 10, Math.round(n)));
  };
  function limits(settings = {}) {
    const legacy = number(settings.historyLimit);
    const migratedFloor = legacy === null || legacy === 32 ? 16 : integer(legacy / 2, 16);
    const floor = integer(settings.contextFloor, migratedFloor);
    const ceiling = Math.max(floor, integer(settings.contextCeiling, floor + 10));
    return { floor, ceiling };
  }
  function messages(chat) {
    return Array.isArray(chat?.messages) ? chat.messages : [];
  }
  const isHistory = m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string';
  const isCompleteReply = m => m?.role === 'assistant' && m.kind !== 'greeting' && !m.partial && !m.refusal && !['length', 'content_filter', 'aborted', 'error', 'insufficient_system_resource', 'tool_calls', 'function_call'].includes(m.finishReason);
  function rounds(chat) {
    const all = messages(chat), result = [];
    let active = null;
    for (let index = 0; index < all.length; index++) {
      const m = all[index];
      if (!isHistory(m) || m.kind === 'greeting') continue;
      if (m.role === 'user') {
        active = { id: m.id, startIndex: index, endIndex: index, user: m, replyIds: [], replyIndices: [], complete: false, pending: true, completeId: null, completeIndex: -1 };
        result.push(active);
      } else if (active) {
        active.endIndex = index;
        active.replyIds.push(m.id);
        active.replyIndices.push(index);
        active.pending = false;
        // A later interrupted fragment means the whole response is still unfinished.
        active.complete = isCompleteReply(m);
        active.completeId = active.complete ? m.id : null;
        active.completeIndex = active.complete ? index : -1;
      }
    }
    return result;
  }
  function completedReplies(chat) {
    const all = messages(chat);
    return rounds(chat).filter(r => r.complete).map(r => all[r.completeIndex]);
  }
  function tail(chat, startId) {
    const all = messages(chat), firstGreeting = all.find(m => isHistory(m) && m.kind === 'greeting');
    const startIndex = all.findIndex(m => isHistory(m) && m.kind !== 'greeting' && m.role === 'user' && m.id === startId);
    const selected = all.filter((m, i) => isHistory(m) && m.kind !== 'greeting' && (startIndex < 0 || i >= startIndex));
    return firstGreeting ? [firstGreeting, ...selected] : selected;
  }
  function coverage(chat, startId) {
    const rs = rounds(chat), target = rs.find(r => r.id === startId);
    const discarded = target ? rs.filter(r => r.startIndex < target.startIndex && r.complete) : [];
    const required = discarded.at(-1) || null;
    const throughId = chat?.memory?.throughId;
    const anchor = rs.find(r => r.complete && r.completeId === throughId);
    const throughIndex = anchor?.completeIndex ?? -1;
    return {
      requiredThroughId: required?.completeId ?? null,
      requiredThroughIndex: required?.completeIndex ?? -1,
      discardedCompleteIds: discarded.map(r => r.completeId),
      covered: !required || throughIndex >= required.completeIndex,
      throughId: anchor?.completeId ?? null,
      throughIndex
    };
  }
  function plan(chat, settings = {}, options = {}) {
    const { floor, ceiling } = limits(settings), rs = rounds(chat), totalRounds = rs.length;
    const window = chat?.contextWindow;
    const oldId = typeof window?.startId === 'string' ? window.startId : null;
    const oldIndex = oldId === null ? -1 : rs.findIndex(r => r.id === oldId);
    const valid = oldIndex >= 0 && !window?.invalidated;
    // An invalid or legacy start has no trustworthy omitted prefix: keep everything
    // until the caller has successfully summarized and committed the proposed start.
    const currentIndex = valid ? oldIndex : 0;
    const currentStartId = rs[currentIndex]?.id ?? null;
    const currentCount = totalRounds ? totalRounds - currentIndex : 0;
    let nextIndex = currentIndex, reason = 'stable';
    if (!totalRounds) {
      reason = oldId ? 'invalid' : 'empty';
    } else if (options.preserve) {
      reason = valid ? 'preserved' : 'initialize-preserved';
    } else if (!valid) {
      nextIndex = Math.max(0, totalRounds - floor);
      reason = window && (oldId || window.invalidated) ? 'invalid' : 'initialize';
    } else if (window?.deferred) {
      nextIndex = Math.max(0, totalRounds - floor);
      reason = 'retry';
    } else if (currentCount > ceiling) {
      nextIndex = Math.max(0, totalRounds - floor);
      reason = 'overflow';
    } else if (currentCount < Math.min(totalRounds, floor)) {
      nextIndex = Math.max(0, totalRounds - floor);
      reason = 'expand';
    }
    const startId = rs[nextIndex]?.id ?? null;
    const count = totalRounds ? totalRounds - nextIndex : 0;
    const span = rs.slice(nextIndex);
    const check = coverage(chat, startId);
    const automatic = (number(settings.autoMemoryInterval) ?? 10) > 0;
    const changed = !window || oldId !== startId || !!window.invalidated || (!!window.deferred && !options.preserve);
    return {
      startId, previousStartId: oldId, currentStartId, fallbackStartId: currentStartId,
      reason, changed, valid, trimmed: nextIndex > currentIndex, expanded: nextIndex < currentIndex,
      floor, ceiling, count, currentCount, totalRounds,
      pending: span.filter(r => r.pending).length,
      incomplete: span.filter(r => !r.complete).length,
      remaining: Math.max(0, ceiling - count),
      untilTrim: count > ceiling ? 0 : ceiling - count + 1,
      ...check,
      needsSummary: !options.preserve && automatic && !check.covered,
      canCommit: !automatic || check.covered,
      tail: tail(chat, startId),
      currentTail: tail(chat, currentStartId),
      nextWindow: options.preserve && valid ? { ...window, startId } : { startId }
    };
  }
  // Rebuild from the oldest boundary. A gap prevents every later block from moving.
  function companionPlan(chat, settings, covered, preserve = false) {
    const rs = rounds(chat), {floor, ceiling} = limits(settings);
    const step = Math.max(1, ceiling - floor);
    const previous = chat.companionWindowState;
    const maximum = preserve ? (previous?.chatId === chat.id ? rs.findIndex(r => r.id === previous.startId) : 0) : rs.length;
    const all = messages(chat), seen = new Set();
    for (const m of all) {
      if (!m?.id || seen.has(m.id)) return null;
      seen.add(m.id);
    }
    let first = 0, index = 0;
    while (rs.length - first > ceiling && first + step <= maximum) {
      const next = first + step, end = rs[next].startIndex;
      if (rs.slice(first, next).some(r => !r.complete)) break;
      for (; index < end; index++) {
        const m = all[index];
        if (!isHistory(m) || m.kind === 'greeting') continue;
        if ((m.role === 'assistant' && !isCompleteReply(m)) || !covered.has(m.id)) return first ? rs[first].id : null;
      }
      first = next;
    }
    return first ? rs[first].id : null;
  }
  function invalidate(chat, affectedIndex) {
    const prior = chat?.contextWindow && typeof chat.contextWindow === 'object' ? { ...chat.contextWindow } : { startId: null };
    const rs = rounds(chat), start = rs.find(r => r.id === prior.startId);
    if (!start || !Number.isInteger(affectedIndex) || affectedIndex <= start.endIndex) prior.invalidated = true;
    return prior;
  }
  function info(chat, settings = {}) {
    // Reporting must never silently trim or initialize a persistent window.
    return plan(chat, settings, { preserve: true });
  }
  return Object.freeze({ limits, rounds, completedReplies, tail, coverage, plan, companionPlan, invalidate, info, version: '0.8.2' });
})();
if (typeof module === 'object' && module.exports) module.exports = ContextWindow;


const companionWindowTurns = new WeakMap();
function boundedCompanionWindow(chat) {
 const role=typeof replyRole==='function'?replyRole(chat):currentCharacter;
 return !!chat?.companion && !chat.sourceTranscript && role?.id===chat.characterId &&
  companionWindowMode(role)==='bounded';
}
function companionWindowStart(chat) {
 const turn=chat?.companion&&companionWindowTurns.get(chat),legacy=chat?.contextWindow?.startId;
 if(!turn||!boundedCompanionWindow(chat))return legacy;
 // Never send more than the baseline slice: keep the later of the PE start and a
 // legacy start that still names a user round (the same lookup as ContextWindow.tail).
 const rs=ContextWindow.rounds(chat),at=id=>id?rs.findIndex(r=>r.id===id):-1;
 return at(legacy)>at(turn.startId)?legacy:turn.startId;
}
