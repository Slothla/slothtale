"""Extended v0.8.1 offline response patterns with documented cache usage fields."""
import json, re

LOG={'chat':[], 'state':[], 'summary':[], 'import':[], 'all':[]}
FAIL={'state':False, 'summary':False}
CACHE={'mode':'deepseek'}
FINISH={'chat':'stop'}
CORS={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'authorization, content-type, http-referer, x-title','Access-Control-Max-Age':'600'}

def usage():
    value={'prompt_tokens':1000, 'completion_tokens':100, 'total_tokens':1100}
    if CACHE['mode']=='deepseek': value.update(prompt_cache_hit_tokens=900, prompt_cache_miss_tokens=100)
    if CACHE['mode']=='openrouter': value['prompt_tokens_details']={'cached_tokens':850}
    return value

def state_reply(body):
    cur=body['currentState']; ev=body['evidence']['content']; keys={f['key'] for f in body['fields']}; up={}
    if 'pings' in keys: up['pings']=cur['pings']+1
    if body['side']=='user':
        if 'clock' in keys:
            h,m=map(int,cur['clock'].split(':')); total=(h*60+m+10)%1440; up['clock']=f'{total//60:02}:{total%60:02}'
        key=re.search(r'KEY=(\w+)',ev)
        if key and 'probe' in keys: up['probe']=key.group(1)
        if 'trust_step' in keys and any(w in ev for w in ['谢谢','帮你','help']):up['trust_step']=1
    elif '检查完灯' in ev:
        if 'location' in keys:up['location']='Lamp Room'
        if 'watch' in keys:up['watch']=cur['watch']+1
    return up

def chat_reply(body):
    u=[m for m in body['messages'] if m['role']=='user'][-1]['content']
    return ('莉娜爬上灯室，检查完灯。' if '灯' in u else '莉娜点点头。')+'\n\n<!-- [State: Lina Hart]\nSecret: unrevealed\nLast topic: test\n-->'

async def handle(route):
    if route.request.method=='OPTIONS':
        await route.fulfill(status=204,headers=CORS,body='');return
    # 换模型时的检查会取模型列表。离线假接口不提供列表，按“无法确认”处理，不进对话日志。
    if route.request.method=='GET' and route.request.url.split('?')[0].rstrip('/').endswith('/models'):
        LOG.setdefault('list',[]).append(route.request.url)
        await route.fulfill(status=404,headers=CORS,content_type='application/json',body='{"error":{"message":"offline mock has no model list"}}');return
    b=json.loads(route.request.post_data or '{}'); system=b.get('messages',[{}])[0].get('content','')
    if isinstance(system,list): system=''.join(x.get('text','') for x in system if isinstance(x,dict))  # v0.13.1 cache_control parts
    LOG['all'].append(b)
    if system.startswith('MIZUKI-DICE-ANALYZE-v2'):
        kind='analyze';text=json.dumps({'suitable':False,'reason':'基线回归用卡'})
    elif 'external fictional state tracker' in system:
        kind='state'; body=json.loads(b['messages'][-1]['content']); LOG[kind].append(body); text=json.dumps(state_reply(body))
    elif 'archivist' in system or 'Compress this factual summary' in system:
        kind='summary'; LOG[kind].append(b); text='已发生的灯塔剧情摘要 '+str(len(LOG[kind]))
    elif 'convert an imported' in system:
        kind='import'; LOG[kind].append(b)
        text=json.dumps({'character_name':'Lina Hart','character_definition':'测试角色是成年灯塔管理员。','scenario':'灯塔内','plot_memory':'合成测试剧情记忆','lore':[{'title':'测试条目','keywords':['测试'],'content':'合成测试内容','constant':False}],'uncertain':''},ensure_ascii=False)
    else:
        kind='chat';LOG[kind].append(b);text=chat_reply(b)
    if FAIL.get(kind):
        await route.fulfill(status=503,headers=CORS,content_type='application/json',body='{"error":{"message":"Injected offline failure"}}');return
    finish=FINISH.get(kind,'stop')
    data={'choices':[{'index':0,'message':{'role':'assistant','content':text},'finish_reason':finish}],'usage':usage()}
    if b.get('stream'):
        chunks=[{'choices':[{'index':0,'delta':{'content':text[i:i+40]}}]} for i in range(0,len(text),40)]
        chunks.append({'choices':[{'index':0,'delta':{},'finish_reason':finish}]})
        chunks.append({'choices':[],'usage':usage()})
        await route.fulfill(status=200,headers=CORS,content_type='text/event-stream',body=''.join('data: '+json.dumps(c,ensure_ascii=False)+'\n\n' for c in chunks)+'data: [DONE]\n\n')
    else: await route.fulfill(status=200,headers=CORS,content_type='application/json',body=json.dumps(data,ensure_ascii=False))
