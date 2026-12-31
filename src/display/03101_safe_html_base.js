/* Mizuki v0.8 — safe, dependency-free Markdown / HTML display.
 * Untrusted text is never assigned to innerHTML, DOMParser, or a stylesheet.
 * The small tokenizer builds only explicitly allowed DOM nodes. Source text is
 * read-only; callers keep the original for editing, storage, and API requests.
 */
const SafeHTML = (() => {
  'use strict';
  const ALLOWED = new Set(('div span p br hr b strong i em u s small sub sup code pre blockquote ul ol li table thead tbody tr th td details summary h1 h2 h3 h4 h5 h6 font a img').split(' '));
  const DROP_CONTENT = new Set(('script style iframe object embed form input svg math template noscript textarea select button audio video picture canvas frameset frame noframes xmp plaintext').split(' '));
  const VOID = new Set(('area base br col embed hr img input link meta param source track wbr').split(' '));
  const STYLE_PROPERTIES = new Set(('color background background-color border border-width border-style border-color border-top border-right border-bottom border-left border-top-width border-right-width border-bottom-width border-left-width border-top-style border-right-style border-bottom-style border-left-style border-top-color border-right-color border-bottom-color border-left-color border-radius border-top-left-radius border-top-right-radius border-bottom-left-radius border-bottom-right-radius padding margin text-align font-size font-weight font-style font-family line-height width max-width opacity letter-spacing text-decoration').split(' '));
  const SAFE_FUNCTIONS = new Set(('rgb rgba hsl hsla hwb lab lch oklab oklch linear-gradient repeating-linear-gradient radial-gradient repeating-radial-gradient conic-gradient repeating-conic-gradient calc min max clamp').split(' '));
  const ENTITIES = Object.freeze({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:'\u00a0',copy:'©',reg:'®',trade:'™',ndash:'–',mdash:'—',hellip:'…',middot:'·',bull:'•',laquo:'«',raquo:'»',lsquo:'‘',rsquo:'’',ldquo:'“',rdquo:'”',times:'×',divide:'÷',plusmn:'±',deg:'°',euro:'€',pound:'£',yen:'¥',cent:'¢',sect:'§',para:'¶',larr:'←',rarr:'→',uarr:'↑',darr:'↓',harr:'↔',hearts:'♥',ensp:'\u2002',emsp:'\u2003',thinsp:'\u2009',zwnj:'\u200c',zwj:'\u200d'});
  const string = value => value == null ? '' : String(value);

  function decodeEntities(value) {
    return string(value).replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]+);/gi, (whole, name) => {
      if (name[0] !== '#') return Object.prototype.hasOwnProperty.call(ENTITIES, name) ? ENTITIES[name] : whole;
      const hex = name[1]?.toLowerCase() === 'x';
      const cp = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : '\ufffd';
    });
  }

  function safeURL(value) {
    const raw = string(value).trim();
    if (!/^https?:\/\//i.test(raw) || /[\u0000-\u0020\u007f-\u009f\\]/.test(raw)) return null;
    try {
      const url = new URL(raw);
      return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname ? url.href : null;
    } catch (_) { return null; }
  }

  function sanitizeStyle(value) {
    const accepted = new Map();
    for (const declaration of string(value).split(';')) {
      const colon = declaration.indexOf(':');
      if (colon < 0) continue;
      const property = declaration.slice(0, colon).trim().toLowerCase();
      let css = declaration.slice(colon + 1).trim();
      if (!STYLE_PROPERTIES.has(property) || !css || css.length > 1200) continue;
      // Reject escapes/comments instead of attempting to normalize obfuscated
      // functions. Unknown CSS functions fail closed, including image-set,
      // image, attr, var, env, expression, and vendor-specific image loaders.
      if (/[\\{}<>@\u0000-\u001f\u007f-\u009f]/.test(css) || /\/\*|\*\//.test(css)) continue;
      if (/(?:url\s*\(|expression\s*\(|javascript\s*:|data\s*:|https?\s*:)/i.test(css)) continue;
      css = css.replace(/\s*!\s*important\s*$/i, '').trim();
      if (css.includes('!')) continue;
      const functions = [...css.matchAll(/([a-z_-][a-z0-9_-]*)\s*\(/gi)];
      if (functions.some(match => !SAFE_FUNCTIONS.has(match[1].toLowerCase()))) continue;
      // Prevent escape-like punctuation from forming future CSS constructs.
      if (/[:\[\]]/.test(css)) continue;
      accepted.set(property, css);
    }
    return [...accepted].map(([name, value]) => name + ':' + value).join(';');
  }

  function readTag(raw, at, customNames = false) {
    if (raw[at] !== '<') return null;
    const head = raw.slice(at).match(/^<\s*(\/?)\s*([a-z][a-z0-9_:-]*)\b/i);
    if (!head || (!customNames && head[2].includes('_'))) return null;
    let end = at + head[0].length, quote = '';
    for (; end < raw.length; end++) {
      const char = raw[end];
      if (quote) { if (char === quote) quote = ''; }
      else if (char === '"' || char === "'") quote = char;
      else if (char === '>') break;
    }
    if (end === raw.length) return null;
    const tag = head[2].toLowerCase();
    const attrs = Object.create(null);
    const body = raw.slice(at + head[0].length, end);
    let i = 0;
    while (i < body.length) {
      while (i < body.length && /\s|\//.test(body[i])) i++;
      const nameAt = i;
      while (i < body.length && !/[\s=/<>"']/.test(body[i])) i++;
      if (i === nameAt) { i++; continue; }
      const name = body.slice(nameAt, i).toLowerCase();
      while (/\s/.test(body[i] || '') && i < body.length) i++;
      let value = '';
      if (body[i] === '=') {
        i++;
        while (/\s/.test(body[i] || '') && i < body.length) i++;
        if (body[i] === '"' || body[i] === "'") {
          const mark = body[i++], start = i;
          while (i < body.length && body[i] !== mark) i++;
          value = body.slice(start, i); if (i < body.length) i++;
        } else {
          const start = i;
          while (i < body.length && !/\s/.test(body[i])) i++;
          value = body.slice(start, i);
        }
      }
      if (!Object.prototype.hasOwnProperty.call(attrs, name)) attrs[name] = decodeEntities(value);
    }
    return {tag, attrs, closing:!!head[1], selfClosing:/\/\s*$/.test(body) || VOID.has(tag), end:end + 1};
  }

  function blockedEnd(raw, start, name) {
    if (VOID.has(name)) return start;
    let pos = start, depth = 1;
    while (pos < raw.length) {
      const at = raw.indexOf('<', pos);
      if (at < 0) break;
      if (raw.startsWith('<!--', at)) {
        const end = raw.indexOf('-->', at + 4); pos = end < 0 ? raw.length : end + 3; continue;
      }
      const tag = readTag(raw, at);
      if (!tag) { pos = at + 1; continue; }
      pos = tag.end;
      if (tag.tag === name) {
        if (tag.closing) depth--;
        else if (!tag.selfClosing && name !== 'script' && name !== 'style') depth++;
        if (depth === 0) return pos;
      }
    }
    return raw.length;
  }

  // Only for the output of the pinned KaTeX renderer. Ordinary HTML still drops <math>.
  const MATH_TAGS = new Set(('math semantics mrow mi mn mo mtext mspace mstyle mfrac msqrt mroot msub msup msubsup mover munder munderover mtable mtr mtd mpadded mphantom menclose mmultiscripts mprescripts none').split(' '));
  function syntaxTree(value, math = false) {
    const raw = string(value), root = {kind:'root', children:[]}, stack = [root];
    let buffer = '', i = 0;
    const parent = () => stack[stack.length - 1];
    const flush = () => { if (buffer) { parent().children.push({kind:'text', text:buffer}); buffer = ''; } };
    while (i < raw.length) {
      const literalParent = stack.some(node => node.tag === 'pre' || node.tag === 'code');
      if (!literalParent && (i === 0 || raw[i - 1] === '\n')) {
        const open = raw.slice(i).match(/^[ \t]{0,3}(`{3,}|~{3,})([^\n]*)\n/);
        if (open) {
          flush();
          const start = i + open[0].length, marker = open[1][0], length = open[1].length;
          let cursor = start, end = raw.length, after = raw.length;
          while (cursor <= raw.length) {
            const next = raw.indexOf('\n', cursor), lineEnd = next < 0 ? raw.length : next;
            const line = raw.slice(cursor, lineEnd).trim();
            if (line.length >= length && [...line].every(char => char === marker)) { end = cursor; after = next < 0 ? raw.length : next + 1; break; }
            if (next < 0) break; cursor = next + 1;
          }
          let content = raw.slice(start, end); if (content.endsWith('\n')) content = content.slice(0, -1);
          parent().children.push({kind:'codeblock', text:content}); i = after; continue;
        }
      }
      if (!literalParent && raw[i] === '`') {
        let count = 1; while (raw[i + count] === '`') count++;
        const marker = '`'.repeat(count), end = raw.indexOf(marker, i + count);
        if (end >= 0) {
          flush(); parent().children.push({kind:'code', text:raw.slice(i + count, end).replace(/\r?\n/g, ' ')}); i = end + count; continue;
        }
      }
      if (raw[i] === '\\' && raw[i + 1] === '<' && !literalParent) { buffer += '<'; i += 2; continue; }
      if (raw[i] !== '<') { buffer += raw[i++]; continue; }
      if (raw.startsWith('<!--', i)) {
        flush(); const end = raw.indexOf('-->', i + 4); i = end < 0 ? raw.length : end + 3; continue;
      }
      if (/^<!|^<\?/.test(raw.slice(i, i + 2))) {
        flush(); const end = raw.indexOf('>', i + 2); i = end < 0 ? raw.length : end + 1; continue;
      }
      const tag = readTag(raw, i, !literalParent);
      if (!tag) { buffer += raw[i++]; continue; }
      flush(); i = tag.end;
      if (tag.closing) {
        for (let n = stack.length - 1; n > 0; n--) if (stack[n].tag === tag.tag) { stack.length = n; break; }
        continue;
      }
      if (math ? tag.tag === 'annotation' || DROP_CONTENT.has(tag.tag) && tag.tag !== 'math' : DROP_CONTENT.has(tag.tag)) { if (!tag.selfClosing) i = blockedEnd(raw, i, tag.tag); continue; }
      if (!(math ? MATH_TAGS : ALLOWED).has(tag.tag)) continue;
      const node = {kind:'element', tag:tag.tag, attrs:tag.attrs, children:[]}; parent().children.push(node);
      if (!tag.selfClosing && stack.length < 80) stack.push(node);
    }
    flush(); return root;
  }

  function renderMath(value) {
    const tree = syntaxTree(value, true);
    const root = tree.children.find(node => node.tag === 'math');
    if (!root) return null;
    function build(node) {
      if (node.kind !== 'element') return document.createTextNode(decodeEntities(node.text));
      const el = document.createElementNS('http://www.w3.org/1998/Math/MathML', node.tag);
      for (const [key, val] of Object.entries(node.attrs)) {
        if (key === 'display' && val === 'block' ||
            ['stretchy','fence','accent','displaystyle','separator','symmetric'].includes(key) && /^(true|false)$/.test(val) ||
            key === 'mathvariant' && /^(normal|bold|italic|bold-italic|double-struck|script|fraktur|sans-serif|monospace)$/.test(val) ||
            ['width','lspace','rspace','linethickness'].includes(key) && /^-?(?:[0-9](?:\.[0-9]+)?em|0)$/.test(val)) el.setAttribute(key, val);
      }
      for (const child of node.children) el.append(build(child));
      return el;
    }
    return build(root);
  }

  function externalImage(attrs) {
    const holder = document.createElement('span'), button = document.createElement('button');
    const url = safeURL(attrs.src), alt = string(attrs.alt);
    holder.className = 'od-image-placeholder';
    button.type = 'button'; button.textContent = t('点击加载图片');
    button.title = url ? t('仅点击后访问图片地址：{url}',{url}) : t('图片地址不受支持（只允许完整的 http / https 地址）');
    button.disabled = !url;
    if (url) button.addEventListener('click', () => {
      const img = document.createElement('img');
      img.alt = alt; img.referrerPolicy = 'no-referrer'; img.decoding = 'async';
      img.style.maxWidth = '100%'; img.style.height = 'auto';
      img.addEventListener('error', () => {
        button.textContent = t('图片加载失败，点击重试'); holder.replaceChildren(button);
      }, {once:true});
      holder.replaceChildren(img);
      img.src = url;
    });
    holder.append(button); return holder;
  }

  function safeElement(tag, attrs = {}) {
    if (tag === 'img') return externalImage(attrs);
    const url = tag === 'a' ? safeURL(attrs.href) : null;
    const el = document.createElement(tag === 'a' && !url ? 'span' : tag);
    if (typeof attrs.title === 'string') el.title = attrs.title;
    const css = sanitizeStyle(attrs.style);
    if (css) el.setAttribute('style', css);
    for (const name of ['colspan', 'rowspan']) {
      if ((tag === 'td' || tag === 'th') && /^\d{1,4}$/.test(attrs[name] || '') && Number(attrs[name]) <= 1000 && (name === 'rowspan' || Number(attrs[name]) > 0)) el.setAttribute(name, attrs[name]);
    }
    if (tag === 'details' && Object.prototype.hasOwnProperty.call(attrs, 'open')) el.setAttribute('open', '');
    if (tag === 'font') {
      if (typeof attrs.color === 'string' && /^[a-z]+$|^#[0-9a-f]{3,8}$/i.test(attrs.color.trim())) el.setAttribute('color', attrs.color.trim());
      if (/^(?:[1-7]|[+-][1-7])$/.test(attrs.size || '')) el.setAttribute('size', attrs.size);
    }
    if (tag === 'a' && url) { el.href = url; el.target = '_blank'; el.rel = 'noopener noreferrer'; el.referrerPolicy = 'no-referrer'; }
    return el;
  }

  function appendInline(parent, text, depth = 0) {
    if (depth > 24) { parent.append(document.createTextNode(text)); return; }
    let i = 0, plain = '';
    const flush = () => { if (plain) { parent.append(document.createTextNode(plain)); plain = ''; } };
    while (i < text.length) {
      if (text[i] === '\\' && /[\\`*_{}\[\]()#+\-.!>~]/.test(text[i + 1] || '')) { plain += text[i + 1]; i += 2; continue; }
      const image = text.startsWith('![', i), link = text[i] === '[';
      if (image || link) {
        const labelAt = i + (image ? 2 : 1), labelEnd = text.indexOf('](', labelAt);
        if (labelEnd >= 0 && !text.slice(labelAt, labelEnd).includes('\n')) {
          let end = labelEnd + 2, balance = 1;
          while (end < text.length && balance) { if (text[end] === '(') balance++; else if (text[end] === ')') balance--; if (balance) end++; }
          if (!balance) {
            let rawURL = text.slice(labelEnd + 2, end).trim(), title = '';
            const titled = rawURL.match(/^(.*?)\s+["']([^"']*)["']$/);
            if (titled) { rawURL = titled[1]; title = titled[2]; }
            if (rawURL.startsWith('<') && rawURL.endsWith('>')) rawURL = rawURL.slice(1, -1);
            flush();
            const label = text.slice(labelAt, labelEnd);
            if (image) parent.append(externalImage({src:rawURL, alt:label, title}));
            else { const el = safeElement('a', {href:rawURL, title}); appendInline(el, label, depth + 1); parent.append(el); }
            i = end + 1; continue;
          }
        }
      }
      let matched = false;
      for (const [marker, tag] of [['**','strong'],['__','strong'],['~~','s'],['*','em'],['＊','em'],['_','em']]) {
        if (!text.startsWith(marker, i) || (marker === '_' && /[\p{L}\p{N}]/u.test(text[i - 1] || ''))) continue;
        const end = text.indexOf(marker, i + marker.length);
        if (end <= i + marker.length) continue;
        flush(); const el = document.createElement(tag); appendInline(el, text.slice(i + marker.length, end), depth + 1); parent.append(el);
        i = end + marker.length; matched = true; break;
      }
      if (!matched) plain += text[i++];
    }
    flush();
  }

  function appendMarkdown(parent, source) {
    const lines = decodeEntities(source).replace(/\r\n?/g, '\n').split('\n');
    let list = null, listType = '', quote = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i], item = line.match(/^[ \t]*([-+*]|\d+[.)])\s+(.+)$/);
      const heading = line.match(/^[ \t]{0,3}(#{1,6})\s+(.+?)\s*#*$/);
      const quoted = line.match(/^[ \t]{0,3}>\s?(.*)$/);
      if (item) {
        const type = /^\d/.test(item[1]) ? 'ol' : 'ul';
        if (!list || listType !== type) { list = document.createElement(type); listType = type; parent.append(list); }
        const li = document.createElement('li'); appendInline(li, item[2]); list.append(li); quote = null; continue;
      }
      list = null; listType = '';
      if (quoted) {
        if (!quote) { quote = document.createElement('blockquote'); parent.append(quote); }
        else quote.append(document.createElement('br'));
        appendInline(quote, quoted[1]); continue;
      }
      quote = null;
      if (heading) { const el = document.createElement('h' + heading[1].length); appendInline(el, heading[2]); parent.append(el); continue; }
      if (/^[ \t]{0,3}(?:\*\s*){3,}$|^[ \t]{0,3}(?:-\s*){3,}$|^[ \t]{0,3}(?:_\s*){3,}$/.test(line)) { parent.append(document.createElement('hr')); continue; }
      if (!line.trim()) {
        const last = parent.lastChild;
        if (last && last.nodeName === 'BR') last.replaceWith(gapNode());
        continue;
      }
      appendInline(parent, line);
      if (i < lines.length - 1) parent.append(document.createElement('br'));
    }
  }
  function gapNode() { const g = document.createElement('span'); g.className = 'pgap'; return g; }
  const BLOCK_TAGS = /^(DIV|P|TABLE|DETAILS|SUMMARY|BLOCKQUOTE|PRE|H[1-6]|UL|OL|LI|HR|SECTION|ARTICLE|ASIDE|HEADER|FOOTER|FIGURE|DL|DD|DT|CENTER)$/;
  function isSpacer(node) { return node && node.nodeType === 1 && (node.nodeName === 'BR' || node.classList.contains('pgap')); }
  function isBlank(node) { return node && node.nodeType === 3 && !node.textContent.trim(); }
  function tidySpacing(root) {
    const all = [root, ...root.querySelectorAll('*')];
    for (const el of all) {
      const kids = [...el.childNodes];
      for (const node of kids) {
        if (!isSpacer(node) || !node.parentNode) continue;
        let prev = node.previousSibling; while (isBlank(prev)) prev = prev.previousSibling;
        let next = node.nextSibling; while (isBlank(next)) next = next.nextSibling;
        const nearBlock = (!prev || (prev.nodeType === 1 && BLOCK_TAGS.test(prev.nodeName))) || (!next || (next.nodeType === 1 && BLOCK_TAGS.test(next.nodeName)));
        if (nearBlock) node.remove();
        else if (isSpacer(prev) && node.classList?.contains('pgap') && prev.nodeName === 'BR') prev.remove();
      }
    }
  }

  function appendNodes(parent, children, literal = false, depth = 0) {
    if (depth > 80) return;
    for (const node of children) {
      if (node.kind === 'text') {
        if (/^(TABLE|THEAD|TBODY|TR)$/.test(parent.tagName || '') && !node.text.trim()) continue;
        if (literal) parent.append(document.createTextNode(decodeEntities(node.text)));
        else appendMarkdown(parent, node.text);
      } else if (node.kind === 'code' || node.kind === 'codeblock') {
        const code = document.createElement('code'); code.textContent = node.text;
        if (node.kind === 'codeblock') { const pre = document.createElement('pre'); pre.append(code); parent.append(pre); }
        else parent.append(code);
      } else if (node.kind === 'element') {
        const el = safeElement(node.tag, node.attrs);
        if (node.tag !== 'img') appendNodes(el, node.children, literal || node.tag === 'pre' || node.tag === 'code', depth + 1);
        parent.append(el);
      }
    }
  }

  function render(text, options = {}) {
    const fragment = document.createDocumentFragment();
    if (options.sourceMode) {
      const pre = document.createElement('pre'); pre.className = 'od-html-source'; pre.style.whiteSpace = 'pre-wrap'; pre.style.overflowWrap = 'anywhere'; pre.textContent = string(text); fragment.append(pre); return fragment;
    }
    const wrapper = document.createElement('div'); wrapper.className = 'od-safe-html';
    wrapper.style.whiteSpace = 'normal'; wrapper.style.overflowWrap = 'anywhere'; wrapper.style.maxWidth = '100%';
    // Contain painting and scrolling within the message even if a card asks for
    // very large widths, fonts, borders, or negative margins.
    wrapper.style.contain = 'paint'; wrapper.style.isolation = 'isolate'; wrapper.style.overflowX = 'auto';
    appendNodes(wrapper, syntaxTree(text).children); tidySpacing(wrapper); fragment.append(wrapper); return fragment;
  }
  return Object.freeze({render, renderMath, sanitizeStyle, safeURL, decodeEntities, version:'0.8'});
})();

