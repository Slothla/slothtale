"""v0.13.1 patch checks: world-model picker, OpenRouter session_id + cache breakpoints, download fallback."""
import asyncio, json
from playwright.async_api import expect
from browser_common import open_more
from browser_common import open_settings, BrowserSession, ready, configure, import_lina, close_dialogs, send, REPORTS, finish_report, active_chat
from browser_mock import handle, LOG

def chats(): return [b for b in LOG['all'] if 'external fictional state tracker' not in json.dumps(b.get('messages',[{}])[0],ensure_ascii=False)]
def marked(m): return isinstance(m.get('content'),list) and any(isinstance(x,dict) and x.get('cache_control')=={'type':'ephemeral'} for x in m['content'])

async def provider(pg,prov,model):
    await open_settings(pg);await pg.select_option('#provider',prov)
    await pg.fill('#apiKey','sk-offline-test-not-a-real-key');await pg.dispatch_event('#apiKey','change')
    await pg.select_option('#modelPreset',model);await pg.wait_for_timeout(300);await close_dialogs(pg)

async def main():
    checks=[]
    try:
        async with BrowserSession() as s:
            ctx=await s.browser.new_context(viewport={'width':390,'height':780},is_mobile=True,has_touch=True,accept_downloads=True)
            pg=await ctx.new_page();errors=[];pg.on('pageerror',lambda e:errors.append(str(e)))
            await pg.route('**/api.deepseek.com/**',handle);await pg.route('**/openrouter.ai/**',handle)
            await pg.goto(s.origin);await ready(pg);await configure(pg);await import_lina(pg)
            # DeepSeek official: request shape untouched.
            await send(pg,'先看看灯。')
            assert all('session_id' not in b for b in LOG['all']), 'DeepSeek requests must not carry session_id'
            assert not any(marked(m) for b in LOG['all'] for m in b['messages'])
            checks.append('DeepSeek 官方请求不带 session_id，也不加缓存标记')
            chat=await active_chat(pg)
            await provider(pg,'openrouter','deepseek/deepseek-v4.1-flash-1017');n=len(LOG['all'])
            await send(pg,'再检查一次窗户。')
            new=LOG['all'][n:];assert new and all(b.get('session_id')=='mizuki-'+chat['id'] for b in new),[b.get('session_id') for b in new]
            assert not any(marked(m) for b in new for m in b['messages'])
            checks.append('OpenRouter 请求（聊天与追踪器）都带 session_id = mizuki-<对话ID>；DeepSeek 路线不加缓存标记')
            await provider(pg,'openrouter','google/gemini-4-hydrogen');n=len(LOG['all'])
            await send(pg,'外面风更大了。')
            new=LOG['all'][n:];assert new
            tr=[b for b in new if b not in chats()];assert tr and all(b.get('model')=='deepseek/deepseek-v4.1-flash-1214' for b in tr),[b.get('model') for b in tr]
            assert all(b.get('model')=='google/gemini-4-hydrogen' for b in chats()[-1:]),[b.get('model') for b in chats()[-1:]]
            checks.append('聊天选 Gemini 4 Hydrogen、追踪器和辅助模型都留空时，追踪器请求走 DeepSeek V4.1 Flash，聊天仍走 Hydrogen')
            new=[b for b in new if b in chats()]
            for b in new:
                ms=b['messages'];last=max(i for i,m in enumerate(ms) if m['role']=='user')
                assert b.get('session_id')=='mizuki-'+chat['id']
                assert marked(next(m for m in ms if m['role']=='system')),'system block not marked'
                assert isinstance(ms[last]['content'],str),'final user message must stay plain'
                assert sum(marked(m) for m in ms)<=2
            main=[b for b in new if any(m['role']=='assistant' for m in b['messages'][:-1])]
            assert any(marked(m) for b in main for m in b['messages'] if m['role']=='assistant'),'history tail not marked'
            checks.append('Gemini 路线：system 与聊天记录末尾各一个 cache_control 断点，最后一条用户消息保持原样，断点不超过 2 个')
            # World model picker.
            await open_settings(pg);await pg.evaluate("document.querySelectorAll('details').forEach(d=>d.open=true)")
            await pg.click('#basicMenu [value=aux]')
            await pg.locator('#worldProvider').scroll_into_view_if_needed()
            await pg.select_option('#worldProvider','follow');await pg.fill('#trackerModel','');await pg.dispatch_event('#trackerModel','input')
            assert await pg.locator('#worldModel').is_disabled()
            # #519：「实际会使用」统一写成「服务商 · 模型」；世界模型跟随追踪器、追踪器留空跟随辅助模型，所以三行一致。
            t=await pg.locator('#worldEffective').inner_text();assert t.startswith('实际会使用：OpenRouter · deepseek/deepseek-v4.1-flash-1214'),t
            a=await pg.locator('#auxEffective').inner_text();assert a.startswith('实际会使用：OpenRouter · deepseek/deepseek-v4.1-flash-1214') and '相同' not in a,a
            assert await pg.locator('#auxModel').is_hidden();await pg.select_option('#auxPreset','google/gemini-4-hydrogen');await pg.wait_for_function("document.getElementById('auxEffective').textContent.includes('和聊天模型相同')")
            a=await pg.locator('#auxEffective').inner_text();assert '和聊天模型相同' in a,a
            await pg.select_option('#auxPreset','__custom');assert await pg.locator('#auxModel').is_visible();await pg.select_option('#auxPreset','');await pg.wait_for_function("!document.getElementById('auxEffective').textContent.includes('相同')");assert await pg.locator('#auxModel').is_hidden()
            checks.append('辅助模型：留空时 OpenRouter 自动用 DeepSeek V4.1 Flash，填成聊天模型时提示相同；世界模型跟随时显示跟随辅助模型')
            await pg.fill('#trackerModel','z-ai/glm-5.3-flash');await pg.dispatch_event('#trackerModel','input')
            t=await pg.locator('#worldEffective').inner_text();assert t.startswith('实际会使用：OpenRouter · z-ai/glm-5.3-flash') and '相同' not in t,t
            await pg.locator('#trackerModel').blur()
            await pg.wait_for_timeout(300)  # let the previous field save before changing the provider
            await pg.select_option('#worldProvider','deepseek')
            await pg.wait_for_timeout(300)  # renderSettings restores field values after IndexedDB commits
            await expect(pg.locator('#worldProvider')).to_be_enabled()
            assert not await pg.locator('#worldModel').is_disabled()
            opts=await pg.locator('#worldModelPresetList option').evaluate_all('xs=>xs.map(x=>x.value)');assert 'deepseek-flash' in opts,opts
            t=await pg.locator('#worldEffective').inner_text();assert t.startswith('实际会使用：DeepSeek 官方 · '),t
            await pg.wait_for_function("!document.getElementById('worldModel').disabled")
            await pg.fill('#worldModel','deepseek-v4-pro');await pg.dispatch_event('#worldModel','input')
            await pg.locator('#worldModel').blur()
            await expect(pg.locator('#worldEffective')).to_contain_text('deepseek-v4-pro')
            await pg.screenshot(path=str(REPORTS/'v0131_world_model_mobile.png'),full_page=False)
            await close_dialogs(pg)
            checks.append('世界模型：跟随模式禁用输入并显示实际模型（追踪器留空时提示与聊天模型相同）；选服务商后有预设列表')
            # Download fallback inside the chat options sheet.
            await pg.click('#wsOptionsOpen')
            # Hotfix 0.31: the per-chat download keeps its ID and sits at the top level of the chat menu.
            async with pg.expect_download() as d: await pg.locator('#wsChatOptions #exportOne').click()
            assert (await d.value).suggested_filename.endswith('.json')
            panel=pg.locator('#wsChatOptions #mzDownloadPanel');await panel.wait_for(state='visible')
            link=panel.get_by_role('link',name='点此下载');assert (await link.get_attribute('href')).startswith('blob:') and (await link.get_attribute('download')).endswith('.json')
            async with pg.expect_download() as d2: await link.click()
            assert (await d2.value).suggested_filename.endswith('.json')
            await pg.screenshot(path=str(REPORTS/'v0131_download_panel_mobile.png'))
            await panel.get_by_role('button',name='关闭').click();assert not await pg.locator('#mzDownloadPanel').count()
            checks.append('下载当前对话：自动下载照旧，同时在当前弹窗里留下真实下载链接，点击可再次下载，可关闭')
            assert not errors,errors
        finish_report('browser_v0131',checks)
    except Exception as e:
        finish_report('browser_v0131',checks,repr(e));raise
asyncio.run(main())
