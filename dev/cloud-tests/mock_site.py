"""Browser-only transport double. Worker authorization is tested separately against D1/R2."""
import json
from urllib.parse import urlsplit, unquote, parse_qs
from datetime import datetime, timezone, timedelta

KEY = 'sk-cloud-e2e-sentinel-not-a-real-key'
ORIGIN = 'https://mizuki.test'


class MockSite:
    def __init__(self):
        self.objects = {'cards': {}, 'chats': {}, 'companion': {}}
        self.requests = []
        self.leaks = []
        self.version = 0
        self.model_calls = 0
        self.world_urls = []
        self.conflicts = 0

    def handle(self, method, path, data, user):
        url = urlsplit(path)
        path = url.path
        if path == '/api/me':
            return 200, {'email': user, 'admin': False, 'features': ['library']}
        parts = path.strip('/').split('/')
        kind = parts[1]
        if kind == 'library':
            return 200, [self.metadata(row) for row in self.objects['cards'].values()
                         if row['visibility'] == 'public' and not row['deleted'] and not row.get('hidden')]
        rows = self.objects[kind]
        if len(parts) == 2:
            return 200, [self.metadata(row) for row in rows.values() if row['owner'] == user and row['updatedAt'] > int(parse_qs(url.query).get('since',['0'])[0])]
        if method=='PUT' and 'body' in data:
            if len(json.dumps(data['body'],ensure_ascii=False,separators=(',',':')).encode())>16*1024*1024:
                return 413, {'error':'单个对象上限为 16 MiB。'}
        key = unquote(parts[2])
        row = rows.get(key)
        if method == 'GET':
            if not row or (row['owner'] != user and
                           (kind != 'cards' or row['visibility'] != 'public' or row.get('hidden'))):
                return 404, {'error': '对象不可用'}
            return 200, row
        if row and row['owner'] != user:
            return 403, {'error': '不能修改'}
        rev = row['rev'] if row else 0
        if data.get('baseRev') != rev or (row and row.get('deleted') and not (kind=='companion' and method!='DELETE' and data.get('revive') is True)):
            self.conflicts += 1
            return 409, {'error': '版本冲突', 'rev': rev, 'currentRev': rev}
        if method=='DELETE' and row is None:
            return 404, {'error':'对象不可用'}
        # Match the existing Worker/D1 constraints. The v029 client exposes
        # owned-card deletion explicitly; the mock must not bypass references
        # or pretend that its companion archive survives the database trigger.
        if kind=='cards' and method=='DELETE' and any(
                chat.get('owner')==user and chat.get('characterRef')==key and not chat.get('deleted')
                for chat in self.objects['chats'].values()):
            return 422, {'error':'还有云端对话使用这张卡，请先撤回或删除相关对话。'}
        if kind in {'chats','companion'} and method!='DELETE':
            card=self.objects['cards'].get(data.get('characterRef') if kind=='chats' else key)
            if not card or card.get('owner')!=user or card.get('deleted'):
                return 422, {'error':'请先上传使用的角色卡。'}
        self.version += 1
        now = datetime(2026, 1, 1, tzinfo=timezone.utc) + timedelta(seconds=self.version)
        result = {**(row or {}), **data, 'owner': user, 'id': key, 'rev': rev + 1,
                  'visibility': data.get('visibility', (row or {}).get('visibility', 'private')),
                  'deleted': method == 'DELETE', 'withdrawn': data.get('withdrawn', False),
                  'updatedAt': int(now.timestamp() * 1000)}
        if result['withdrawn']:
            result.pop('body', None)
        rows[key] = result
        if kind=='cards' and method=='DELETE':
            archive=self.objects['companion'].get(key)
            if archive and archive.get('owner')==user and not archive.get('deleted'):
                self.objects['companion'][key]={**archive,'deleted':True,'rev':archive['rev']+1,
                    'body':None,'size':0,'preview':'','updatedAt':result['updatedAt']+1}
        return 200, self.metadata(result)

    @staticmethod
    def metadata(row):
        return {k: v for k, v in row.items() if k not in {'baseRev', 'body'}}

    def intercept(self, route, user, html, offline):
        req = route.request
        url = urlsplit(req.url)
        if url.netloc == 'mizuki.test' and url.path.startswith('/api/'):
            packet = [req.url, req.all_headers(), req.post_data]
            if KEY in json.dumps(packet):
                self.leaks.append((req.method, url.path))
                return route.abort()
            self.requests.append((user, req.method, url.path))
            if offline():
                return route.abort('internetdisconnected')
            status, body = self.handle(req.method, url.path + ('?' + url.query if url.query else ''), json.loads(req.post_data or '{}'), user)
            return route.fulfill(status=status, json=body)
        if url.netloc == 'mizuki.test' and url.path == '/':
            return route.fulfill(status=200, content_type='text/html; charset=utf-8', body=html)
        if req.method == 'OPTIONS':
            return route.fulfill(status=204, headers={'Access-Control-Allow-Origin':'*',
                'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST, OPTIONS'})
        if url.path.endswith('/chat/completions'):
            data = json.loads(req.post_data)
            assert req.headers.get('authorization') == 'Bearer ' + KEY
            self.model_calls += 1
            reply = '测试回复 ' + str(self.model_calls)
            if 'external fictional state tracker' in data.get('messages', [{}])[0].get('content', ''): reply = '{}'
            if data['messages'][0]['content'].startswith('MIZUKI-DICE-ANALYZE'):
                reply = json.dumps({'suitable':False,'reason':'权限及同步回归'})
            if data['messages'][0]['content'].startswith('MIZUKI-DICE-v2'):
                self.world_urls.append(req.url)
                rows = json.loads(data['messages'][2]['content'])
                facts = json.loads(data['messages'][-1]['content'])
                reply = json.dumps({'items':[{'id':row['id'],'text':'合成测试海鸥鸣叫。'} for row in rows],
                    'entities':[{'id':row['id'],'status':'同步用幕后更新','location':row.get('location','港口'),'note':'合成记录'} for row in facts.get('entities',[])],
                    'stateDelta':{'weather':'风起'}})
            headers = {'Access-Control-Allow-Origin': '*'}
            if not data.get('stream'):
                return route.fulfill(headers=headers, json={'choices': [{
                    'message': {'role':'assistant','content':reply},'finish_reason':'stop'}]})
            events = [{'choices':[{'delta':{'content':reply}}]},
                      {'choices':[{'delta':{},'finish_reason':'stop'}]}]
            sse = ''.join('data: ' + json.dumps(event) + '\n\n' for event in events) + 'data: [DONE]\n\n'
            return route.fulfill(headers=headers, content_type='text/event-stream', body=sse)
        return route.abort()
