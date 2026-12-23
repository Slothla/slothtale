"""A/B/D/F/G real Chromium acceptance. Synthetic Lina only; no real API calls.
Run with the shipped build and a real default Chromium. No browser gate is stubbed.
The screenshots are produced only after the visible assertions pass.
"""
import asyncio
import json
from playwright.async_api import expect
from browser_common import REPORTS, finish_report, start_role_chat, open_settings
from browser_v016 import act
from browser_v025_cache import CacheModel, BRIDGE as CACHE_BRIDGE
from browser_v026_mvu import BRIDGE as MVU_BRIDGE
from browser_v026_plugins import PluginHandler
from browser_v026_support import V026BrowserSession, init_v026

PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLs0AAAAASUVORK5CYII='
EXTRA=CACHE_BRIDGE+MVU_BRIDGE+r'''
Object.assign(v016,{
 appearanceWrite028:async(source)=>{await roleWriteV027(currentCharacter.id,role=>{role.photoAppearance={description:'',style:'',references:[]};role.supplement='synthetic '+source;},source);return db.getCharacter(currentCharacter.id);},
 appearanceLogs028:()=>db.getMeta(MizukiAppearanceGuardV028.key),
 localBuild028:()=>typeof mzMe==='undefined',
 diagnostics028:rows=>renderDiagnosticsV028(currentChat,rows),
 sameDiagnostics028:()=>renderDiagnosticsV028(currentChat,[{code:'budget',id:1,message:'未选入：合成灯塔'},{code:'regex_timeout',id:2,message:'合成正则被跳过'}]),
 showAppearanceLog028:showAppearanceLogV028,
 seedLong028:async()=>{
  const avatar='''+json.dumps(PNG)+r''';
  currentCharacter.avatar=avatar;state.settings.userAvatarV028=avatar;
  await db.putCharacter(currentCharacter,'avatar-save');await persistSettings();
  currentChat.messages=Array.from({length:320},(_,i)=>({id:'lina-long-'+i,role:i%2?'assistant':'user',content:'Lina 合成长对话 '+i+'：检查灯塔和潮汐。\n\n'+('合成的海风与日记。'.repeat(12)),createdAt:iso()}));
  currentChat.messages.at(-1).content+='\n<StatusPlaceHolderImpl/>';
  delete currentChat.draft;await persistChat();resetChatWindowV024();renderAll();return currentChat.id;
 },
 asyncLayout028:()=>{const host=document.querySelector('#chatContent .bubble-row:last-child .content');const img=document.createElement('img');img.id='late-image-v028';img.alt='Lina 合成加载图片';img.src='''+json.dumps(PNG)+r''';img.style.width='140px';img.style.height='220px';host.append(img);setTimeout(()=>{img.style.height='460px';},80);},
 prepareStatus028:async id=>{const c=await db.getCharacter(id);await scriptSaveTrustV027(c,true);await scriptSavePermissionV026(c,{run:true});},
 clearStatus028:async()=>{await roleWriteV027(currentCharacter.id,c=>{c.cardV2.data.extensions.regex_scripts=[];c.tavern={...c.tavern,mvu:false};},'card-save');currentChat.messages=currentChat.messages.map(m=>({...m,content:m.content.replace(/<StatusPlaceHolderImpl\/>/g,'')}));resetChatWindowV024();renderAll();},
});
'''


def card():
    panel='<section id="lina-status-v028"><h3>Lina 合成状态</h3><p id="status-hp">体力 100</p><button id="status-check">查看</button><script>document.getElementById("status-check").onclick=()=>document.getElementById("status-hp").textContent="体力已确认";</script></section>'
    return {'spec':'chara_card_v2','spec_version':'2.0','data':{
        'name':'Lina 界面合成卡','description':'成年灯塔管理员，合成回归数据。','personality':'冷静。','scenario':'灯塔。',
        'first_mes':'你好，灯已经亮了。\n<StatusPlaceHolderImpl/>','mes_example':'',
        'character_book':{'entries':[{'id':1,'name':'[InitVar]','enabled':False,'constant':True,'keys':[],'content':'{"hp":100}'}]},
        'extensions':{'regex_scripts':[{'id':'lina-status','scriptName':'Lina 合成状态栏','findRegex':'/<StatusPlaceHolderImpl\\s*\\/>/g','replaceString':panel,'placement':[2],'markdownOnly':True}]}
    }}


async def shot(page,name):
    assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    await page.screenshot(path=str(REPORTS/f'v028_{name}_Lina.png'),animations='disabled')


async def main():
    checks=[]
    try:
        async with V026BrowserSession(enhanced=False,header=True,handler=PluginHandler) as server:
            page,errors=await init_v026(server,CacheModel(),extra_bridge=EXTRA)
            role_id=await act(page,'seedMvu026',card())
            await act(page,'setRole',{'photoAppearance':{'description':'合成外貌','style':'合成画风','references':[{'id':'lina-photo','data':PNG,'mime':'image/png','name':'Lina-synthetic.png'}]},'photoReferenceStamp':'2026-12-04T10:00:00.000Z#synthetic','avatar':PNG})
            for source in ['card-save','cloud-import','cloud-update','cloud-publish','private-sync','version-restore']:
                saved=await act(page,'appearanceWrite028',source)
                assert len(saved['photoAppearance']['references'])==1
                assert saved['photoAppearance']['description']=='合成外貌'
            logs=await act(page,'appearanceLogs028')
            assert all(row['blocked'] for row in logs[-6:]) and PNG not in json.dumps(logs)
            await act(page,'go','character/'+role_id+'/card')
            drop=page.locator('.photo-reference-drop-v027')
            await expect(drop).to_be_visible()
            assert (await drop.bounding_box())['height']>=70
            await shot(page,'appearance_dropzone')
            await act(page,'showAppearanceLog028')
            with_download=page.expect_download()
            async with with_download as download_info:
                await page.get_by_role('button',name='导出记录',exact=True).click()
            download=await download_info.value
            assert download.suggested_filename=='SlothTale_appearance_log.json'
            await page.evaluate("document.querySelectorAll('dialog[open]').forEach(d=>d.close())")
            checks.append('A six source paths guard; metadata log excludes image; real export; visible dropzone')
            await act(page,'go','character/'+role_id)
            await start_role_chat(page)
            opening=page.locator('#chatContent .bubble-row').first
            await expect(opening.locator('.message-tools > summary')).to_be_visible()
            await opening.locator('.message-tools > summary').click()
            menu=page.locator('.message-actions:popover-open')
            await expect(menu.get_by_role('button',name='复制原文',exact=True)).to_be_visible()
            await expect(menu.get_by_role('button',name='设为语气样本',exact=True)).to_be_visible()
            await expect(menu.get_by_role('button',name='重写 / 换模型',exact=True)).to_have_count(0)
            await shot(page,'greeting_menu')
            await page.keyboard.press('Escape')
            await act(page,'sameDiagnostics028')
            await expect(page.locator('#loreBanner')).to_contain_text('世界书有 1 条没发送')
            await page.get_by_role('button',name='关闭这组诊断').click()
            await act(page,'sameDiagnostics028')
            await expect(page.locator('#loreBanner')).to_be_hidden()
            await act(page,'diagnostics028',[{'code':'budget','id':3,'message':'未选入：新的合成条目'}])
            await expect(page.locator('#loreBanner')).to_be_visible()
            checks.append('B dismiss survives identical rerender and changes reappear; D draft greeting has trimmed menu')
            chat_id=await act(page,'seedLong028')
            await act(page,'prepareStatus028',role_id)
            await act(page,'go','chats');await act(page,'go','chat/'+chat_id)
            await page.wait_for_function("()=>{const e=document.getElementById('chatScroll');return Math.abs(e.scrollHeight-e.scrollTop-e.clientHeight)<3}",polling=100)
            await act(page,'asyncLayout028')
            await page.wait_for_function("document.getElementById('late-image-v028')?.style.height==='460px'")
            await page.wait_for_function("()=>{const e=document.getElementById('chatScroll');return Math.abs(e.scrollHeight-e.scrollTop-e.clientHeight)<3}",polling=100)
            await expect(page.locator('#chatContent .role-icon img').last).to_be_attached()
            await expect(page.locator('#chatContent .bubble-row.user .role-icon img').first).to_be_attached()
            await expect(page.locator('.status-sidebar-v028:not([hidden])')).to_have_count(1)
            await shot(page,'status_sidebar_desktop')
            await page.locator('#chatScroll').hover();await page.mouse.wheel(0,-600)
            await page.wait_for_timeout(100)
            await act(page,'asyncLayout028')
            await page.wait_for_timeout(200)
            assert await page.evaluate("()=>{const e=document.getElementById('chatScroll');return e.scrollHeight-e.scrollTop-e.clientHeight>50}")
            await page.set_viewport_size({'width':390,'height':780})
            await expect(page.locator('.status-shell-v028:not([hidden])')).not_to_have_attribute('open','')
            await page.locator('.status-shell-v028:not([hidden]) > summary').click()
            await expect(page.locator('.status-shell-v028:not([hidden])')).to_have_attribute('open','')
            await shot(page,'status_sidebar_390')
            await act(page,'clearStatus028')
            await expect(page.locator('.status-shell-v028:not([hidden])')).to_have_count(0)
            checks.append('F images and 320-message asynchronous bottom pin; user scroll releases; G latest-only desktop/mobile status and plain-card absence')
            await open_settings(page)
            groups=page.locator('.settings-group-v028 > summary')
            await expect(groups).to_have_text(['基础设置','角色卡显示与插件','备份与恢复','同步','高级设置'])
            for summary in await groups.all():
                await expect(summary).to_be_visible()
            sync=page.locator('#syncSettingsV030 #wsSiteSettings')
            if await act(page,'localBuild028'):
                await expect(sync).to_be_hidden()
                await expect(sync.locator(':scope > *')).to_have_count(0)
            else:
                await expect(sync.locator('#mzAutoPrivate')).to_have_count(1)
            await shot(page,'settings_groups_390')
            assert not errors,errors
            await page.context.close()
        finish_report('browser_v028_ui',checks)
    except Exception as error:
        finish_report('browser_v028_ui',checks,repr(error));raise

if __name__=='__main__':asyncio.run(main())
