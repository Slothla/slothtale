import asyncio

import json

from browser_mock import CORS, LOG, handle, state_reply

class Model:
    def __init__(self):
        self.trace=[]
        self.story=False
        self.delay=0
        self.bad_draft={'items':[{'id':'good','name':'风向','kind':'integer'},
                                 {'id':'bad','name':'非法骰子','kind':'dice','expr':'21d6'}]}

    async def route(self,route):
        if route.request.method=='OPTIONS':return await handle(route)
        packet=json.loads(route.request.post_data)
        first=packet['messages'][0]['content']
        if first.startswith('MIZUKI-DICE-v2'):
            self.trace.append(('world',packet))
            batch=len([x for x in self.trace if x[0]=='world'])
            selected=json.loads(packet['messages'][2]['content'])
            delay=self.delay;self.delay=0
            if delay:await asyncio.sleep(delay)
            payload={'items':[{'id':i['id'],'text':f'补给船在远处鸣笛，记录 {batch}。'} for i in selected],'stateDelta':{'outside_schema':'discard'}}
            content='生成如下：\n```json\n'+json.dumps(payload,ensure_ascii=False)+'\n```'
            self.trace.append(('world_complete',batch))
        elif first.startswith('MIZUKI-DICE-DRAFT'):
            self.trace.append(('draft',packet));content='草稿如下\n```json\n'+json.dumps(self.bad_draft,ensure_ascii=False)+'\n```'
        elif first.startswith('MIZUKI-DICE-ANALYZE'):
            self.trace.append(('analyze',packet));content='适合： {"suitable":true,"reason":"灯塔有外部天气与远处来船。"}'
        elif 'external fictional state tracker' in first:
            body=json.loads(packet['messages'][-1]['content'])
            self.trace.append(('tracker',body));self.last_tracker_packet=packet
            updates=state_reply(body)
            keys={f['key'] for f in body['fields']}
            if self.story and 'mz_world_0' in keys and body['side']=='character':
                updates['mz_world_0']='晴';self.story=False
            content=json.dumps(updates,ensure_ascii=False)
        else:
            self.trace.append(('chat',packet));return await handle(route)
        await route.fulfill(status=200,headers=CORS,json={'model':packet['model'],'choices':[{'message':{'content':content},'finish_reason':'stop'}],'usage':{'prompt_tokens':700,'completion_tokens':80,'cost':.0001}})
