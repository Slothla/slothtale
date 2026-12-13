"""v0.28.2: a role script refreshes its panel from VARIABLE_UPDATE_ENDED (synthetic Lina card only).

Before the fix Mizuki.setPanelHtml was refused inside the variable transaction, so a card whose
script redraws its panel after each MVU update kept showing its first snapshot.
Also checks the panel title and local-time script log rows.
"""
import asyncio, json
from playwright.async_api import expect
from browser_common import REPORTS, finish_report, start_role_chat
from browser_v016 import act
from browser_v026_host import BRIDGE
from browser_v026_plugins import PluginHandler, PluginModel
from browser_v026_support import V026BrowserSession, init_v026

SCRIPT = r'''(async()=>{
 let parentProbe='parent ?';try{const r=globalThis.parent||globalThis;r.__LINA_PANEL_RT__={n:1};parentProbe=r.__LINA_PANEL_RT__.n===1?'parent ok':'parent bad';}catch(e){parentProbe='parent err '+e.name;}
 const draw=async(note)=>{const v=await getVariables({type:'chat'});const t=v?.stat_data?.clock?.[0]??'?';
  try{await Mizuki.setPanelHtml('<div id="lina-panel-clock">Lina 时钟 '+t+'</div><div id="lina-panel-note">'+note+'</div><div id="lina-panel-parent">'+parentProbe+'</div>');}catch(e){await Mizuki.setPanelHtml('<div id="lina-panel-error">'+String(e&&e.message||e)+'</div>');}};
 await draw('init');
 eventOn(Mvu.events.VARIABLE_UPDATE_ENDED,()=>draw('ended'));
})();'''

def card():
    return {'spec': 'chara_card_v2', 'spec_version': '2.0', 'data': {
        'name': 'Lina Panel Synthetic', 'description': 'Lina is a 26-year-old fictional lighthouse keeper. Synthetic acceptance fixture.',
        'personality': 'Precise.', 'scenario': 'A synthetic test room.', 'first_mes': 'Lina 抬头看了看钟。', 'mes_example': '',
        'creator_notes': 'Synthetic; no private data.', 'system_prompt': '', 'post_history_instructions': '', 'alternate_greetings': [], 'tags': ['synthetic'],
        'character_book': {'entries': [{'id': 0, 'name': '[InitVar] synthetic', 'comment': '[InitVar] synthetic',
            'content': json.dumps({'clock': ['18:40', '时间']}, ensure_ascii=False), 'enabled': True, 'constant': True, 'keys': []}]},
        'extensions': {'tavern_helper': {'scripts': [{'type': 'script', 'id': 'lina-panel', 'name': 'Lina 面板', 'enabled': True, 'content': SCRIPT}]}}}}

EXTRA = BRIDGE + r'''
Object.assign(v016,{
 preparePanel0282:async id=>{const meta=document.createElement('meta');meta.name='mizuki-site';meta.content='1';document.head.append(meta);
  await tavernInstallDefaultsV027();let c=await db.getCharacter(id);c.tavern={...c.tavern,mvu:true};await db.putCharacter(c);currentCharacter=c;
  await scriptSaveTrustV027(c,true);await scriptSavePermissionV026(c,{run:true,generate:true,editHistory:true});return true;},
 logs0282:()=>JSON.stringify((scriptLogsV026.get(currentCharacter.id)||[]).slice(-3)),
});
'''

async def panel_frame(page, selector):
    for _ in range(150):
        for frame in page.frames:
            if frame == page.main_frame: continue
            try:
                if await frame.locator(selector).count(): return frame
            except Exception: pass
        await asyncio.sleep(.1)
    raise AssertionError('no panel frame ' + selector)

async def main():
    checks = []
    try:
        async with V026BrowserSession(enhanced=False, handler=PluginHandler) as server:
            model = PluginModel(); page, errors = await init_v026(server, model, extra_bridge=EXTRA)
            rid = await act(page, 'cacheSeed025', card())
            await act(page, 'preparePanel0282', rid)
            await start_role_chat(page)
            panel_button=page.locator('#wsRolePanelOpen')
            if await panel_button.count():
                await expect(panel_button).to_have_attribute('aria-label','角色面板')
                await panel_button.click()
            else:
                await expect(page.locator('#scriptPanelV026 > summary')).to_have_text('角色面板')
            frame = await panel_frame(page, '#lina-panel-clock')
            await expect(frame.locator('#lina-panel-clock')).to_have_text('Lina 时钟 18:40')
            await expect(frame.locator('#lina-panel-parent')).to_have_text('parent ok')
            checks.append('Role panel is titled 角色面板; the script draws its first snapshot and can keep state on window.parent (SillyTavern pattern) without SecurityError')
            for before, after in (('18:40', '18:45'), ('18:45', '19:10')):
                model.reply = f"Lina 看了看钟。\n<UpdateVariable>\n_.set('clock','{before}','{after}');//时间推进\n</UpdateVariable>"
                await page.fill('#messageBox', '现在几点？'); await page.click('#send')
                await page.wait_for_function('v016.idle026()', timeout=60000)
                frame = await panel_frame(page, '#lina-panel-clock')
                await expect(frame.locator('#lina-panel-clock')).to_have_text('Lina 时钟 ' + after, timeout=10000)
                assert not await frame.locator('#lina-panel-error').count()
            checks.append('Mizuki.setPanelHtml from a VARIABLE_UPDATE_ENDED listener redraws the panel on every MVU update')
            if await panel_button.count():
                await expect(panel_button).to_have_attribute('aria-expanded', 'false')
                await panel_button.click()
            # v0.28.4: a tall card view grows its frame (cap 8000 px), so the wheel scrolls the outer container.
            await frame.evaluate("()=>Mizuki.setPanelHtml('<div id=\\'lina-tall\\' style=\\'height:4000px;background:linear-gradient(#fee,#eef)\\'>tall</div>')")
            frame = await panel_frame(page, '#lina-tall')
            await page.wait_for_function("()=>{const f=document.querySelector('#scriptPanelV026 iframe');return f&&f.getBoundingClientRect().height>=3900}")
            outer = "()=>{const f=document.querySelector('#scriptPanelV026 iframe');let n=f.parentElement;while(n&&n!==document.body){const oy=getComputedStyle(n).overflowY;if((oy==='auto'||oy==='scroll')&&n.scrollHeight>n.clientHeight+1)return n.scrollTop;n=n.parentElement}return (document.scrollingElement||document.documentElement).scrollTop}"
            await frame.evaluate("()=>{const se=document.scrollingElement||document.documentElement;se.scrollTop=se.scrollHeight}")
            before = await page.evaluate(outer)
            box = await page.locator('#scriptPanelV026 iframe').bounding_box()
            await page.mouse.move(box['x'] + box['width'] / 2, box['y'] + min(box['height'] - 20, 300))
            for _ in range(4):
                await page.mouse.wheel(0, 400); await asyncio.sleep(.15)
            await page.wait_for_function("(b)=>(" + outer + ")()>b", arg=before, timeout=5000)
            checks.append('A 4000 px card view is shown at full height and the wheel scrolls the outer container (one scroll area)')
            await page.screenshot(path=str(REPORTS / 'v0282_panel_Lina.png'))
            assert not errors, errors
        finish_report('browser_v0282_panel', checks)
    except BaseException as error:
        finish_report('browser_v0282_panel', checks, repr(error)); raise

if __name__ == '__main__':
    asyncio.run(main())
