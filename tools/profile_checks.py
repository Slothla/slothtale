import hashlib, json, re, subprocess
from html.parser import HTMLParser
from assemble import SRC, profile_files, fragment_bytes, stamp_build

BANNED = ('siteLibraryEnabledV028', '/library', '/admin', 'mzAdminPanel', '组内', '站长管理', '受邀成员')
LOCAL_IDENTIFIERS = ('mzApi', 'mzMe', 'mzManifest')
LOCAL_HEADER = 'X-Mizuki-Account'
LOCAL_PATHS = ('/chats', '/cards', '/companion', '/library', '/admin', '/me')
LOCAL_WORDS = ('小站', '云端', '同步')
# Exact-case text that must not appear anywhere in the shipped public and local artifacts:
# the full OD product name and AI attribution in comments. Model names used as features
# (model lists, import formats, cache notes) do not match these spellings.
OPEN_SOURCE_NAME = ('Our'+'Dream')
OPEN_SOURCE_ATTRIBUTIONS = tuple('('+name+')' for name in ('Claude','Codex','GPT','Gemini')) + ('Claude '+'acceptance','acceptance '+'fix')
LOCAL_EXEMPTIONS = {
    # The two approved first-use disclosures describe optional sync destinations.
    'ui/usage_notice.js': 'a976eb2172900a21b0523c42e00bf4b23076b3a149559d138b5c048c2740cb95',
    'data/08199_release_changes.js': '7907dcf48be47a40b19857ad8dc1c3fc0fa9a35d3ab0858facfab79bb179cd28',
    'sandbox/16945_shared_core.js': '228fb32046bbc8fb4878fa268b248aef2e3271aa3a2db00aa92f2261f89b6fd3',
    'sandbox/17401_serialized_bootstrap.js': 'fd2c7a30819aa9e94bc8ce4cc37cdf359d645a2f484ef4d54fd75de41724d896',
    'scripts/21262_mirror_coalescing.js': '7e00f256e4ea43f2383a52388d34ffad5ebf27592d8f66735368c6e1d8db396d',
}
JS_SCAN = r"""
const fs = require('node:fs');
const vm = require('node:vm');
const [parser, mode, scripts, identifiers, paths, header, uiCalls] = JSON.parse(fs.readFileSync(0, 'utf8'));
const acorn = vm.runInNewContext(parser + '\nmakeAcornV0291()');
const hits = Object.fromEntries([...identifiers, ...paths].map(word => [word, 0]));
const strings = [];
let continuations = 0;
let uiHits = 0;
function* astNodes(root) {
    const pending = [root];
    while (pending.length) {
        const node = pending.pop();
        yield node;
        for (const child of Object.values(node)) {
            if (Array.isArray(child)) {
                for (const entry of child) {
                    if (entry?.type) pending.push(entry);
                }
            } else if (child?.type) {
                pending.push(child);
            }
        }
    }
}

if (header) hits[header] = 0;
for (const [kind, code] of scripts) {
    const options = {ecmaVersion: 'latest', sourceType: kind === 'module' ? 'module' : 'script'};
    if (mode === 'interface') {
        for (const node of astNodes(acorn.parse(code, options))) {
            if (node.type !== 'CallExpression' && node.type !== 'NewExpression') continue;
            if (node.callee.type !== 'Identifier' || !Object.hasOwn(uiCalls, node.callee.name)) continue;
            const argument = node.arguments[uiCalls[node.callee.name]];
            if (!argument) continue;
            for (const part of astNodes(argument)) {
                const value = part.type === 'Literal' ? part.value :
                    part.type === 'TemplateElement' ? (part.value.cooked ?? part.value.raw) : null;
                if (typeof value === 'string') uiHits += value.split(('Our'+'Dream')).length - 1;
            }
        }
        continue;
    }
    let previous;
    for (const token of acorn.tokenizer(code, options)) {
        const label = token.type.label;
        const value = token.value;
        if (mode === 'strings') {
            if (['string', 'template', 'invalidTemplate'].includes(label)) {
                const raw = code.slice(token.start, token.end);
                if (/(?:^|[^\\])(?:\\\\)*\\(?:\r\n|[\r\n\u2028\u2029])/.test(raw)) continuations++;
                if (typeof value === 'string') strings.push(value);
            }
            continue;
        }
        if ((label === 'name' || label === 'privateId') && identifiers.includes(value)) {
            hits[value]++;
        }
        if (header && typeof value === 'string' && (label === 'string' || label === 'template')) {
            // Count decoded occurrences missed by the raw page scan.
            const raw = code.slice(token.start, token.end);
            hits[header] += Math.max(0, value.split(header).length - raw.split(header).length);
        }
        if (typeof value === 'string' && (label === 'string' || (label === 'template' && previous === '`'))) {
            for (const path of paths) {
                if (value === path || value.startsWith(path + '/') || value.startsWith(path + '?')) {
                    hits[path]++;
                }
            }
        }
        previous = label;
    }
}
const result = {interface: uiHits, boundaries: hits, strings: {strings, continuations}};
process.stdout.write(JSON.stringify(result[mode]));
"""
def sha(data):
    return hashlib.sha256(data).hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


class Scripts(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.kind = None
        self.javascript = []
    def handle_starttag(self, tag, attrs):
        if tag == 'script':
            self.kind = dict(attrs).get('type', 'text/javascript').lower()
    def handle_data(self, content):
        if self.kind in ('text/javascript', 'application/javascript', 'module', ''):
            self.javascript.append((self.kind, content))
        elif self.kind == 'application/json':
            json.loads(content)
    def handle_endtag(self, tag):
        if tag == 'script':
            self.kind = None


class InterfaceText(Scripts):
    def __init__(self):
        super().__init__()
        self.convert_charrefs = True
        self.in_script_or_style = False
        self.hits = 0

    def handle_starttag(self, tag, attrs):
        super().handle_starttag(tag, attrs)
        if tag in ('script', 'style'):
            self.in_script_or_style = True

    def handle_endtag(self, tag):
        super().handle_endtag(tag)
        if tag in ('script', 'style'):
            self.in_script_or_style = False

    def handle_data(self, content):
        if self.in_script_or_style:
            super().handle_data(content)
        else:
            self.hits += content.count(('Our'+'Dream'))


def executable_scripts(*pages):
    javascript = []
    for data in pages:
        parser = Scripts()
        parser.feed(data.decode('utf-8'))
        parser.close()
        javascript.extend(parser.javascript)
    return javascript


def local_artifact_fragments(data, manifest):
    """Split the shipped bytes at the local projection's fragment boundaries."""
    chunks = []
    offset = 0
    projections = [(name, fragment_bytes(name, 'local', [])) for name in profile_files('local', manifest)]
    # The build token is stamped with a same-length fingerprint of the whole page; compare against that.
    expected = stamp_build(b''.join(projected for _, projected in projections))
    for name, projected in projections:
        projected = expected[offset:offset+len(projected)]
        raw = data[offset:offset+len(projected)]
        require(raw == projected, f'Local fragment mismatch: {name}')
        chunks.append((name, raw))
        offset += len(raw)
    require(offset == len(data), 'Local fragment length mismatch')
    return chunks


def scan_js(scripts, *, mode, identifiers=(), paths=(), header=None, ui_calls=None):
    require(mode in ('boundaries', 'strings', 'interface'), f'Unknown JS scan mode: {mode}')
    require(mode != 'interface' or ui_calls is not None, 'Interface scan needs ui_calls')
    parser = (SRC / 'vendor/17105_acorn_factory.js').read_text(encoding='utf-8')
    inputs = [parser, mode, scripts, identifiers, paths, header, ui_calls]
    result = subprocess.run(['node', '-e', JS_SCAN], input=json.dumps(inputs),
                            encoding='utf-8', stdout=subprocess.PIPE, check=True)
    return json.loads(result.stdout)


def scan_interface_text(*pages):
    calls = {'appError': 0, 'showToast': 0, 'siteConfirm': 0, 'Option': 0, 'wsButton': 1, 'wsEl': 2}
    javascript = []
    hits = 0
    for data in pages:
        parser = InterfaceText()
        parser.feed(data.decode('utf-8'))
        parser.close()
        javascript.extend(parser.javascript)
        hits += parser.hits
    return hits + scan_js(javascript, mode='interface', ui_calls=calls)


def scan_local(fragments, sandbox):
    """Scan projected fragment bytes and the executable scripts in both pages."""
    pages = (b''.join(raw for _, raw in fragments), sandbox)
    hits = scan_js(executable_scripts(*pages), mode='boundaries',
                   identifiers=LOCAL_IDENTIFIERS, paths=LOCAL_PATHS, header=LOCAL_HEADER)
    hits[LOCAL_HEADER] += sum(data.count(LOCAL_HEADER.encode()) for data in pages)
    hits.update({word: sandbox.count(word.encode()) for word in LOCAL_WORDS})
    exempted = {}
    for name, raw in fragments:
        counts = {word: raw.count(word.encode()) for word in LOCAL_WORDS}
        # Only the name of the empty settings section appears in the local client.
        if name == 'ui/19777_presentation_layout.js':
            placeholder = "sync=settingsGroupV028(root,'syncSettingsV030',t('同步'))".encode()
            if raw.count(placeholder) == 1:
                counts['同步'] -= 1
        # Dictionary copies of the same two disclosures and the empty section label.
        if name == 'i18n/en_shell.js':
            notice = (SRC / 'ui/usage_notice.js').read_text(encoding='utf-8')
            for key in re.findall(r"t\('([^'\n]*同步[^'\n]*)',", notice) + ['同步']:
                literal = json.dumps(key, ensure_ascii=False).encode() + b':'
                if raw.count(literal) == 1:
                    counts['同步'] -= 1
        digest = LOCAL_EXEMPTIONS.get(name)
        if digest and sha(raw) == digest and sha((SRC / name).read_bytes()) == digest:
            exempted[name] = {'sha256': digest, 'hits': counts}
        else:
            for word, count in counts.items():
                hits[word] += count
    require(len(exempted) == len(LOCAL_EXEMPTIONS), 'Local exemption fragment or SHA mismatch')
    return hits, exempted


def require_local_clean(hits):
    require(not any(hits.values()), f'Local output contains forbidden words: {hits}')


def scan_open_source(files):
    """Count the forbidden open-source text in the raw bytes of every shipped file."""
    hits = {}
    for word in (OPEN_SOURCE_NAME, *OPEN_SOURCE_ATTRIBUTIONS):
        found = {name: data.count(word.encode()) for name, data in files.items()}
        hits[word] = {name: count for name, count in found.items() if count}
    return hits


def require_open_source_clean(profile, hits):
    names = {word: found for word, found in hits.items() if word == OPEN_SOURCE_NAME and found}
    require(not names, f'{profile}: output contains the full OD product name: {names}')
    comments = {word: found for word, found in hits.items() if word != OPEN_SOURCE_NAME and found}
    require(not comments, f'{profile}: output contains AI attribution comments: {comments}')


def file_inventory(folder):
    return {path.relative_to(folder).as_posix(): path.read_bytes()
            for path in sorted(folder.rglob('*')) if path.is_file()}


def check_embedded_pdf(page):
    engine = (SRC / 'data/21332_attachment_pdf_engine.html').read_bytes()
    require(page.count(engine) == 1, 'Embedded PDF engine mismatch')


from html import unescape
from pathlib import Path
WORKER_ESCAPES = {
    'worker_unicode_escapes': re.compile(rb'\\u[0-9a-fA-F]{4}|\\u\{'),
    'worker_hex_escapes': re.compile(rb'\\x[0-9a-fA-F]{2}'),
}
EMAIL = re.compile(rb"[A-Z0-9._%+-]+@([A-Z0-9.-]+\.[A-Z]{2,})", re.IGNORECASE)
EXAMPLE_DOMAINS = (b'example.com', b'example.test')
PUBLIC_VARS = {
    'TEAM_DOMAIN': 'https://YOUR-TEAM.cloudflareaccess.com',
    'AUD': 'REPLACE_WITH_ACCESS_APPLICATION_AUD',
}
ZERO_UUID = '00000000-0000-0000-0000-000000000000'
PUBLIC_SITE_WORDS = (*BANNED,'SITE_FEATURES','ADMIN_EMAILS','cruis'+'topia','sloth-rp'+'-site')

def check_site(files):
    configuration = json.loads(files['wrangler.jsonc'])
    require(not {'routes', 'account_id'} & configuration.keys(),
            'site-public/wrangler.jsonc: routes and account_id are forbidden')
    require(configuration.get('vars') == PUBLIC_VARS, 'site-public vars must use the public placeholders')
    require(configuration.get('keep_vars') is True, 'site-public must preserve configured vars')
    databases = configuration.get('d1_databases', [])
    require(len(databases) == 1 and databases[0].get('database_id') == ZERO_UUID,
            'site-public database ID must use the zero UUID')

    hits = dict.fromkeys((*PUBLIC_SITE_WORDS, *WORKER_ESCAPES, 'worker_line_continuations', 'non_example_emails'), 0)
    for name, data in files.items():
        found = hits.copy()
        views = [data]
        if name == 'worker.mjs':
            decoded = scan_js([('module', data.decode('utf-8'))], mode='strings')
            views.extend(value.encode('utf-8', errors='surrogatepass') for value in decoded['strings'])
            found.update({key: len(pattern.findall(data)) for key, pattern in WORKER_ESCAPES.items()})
            found['worker_line_continuations'] = decoded['continuations']
        elif name == 'wrangler.jsonc':
            views.append(json.dumps(configuration, ensure_ascii=False).encode('utf-8', errors='surrogatepass'))
        elif Path(name).suffix in ('.html', '.md', '.txt'):
            views.append(unescape(data.decode('utf-8')).encode('utf-8'))
        for view in views:
            lowered = view.lower()
            for word in PUBLIC_SITE_WORDS:
                found[word] = max(found[word], lowered.count(word.lower().encode()))
            emails = sum(not any(domain == example or domain.endswith(b'.' + example) for example in EXAMPLE_DOMAINS)
                         for domain in (match[1].lower() for match in EMAIL.finditer(view)))
            found['non_example_emails'] = max(found['non_example_emails'], emails)
        violations = {key: value for key, value in found.items() if value}
        require(not violations, f'site-public/{name}: forbidden content {violations}')
