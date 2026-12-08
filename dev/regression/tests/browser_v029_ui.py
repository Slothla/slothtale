"""F/G real Chromium acceptance; all card text and images are synthetic Lina data.

No browser results are fabricated when Chromium is unavailable. Model/network
responses use existing offline fixtures; the app, opaque frames, DOM, viewport,
native modal focus and IndexedDB are real.
"""
import asyncio
import json
from playwright.async_api import expect
from browser_common import REPORTS, finish_report, start_role_chat
from browser_v016 import act
from browser_v025_cache import CacheModel, BRIDGE as CACHE_BRIDGE
from browser_v026_mvu import BRIDGE as MVU_BRIDGE
from browser_v026_plugins import PluginHandler
from browser_v026_support import V026BrowserSession, init_v026
from browser_v0282_panel import panel_frame

SMALL='<section id="lina-small-status"><h3>Lina 合成状态</h3><p>体力 100</p><progress value="75" max="100"></progress><button>查看</button></section>'
LARGE='<section id="lina-game-status" style="min-height:2000px"><h3>Lina 合成游戏界面</h3><label>航线名称<input id="lina-route-name" type="text"></label><button>开始</button><button>设置</button></section>'
DYNAMIC='''<section id="lina-dynamic-status"><h3>Lina 合成状态</h3><p>体力 100</p><button id="lina-add-input">打开操作界面</button></section><script>document.getElementById('lina-add-input').onclick=()=>{const input=document.createElement('input');input.id='lina-runtime-input';input.placeholder='合成输入';document.getElementById('lina-dynamic-status').append(input);};</script>'''
EXTRA=CACHE_BRIDGE+MVU_BRIDGE+r'''
Object.assign(v016,{
 replaceStatus029:async html=>{
  await roleWriteV027(currentCharacter.id,c=>{c.cardV2.data.extensions.regex_scripts[0].replaceString=html;},'card-save');
  resetChatWindowV024();renderAll();
 },
 prepareInteractive029:async()=>{const c=currentCharacter;await scriptSaveTrustV027(c,true);await scriptSavePermissionV026(c,{run:true});scriptScheduleV026();},
 setting029:async()=>({placement:(await db.getCharacter(currentCharacter.id)).tavern?.statusPlacementV029,chatId:currentChat?.id}),
 photoDialog029:()=>{
  const canvas=document.createElement('canvas');canvas.width=960;canvas.height=600;const g=canvas.getContext('2d');
  g.fillStyle='#cee8ec';g.fillRect(0,0,960,600);g.fillStyle='#356274';g.fillRect(410,120,140,380);g.fillStyle='#f9de8d';g.fillRect(380,90,200,70);
  g.font='32px sans-serif';g.fillStyle='#20343c';g.fillText('Lina synthetic reference',250,560);
  const src=canvas.toDataURL('image/jpeg',.9);
  const role={...currentCharacter,photoAppearance:{description:'合成灯塔参考照',references:[{id:'lina-synthetic-ref',name:'Lina 合成参考照.jpg',data:src,thumb:src}]}};
  renderPhotoReferencePick(role,{id:'synthetic-reference-model',references:4});$('photoModelLine').textContent='合成图片预览测试';$('photoDialog').showModal();
  return {source:src,selected:[...photoReferenceSelection.selected.keys()]};
 },
 photoSelection029:()=>[...photoReferenceSelection.selected.keys()],
});
'''


def card():
    return {'spec':'chara_card_v2','spec_version':'2.0','data':{
        'name':'Lina v029 界面合成卡','description':'成年灯塔管理员，合成自动验收数据。','personality':'冷静。','scenario':'虚构港口。',
        'first_mes':'Lina 打开合成游戏界面。\n<StatusPlaceHolderImpl/>','mes_example':'','creator_notes':'合成数据，不包含私人角色卡。',
        'extensions':{'regex_scripts':[{'id':'lina-v029-status','scriptName':'Lina 合成状态区域','findRegex':'/<StatusPlaceHolderImpl\\s*\\/>/g','replaceString':LARGE,'placement':[2],'markdownOnly':True}]}
    }}


async def shot(page,name):
    assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    await page.screenshot(path=str(REPORTS/f'v029_{name}_Lina.png'),animations='disabled')


async def set_location(page,rid,value,chat_id):
    await act(page,'go','character/'+rid+'/compat')
    select=page.get_by_label('状态栏放在',exact=True)
    await select.select_option(value)
    await page.get_by_role('button',name='保存状态栏位置',exact=True).click()
    await page.wait_for_function('(value)=>v016.setting029().then(v=>v.placement===value)',arg=value)
    # An untouched greeting-only chat is a draft and is discarded when leaving chat routes (existing behaviour),
    # so return through the role page and start a fresh greeting chat instead of reopening chat_id.
    await act(page,'go','character/'+rid);await start_role_chat(page)


async def main():
    checks=[]
    try:
        async with V026BrowserSession(enhanced=False,header=True,handler=PluginHandler) as server:
            page,errors=await init_v026(server,CacheModel(),extra_bridge=EXTRA)
            rid=await act(page,'seedMvu026',card())
            await start_role_chat(page)
            inline=page.locator('.status-inline-v029:not([hidden])')
            await expect(inline).to_be_visible()
            await expect(page.locator('.status-sidebar-v028:not([hidden])')).to_have_count(0)
            assert (await inline.bounding_box())['width']>328
            assert await page.evaluate("document.querySelector('[data-status-panel-v028]').getBoundingClientRect().height>1032")
            chat_id=(await act(page,'setting029'))['chatId']
            await shot(page,'status_large_desktop')
            checks.append('F synthetic 2000 px game UI with form remains expanded in chat at desktop width')

            await act(page,'replaceStatus029',SMALL)
            await expect(page.locator('.status-sidebar-v028:not([hidden])')).to_be_visible()
            await expect(page.locator('.status-inline-v029:not([hidden])')).to_have_count(0)
            await shot(page,'status_small_desktop')
            checks.append('F ordinary key/value and progress panel with one action stays in the sidebar')

            await set_location(page,rid,'chat',chat_id)
            await expect(page.locator('.status-inline-v029:not([hidden])')).to_be_visible()
            await set_location(page,rid,'sidebar',chat_id)
            await act(page,'replaceStatus029',LARGE)
            await expect(page.locator('.status-sidebar-v028:not([hidden])')).to_be_visible()
            await set_location(page,rid,'auto',chat_id)
            await expect(page.locator('.status-inline-v029:not([hidden])')).to_be_visible()
            checks.append('F actual compatibility setting saves in IndexedDB and overrides either automatic decision')

            await act(page,'replaceStatus029',DYNAMIC)
            await act(page,'prepareInteractive029')
            frame=await panel_frame(page,'#lina-add-input')
            await expect(page.locator('.status-sidebar-v028:not([hidden])')).to_be_visible()
            await frame.locator('#lina-add-input').click()
            await expect(frame.locator('#lina-runtime-input')).to_be_visible()
            await expect(page.locator('.status-inline-v029:not([hidden])')).to_be_visible()
            checks.append('F an opaque running view adding a form is reclassified through its validated snapshot callback')

            await page.set_viewport_size({'width':390,'height':780})
            shell=page.locator('.status-shell-v028:not([hidden])')
            await expect(shell).to_be_visible()
            await expect(shell).not_to_have_attribute('open','')
            await expect(page.locator('.status-sidebar-v028:not([hidden])')).to_have_count(0)
            await shell.locator(':scope > summary').click()
            await expect(shell).to_have_attribute('open','')
            await shot(page,'status_390')
            checks.append('F 390 px retains the previous collapsed message status UI and can be expanded')

            await page.set_viewport_size({'width':1366,'height':860})
            data=await act(page,'photoDialog029')
            checkbox=page.locator('#photoReferencePick input[type=checkbox]')
            preview=page.get_by_role('button',name='预览参考照：Lina 合成参考照.jpg',exact=True)
            await expect(checkbox).to_be_checked()
            await preview.click()
            await expect(page.locator('#attachmentPreview[open]')).to_be_visible()
            await expect(page.locator('#attachmentPreviewBody img')).to_have_attribute('src',data['source'])
            assert await act(page,'photoSelection029')==data['selected']
            await expect(checkbox).to_be_checked()
            await shot(page,'reference_preview_desktop')
            await page.keyboard.press('Escape')
            await expect(preview).to_be_focused()
            await checkbox.uncheck()
            assert await act(page,'photoSelection029')==[]
            await preview.focus();await page.keyboard.press('Enter')
            await expect(page.locator('#attachmentPreview[open]')).to_be_visible()
            await expect(checkbox).not_to_be_checked()
            assert await act(page,'photoSelection029')==[]
            await page.set_viewport_size({'width':390,'height':780})
            await shot(page,'reference_preview_390')
            await page.keyboard.press('Escape')
            await expect(page.locator('#photoDialog[open]')).to_be_visible()
            await shot(page,'reference_picker_390')
            checks.append('G mouse and keyboard preview show the local original; neither selects nor deselects; Escape restores focus; 390 px fits')
            assert not errors,errors
            await page.context.close()
        finish_report('browser_v029_ui',checks)
    except Exception as error:
        finish_report('browser_v029_ui',checks,repr(error));raise


if __name__=='__main__':asyncio.run(main())
