function classifyMvuBundleUrlV028(value) {
  try {
    const u = new URL(String(value));
    if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash) return false;
    if (!['cdn.jsdelivr.net', 'fastly.jsdelivr.net', 'testingcf.jsdelivr.net'].includes(u.hostname)) return false;
    return /^\/gh\/MagicalAstrogy\/MagVarUpdate(?:@[a-zA-Z0-9._-]{1,100})?\/artifact\/bundle\.js$/.test(u.pathname);
  } catch (_) { return false; }
}
