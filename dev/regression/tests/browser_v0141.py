"""v0.14.1 patch checks: OD file-name recognition, API key field not a password, 是/否 chance label, empty site panel copy."""
import asyncio
from browser_common import BrowserSession, ready, configure, finish_report, APP

CASES=[('Lina_Hart_Heiress_v1.0.31_Pet/Lina_Hart_01_APD_H1.0.31_Pet.txt','apd','','Lina Hart'),
       ('Lina_Hart_Heiress_v1.0.31_Pet/Lina_Hart_02_ED_H1.0.31_Pet.txt','ed','',''),
       ('Lina_Hart_03_Scenario_H1.0.31_Pet.txt','scenario','',''),
       ('Lina_Hart_04_Intro_H1.0.31_Pet.txt','intro','',''),
       ('Lina_Hart_05_Greeting_H1.0.31_Pet.txt','greeting','default',''),
       ('Lina_Hart_05_Greeting_H1.0.31_Pet_EN.txt','greeting','en',''),
       ('Nova APD.txt','apd','','Nova'),
       ('Sola-Vale-scenario.txt','scenario','',''),
       ('01_APD_Lina.txt','apd','',''),
       ('07_State_Tracker.txt','tracker','',''),
       ('Edward_notes.txt','notes','',''),
       ('random.txt','unknown','',''),
       ('Red_ED_and_APD.txt','unknown','','')]

async def main():
    checks=[]
    try:
        async with BrowserSession() as s:
            pg=await s.browser.new_page();errors=[];pg.on('pageerror',lambda e:errors.append(str(e)))
            await pg.goto(s.origin);await ready(pg)
            for name,typ,lang,guess in CASES:
                r=await pg.evaluate("n=>ODImport.classify(n,'正文第一行没有标题')",name)
                assert r['type']==typ,(name,r)
                if typ=='greeting':assert r['language']==lang,(name,r)
                assert r['detectedName']==guess,(name,r)
            r=await pg.evaluate("ODImport.classify('whatever.txt','[01 APD | Lina Hart | v1]\\n正文')");assert r['type']=='apd' and r['detectedBy']=='header' and r['detectedName']=='Lina Hart'
            mixed=await pg.evaluate("ODImport.classify('Red_ED_and_APD.txt','x')");assert mixed['warnings'],mixed
            checks.append('OD 导入：文件名任意位置的 APD/ED/Scenario/Intro/Greeting/Notes/Tracker 都能识别，不需要编号；APD 文件名前缀作为角色名；首行标题仍优先；多种类型同时出现时要求手动指定')
            assert await pg.locator('input[type=password]').count()==0
            key=pg.locator('#apiKey');assert await key.get_attribute('type')=='text' and await key.get_attribute('autocomplete')=='off'
            sec=await key.evaluate("e=>getComputedStyle(e).webkitTextSecurity||getComputedStyle(e).getPropertyValue('-webkit-text-security')");assert sec=='disc',sec
            await configure(pg)
            assert (await key.input_value()).startswith('sk-'),'key still saved'
            checks.append('API Key 输入框不再是密码框（页面没有 password 字段），显示为圆点，填写和保存照常')
            html=APP.read_text(encoding='utf-8')
            assert "(typeof i.value==='boolean'?(i.value?'是':'否')" in html and '这个浏览器里还没有对话，不用上传，直接关闭就行' in html and "$('mzUpload').hidden=!chats.length" in html
            checks.append('静态核对：概率结果显示是/否；小站面板在没有对话时给出说明并隐藏上传按钮')
            assert not errors,errors
        finish_report('browser_v0141',checks)
    except Exception as e:
        finish_report('browser_v0141',checks,repr(e));raise
asyncio.run(main())
