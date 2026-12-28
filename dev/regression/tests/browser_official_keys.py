"""Headless Chromium and intercepted official endpoints. All data is synthetic Lina."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from browser_common import USAGE_ACCEPTED
from aux_provider import check_aux_provider
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[3]
ORIGIN = 'http://127.0.0.1:18771/'
MODELS = {'anthropic': 'claude-sonnet-5-5', 'openai': 'gpt-6.2-sol', 'gemini': 'gemini-4-neon'}
HOSTS = {'anthropic': 'api.anthropic.com', 'openai': 'api.openai.com', 'gemini': 'generativelanguage.googleapis.com'}
HEADERS = {'anthropic': 'x-api-key', 'openai': 'authorization', 'gemini': 'x-goog-api-key'}
LINA = '合成 Lina Hart'
# Distinct numbered observations prevent compressing the fixture into repeated filler.
PREFIX = '\n'.join(f'Beacon {i:04d} logged a blue light over the northern reef.' for i in range(520))


def mock_reply(provider, url, body):
    model = MODELS[provider]
    if body is None:
        if provider == 'gemini':
            if 'pageToken=' not in url:
                return {'models': [{'name': 'models/embedding', 'supportedGenerationMethods': ['embedContent']}],
                        'nextPageToken': 'page +2'}
            return {'models': [{'name': 'models/'+model, 'displayName': '合成 Neon', 'inputTokenLimit': 32768,
                                'outputTokenLimit': 8192, 'supportedGenerationMethods': ['generateContent']}]}
        if provider == 'anthropic':
            return {'data': [{'id': model, 'display_name': '合成 Sonnet', 'max_input_tokens': 32768, 'max_tokens': 8192}]}
        return {'data': [{'id': model}, {'id': 'lina-embedding'}]}
    text = 'OK，合成灯塔。'
    stream = body.get('stream') or ':streamGenerateContent' in url
    if provider == 'anthropic':
        usage = dict(input_tokens=20, cache_read_input_tokens=4500, cache_creation_input_tokens=50, output_tokens=12)
        if not stream:
            return dict(model=model, content=[dict(type='text', text=text)], stop_reason='end_turn', usage=usage)
        packets = [('message_start', dict(message=dict(model=model, usage=usage))),
                   ('content_block_delta', dict(delta=dict(type='thinking_delta', thinking='灯塔'))),
                   ('content_block_delta', dict(delta=dict(type='text_delta', text=text))),
                   ('message_delta', dict(delta=dict(stop_reason='end_turn'), usage=dict(output_tokens=12))),
                   ('message_stop', {})]
        return ''.join(f'event: {event}\ndata: {json.dumps(dict(type=event, **data))}\n\n' for event, data in packets)
    if provider == 'gemini':
        payload = dict(modelVersion=model, candidates=[dict(finishReason='STOP', content=dict(
            parts=[dict(thought=True, text='灯塔'), dict(text=text)]))],
            usageMetadata=dict(promptTokenCount=4570, cachedContentTokenCount=4500, thoughtsTokenCount=2, candidatesTokenCount=10))
        return f'data: {json.dumps(payload)}\n\n' if stream else payload
    usage = dict(prompt_tokens=4570, completion_tokens=12, prompt_tokens_details=dict(cached_tokens=4500))
    choice = {'delta' if stream else 'message': dict(content=text), 'finish_reason': 'stop'}
    if stream:
        return ('data: '+json.dumps(dict(model=model, choices=[choice]))+'\n\n'
                'data: '+json.dumps(dict(choices=[], usage=usage))+'\n\ndata: [DONE]\n\n')
    return dict(model=model, choices=[choice], usage=usage)


def select(page, field, value):
    page.select_option('#'+field, value)
    expect(page.locator('#provider')).to_be_enabled()


def configure(page, provider, key, *, mocked):
    page.locator('#setupLater').click()
    page.click('#wsNavItems [data-path=settings]')
    select(page, 'provider', provider)
    expect(page.locator('#customConnection')).to_be_hidden()
    expect(page.locator('#modelPreset')).to_have_value(MODELS[provider])
    presets = {
        'openai': ['gpt-6.2-sol', 'gpt-5.6-sol', 'gpt-6.3-astra'],
        'anthropic': ['claude-sonnet-5-5', 'claude-sonnet-4-6', 'claude-opus-5-5', 'claude-haiku-5-5'],
        'gemini': ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-helium', 'gemini-3.8-flash']
    }
    assert page.locator('#modelPreset option').evaluate_all('os=>os.map(o=>o.value)') == presets[provider]+['__custom']
    page.fill('#apiKey', key)
    page.locator('#apiKey').blur()
    notice = page.locator('#mzChoice[open]')
    expect(notice).to_contain_text('记忆整理')
    notice.get_by_role('button', name='知道了').click()
    page.dispatch_event('#apiKey', 'change')
    expect(notice).to_have_count(0)
    if mocked:
        select(page, 'provider', 'deepseek')
        assert page.input_value('#apiKey') == ''
        select(page, 'provider', provider)
        assert page.input_value('#apiKey') == key
        if provider == 'anthropic':
            select(page, 'modelPreset', 'claude-opus-5-5')
            expect(page.locator('#reasoningOff')).to_have_text('按模型默认')
            select(page, 'modelPreset', MODELS[provider])
        expect(page.locator('#reasoningOff')).to_have_text('关闭' if provider == 'anthropic' else '按模型默认')
    page.click('#testConnection')
    page.wait_for_function("document.getElementById('testResult').textContent.length > 0", timeout=90000)
    connected = '连接成功' in page.inner_text('#testResult')
    select(page, 'modelPreset', '__custom')
    page.click('#model + .model-list-open')
    dialog = page.locator('dialog.model-list[open]')
    expect(dialog.locator('[role=status]')).not_to_contain_text('正在获取', timeout=20000)
    rows = dialog.locator('.model-list-results button')
    listed = rows.count()
    if mocked:
        assert listed == (2 if provider == 'openai' else 1)
        if provider != 'openai':
            expect(rows.first).to_contain_text('上下文 32,768 · 最大输出 8,192')
    match = rows.filter(has_text=MODELS[provider])
    if match.count():
        match.first.click()
    else:
        dialog.get_by_role('button', name='关闭').click()
    expect(page.locator('#provider')).to_be_enabled()
    return connected, listed


def start_lina(page):
    card = {'spec': 'chara_card_v2', 'spec_version': '2.0',
            'data': {'name': LINA, 'description': 'Synthetic Lina, an adult lighthouse keeper. Answer briefly.\n'+PREFIX,
                     'first_mes': '灯塔亮了。', 'scenario': '合成场景，记录灯塔的天气。'}}
    page.click('#wsNavItems [data-path=create]')
    page.set_input_files('#characterFile', dict(name='Lina-synthetic.json', mimeType='application/json',
                                                buffer=json.dumps(card).encode()))
    page.locator('#mzChoice[open]').get_by_role('button', name='故事 / 角色扮演', exact=True).click()
    expect(page.locator('#wsPage h1')).to_contain_text(LINA)
    page.get_by_role('button', name='开始新对话', exact=True).click()
    page.wait_for_function("location.hash.startsWith('#/chat/') || document.getElementById('greetingsDialog').open")
    if page.locator('#greetingsDialog[open]').count():
        page.get_by_role('button', name='使用此开场白').click()
    page.wait_for_selector('#messageBox:visible')
    return page.evaluate('location.hash')


def chat_turn(page, chat, turn, effort, streaming):
    if chat:
        page.evaluate("location.hash='#/settings'")
    page.click('#basicMenu [value=model]')
    select(page, 'reasoning', effort)
    page.click('#basicMenu [value=habits]')
    page.locator('#streaming').set_checked(streaming)
    expect(page.locator('#streaming')).to_be_enabled()
    if chat:
        page.evaluate('chat=>location.hash=chat', chat)
    else:
        chat = start_lina(page)
    page.wait_for_selector('#messageBox:visible')
    before = page.locator('#chatContent .bubble-row').count()
    page.fill('#messageBox', f'第 {turn} 次观测，请用一句话描述海面。')
    page.click('#send')
    page.wait_for_function("""n=>document.querySelector('#errorDialog[open],#mzChoice[open]') ||
        (document.querySelectorAll('#chatContent .bubble-row').length>=n+2 &&
         !document.getElementById('send').disabled && !document.getElementById('streamRow'))""", arg=before, timeout=90000)
    assert not page.locator('#errorDialog[open],#mzChoice[open]').count()
    return chat


def check(browser, provider, html, reports):
    page = browser.new_page(service_workers='block', viewport={'width': 1280, 'height': 850})
    page.add_init_script(USAGE_ACCEPTED)
    page.set_default_timeout(10000)
    key = 'synthetic-only-'+provider
    calls, errors = [], []
    page.on('pageerror', lambda e: errors.append(str(e)))

    def respond(route):
        request = route.request
        if request.url == ORIGIN:
            return route.fulfill(path=html, content_type='text/html; charset=utf-8')
        if urlsplit(request.url).hostname != HOSTS[provider]:
            return route.abort()
        assert key not in request.url
        assert request.headers[HEADERS[provider]] == ('Bearer ' if provider == 'openai' else '')+key
        if provider == 'gemini':
            assert request.headers.get('referer') == ORIGIN
        data = request.post_data_json
        calls.append((request.url, data))
        response = mock_reply(provider, request.url, data)
        if isinstance(response, str):
            route.fulfill(body=response, content_type='text/event-stream')
        else:
            route.fulfill(json=response)

    page.route('**/*', respond)
    page.goto(ORIGIN)
    connected, listed = configure(page, provider, key, mocked=True)
    assert connected and listed
    page.set_viewport_size({'width': 390, 'height': 844})
    assert page.locator('#provider').is_visible()
    page.locator('#provider').scroll_into_view_if_needed()
    page.screenshot(path=reports/f'official-{provider}-390.png', mask=[page.locator('#apiKey')])
    page.set_viewport_size({'width': 1280, 'height': 850})
    chat = None
    for n, (effort, stream) in enumerate([('low', True), ('off', False)], 1):
        chat = chat_turn(page, chat, n, effort, stream)
        expect(page.locator('#chatContent')).to_contain_text('合成灯塔')
    posts = [(url, data) for url, data in calls if data]
    assert len(posts) == 3 and not errors, (len(posts), errors)
    assert [data.get('stream', ':streamGenerateContent' in url) for url, data in posts] == [False, True, False]
    if provider == 'gemini':
        a, b = [data for _, data in posts[1:]]
        assert a['systemInstruction'] == b['systemInstruction']
        assert a['contents'][:-1] == b['contents'][:len(a['contents'])-1]
        assert a['generationConfig']['thinkingConfig']['thinkingLevel'] == 'low'
        assert 'thinkingLevel' not in b['generationConfig']['thinkingConfig']
    page.close()


if __name__ == '__main__':
    app = Path(os.environ.get('MIZUKI_HTML', ROOT/'release/index.html'))
    reports = ROOT/'dev/regression/reports'
    reports.mkdir(exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, executable_path=os.environ.get('MIZUKI_CHROME') or None)
        for provider in MODELS:
            check(browser, provider, app, reports)
            print('PASS', provider, 'model list, key isolation, billing notice, effort, SSE and JSON', flush=True)
        check_aux_provider(browser, app, reports)
        browser.close()
