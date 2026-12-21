"""Exercise W2 against native IndexedDB in a temporary Playwright context."""

import argparse

import json

import os

from pathlib import Path

from browser_common import USAGE_ACCEPTED
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[3]

FIXTURE = ROOT / 'dev/regression/测试卡/workshop_synthetic/合成Lina_W2.stcard.json'

PROBE = r"""
const check=(ok,message)=>{if(!ok)throw Error(message);};
{const end=performance.now()+15000;while(!uiReady){if(performance.now()>end)throw Error('app start timeout');await new Promise(r=>setTimeout(r,25));}}
db=await MizukiStore.open({name:'w2-synthetic-'+crypto.randomUUID()});
state.settings=normalizeSettings({...defaultSettings});
const rich=structuredClone(fixture),extensions=rich.payload.card.data.extensions;
const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;
const photo=canvas.toDataURL('image/jpeg');
extensions.slothtale_private_v1.photoReferences=[{id:'fixture-image',name:'合成 Lina',data:photo}];
extensions.slothtale_private_v1.companionSettings.weatherCity={displayName:'合成城市',timezone:'UTC',latitude:2,longitude:3};
extensions.slothtale_private_v1.companionSettings.anniversaries=[{date:companionDate(new Date()).slice(5),name:'合成纪念日'}];
extensions.slothtale_workshop_v1.referenceSettings={budget:875,excerptBudget:51,timeout:9};
const text=JSON.stringify(rich),api=workshopImportHost();
await db.setMeta('importJob',{done:true,synthetic:true});
const snapshot=async()=>JSON.stringify([await db.listCharacters(),await db._all('meta')]);
const before=await snapshot();
const p=await api.plan(text,{mode:'companion',adopt:['photoAppearance.description','photoReferences','companionSettings.weatherCity','companionSettings.anniversaries','referenceSettings.budget','referenceSettings.excerptBudget','referenceSettings.timeout']});
for(const key of [p.id,roleHistoryKey(p.id),'companion:'+p.id,'workshop-import:v1:'+p.operationId,MizukiAppearanceGuardV028.key]){
 const method=key===MizukiAppearanceGuardV028.key?'put':'add';
 const saved=IDBObjectStore.prototype[method];let hit=false,failed=false;
 IDBObjectStore.prototype[method]=function(row,...args){
  if((row.key??row.id)===key){hit=true;this.transaction.abort();throw Error('合成写入故障');}
  return saved.call(this,row,...args);
 };
 try {await api.commitNew(p,p.confirmedPlanHash,text);}catch{failed=true;}
 finally{IDBObjectStore.prototype[method]=saved;}
 check(failed&&hit&&await snapshot()===before,'rollback '+key);
}
await Promise.all([api.commitNew(p,p.confirmedPlanHash,text),api.commitNew(p,p.confirmedPlanHash,text)]);
check((await db.listCharacters()).length===1&&(await db.getMeta(roleHistoryKey(p.id))).length===1,'duplicate role/history');
check((await db.getMeta('importJob')).synthetic,'importJob changed');
const saved=await db.getCharacter(p.id),hist=(await db.getMeta(roleHistoryKey(p.id)))[0].card;
const ref=photoAppearance(saved).references[0],prefs=referenceSettings(saved);
check(ref.id&&ref.id!=='fixture-image'&&ref.data===photo&&hist.photoAppearance.references[0].id===ref.id,'photo/history');
check(saved.photoReferenceStamp&&saved.companionFieldStamps.weatherCity&&saved.companionFieldStamps.anniversaries,'fresh local stamps');
check(prefs.budget===875&&prefs.excerptBudget===51&&prefs.timeout===9&&hist.referenceSettings.budget===875,'retrieval settings');
const city=document.createElement('section');renderCompanionCity(city,saved);
check(city.querySelector('input').value==='合成城市'&&hist.companionSettings.weatherCity.timezone==='UTC','city consumer/history');
const time=companionTime({messages:[],companion:{language:'en',tail:[],anniversaries:saved.companionSettings.anniversaries}});
check(time.includes('合成纪念日')&&hist.companionSettings.anniversaries[0].name==='合成纪念日','anniversary consumer/history');
const after=await snapshot(),errors=[],legacy=[];
runUI=async fn=>{try{await fn();}catch(e){errors.push(e.message);}};
importCharacter=async file=>{legacy.push([file.name,workshopLegacyContext]);};
$('app').dataset.wsPage='create';
renderCreationV023($('wsPage'));
function fileFor(card){return new File([JSON.stringify(card)],'synthetic-lina.json',{type:'application/json'});}
function transfer(card){const dt=new DataTransfer();dt.items.add(fileFor(card));return dt;}
async function pick(card){
 const node=$('characterFile');node.files=transfer(card).files;node.dispatchEvent(new Event('change'));
 await workshopImportQueue;
}
roleImportTarget='existing';await pick(fixture);
check(errors.pop()?.includes('新建')&&!roleImportTarget,'update context not consumed');
const bare=structuredClone(fixture.payload.card);
$('wsPage').dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:transfer(bare)}));
await workshopImportQueue;
check(errors.pop()?.includes('私有')&&after===await snapshot(),'bare drop wrote records');
const ordinary={spec:'chara_card_v2',spec_version:'2.0',data:{name:'合成 Lina'}};
await pick(ordinary);check(legacy.at(-1)[1].target===null,'ordinary card inherited update target');
roleImportTarget='existing';nextImportPurpose='rp';await pick(ordinary);
check(legacy.at(-1)[1].target==='existing'&&legacy.at(-1)[1].purpose==='rp','legacy selection lost');
const seed=structuredClone(fixture);
seed.payload.card.data.extensions.slothtale_private_v1.relationshipSeed={summary:'合成关系',events:[]};
const wait=async predicate=>{const end=performance.now()+4000;while(!predicate()){if(performance.now()>end)throw Error('dialog timeout');await new Promise(r=>setTimeout(r,25));}};
const pickSeed=pick(seed);await wait(()=>[...document.querySelectorAll('dialog[open]')].some(d=>d.textContent.includes('已解析，尚未迁入')));
[...document.querySelectorAll('dialog[open]')].find(d=>d.textContent.includes('已解析，尚未迁入')).close('cancel');
await pickSeed;check(after===await snapshot(),'seed preview wrote records');
wsSelectRoleAfterImport=async()=>{};reloadCharacters=async()=>{};
const add=pick(fixture);
await wait(()=>[...document.querySelectorAll('dialog[open] button')].some(b=>b.textContent==='核对新建内容'));
[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent==='核对新建内容').click();
await wait(()=>[...document.querySelectorAll('dialog[open] button')].some(b=>b.textContent==='新建'));
[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent==='新建').click();
await add;check((await db.listCharacters()).length===2,'file picker missed new role');
return true;
"""

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--html', type=Path, default=ROOT / 'build/public/public/index.html')
    args = parser.parse_args()
    html = args.html.read_text(encoding='utf-8')
    assert html.count('\nstart();') == 1
    html = html.replace('\nstart();', '\nstart();\nwindow.w2Test=async(fixture)=>{'+PROBE+'};')
    fixture = json.loads(FIXTURE.read_bytes())
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('MIZUKI_CHROME') or None)
        context = browser.new_context(service_workers='block')
        page = context.new_page()
        page.add_init_script(USAGE_ACCEPTED)
        page.set_default_timeout(12000)
        def local(route):
            if route.request.url == 'https://workshop.test/':
                route.fulfill(body=html, content_type='text/html; charset=utf-8')
            else:
                route.abort()
        context.route('**/*', local)
        page.goto('https://workshop.test/',wait_until='domcontentloaded',timeout=12000)
        page.evaluate("fixture=>{window.w2Test(fixture).then(v=>window.w2Result={ok:v},e=>window.w2Result={error:String(e)+' @ '+e.stack});}",fixture)
        page.wait_for_function('window.w2Result !== undefined',timeout=30000)
        assert page.evaluate('window.w2Result') == {'ok': True}, page.evaluate('window.w2Result')
        browser.close()
    print('PASS W2 native IndexedDB and both file entry points')

if __name__ == '__main__':
    main()
