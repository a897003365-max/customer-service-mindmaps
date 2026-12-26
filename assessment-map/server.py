"""Loopback-only viewer for the production assessment bank."""
import argparse
import os
import re
import json
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
import threading
import webbrowser

ROOT = Path(__file__).resolve().parent
LOCAL = ROOT / 'snapshot.local.json'
HOST = '127.0.0.1:18197'
LOCK = threading.Lock()
SSH_HOST = os.getenv('ASSESSMENT_SSH_HOST')
CONTAINER = os.getenv('ASSESSMENT_CONTAINER')
SYNC_ENABLED = bool(SSH_HOST and CONTAINER)

EXTRACT = """
from pathlib import Path
import hashlib, json
from app.services import customer_assessment_bank as b, customer_assessment_grading as g
from app.services import customer_assessment_attitude_rubric as a
def check(ok):
    if not ok: raise ValueError('Assessment snapshot mismatch')
def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()
base = b.BANK_PATH.parent
manifest = json.loads((base / 'customer_assessment_bank.manifest.json').read_bytes())
bank = b.load_bank()[0]
packs = b.load_scene_packs()['document']
policy_path = base / 'customer_assessment_simulation_policy.json'
policy = json.loads(policy_path.read_bytes())
check(digest(b.BANK_PATH) == manifest['sha256'] == policy['source_bank_sha256'])
check(digest(b.SCENE_PACKS_PATH) == manifest['scene_packs']['sha256'])
check(digest(policy_path) == manifest['simulation_policy']['sha256'])
check(bank.version == manifest['bank_version'] == packs['bank_version'])
check(policy['policy_version'] == manifest['simulation_policy']['version'])
ids = {q.id for q in bank.questions}
check(ids == set(policy['questions']) and len(ids) == manifest['questions'] == len(bank.questions))
check(set(packs['questions']) <= ids and len(packs['questions']) == manifest['scene_packs']['questions'])
check(digest(Path(g.__file__)) == '523e1c06a6df1c214a422013b1c14a602e952e205fe77ad32bcfc12a9b8efa63')
check(digest(Path(b.__file__)) == '2e44cbaa7aa50619b0f4f11de0d6fbf6df2a44cbb88c90a6fb270ee0ea6962dc')
data = bank.model_dump(mode='json',exclude_none=True)
for key,weights in [('communication',g.COMMUNICATION_WEIGHTS),('business',g.BUSINESS_WEIGHTS)]:
    criteria = data[key+'_criteria']
    check({c['id']:c['weight'] for c in criteria} == weights)
    for c in criteria:
        if key=='communication': c['anchors']=g.ALIGNED_COMMUNICATION_ANCHORS.get(c['id'],c['anchors'])
data['packs'] = {q['id']:b.apply_scene_pack(q,packs['questions'][q['id']]) for q in data['questions'] if q['id'] in packs['questions']}
data.update(policy=policy['questions'],manifest=manifest,levels=g.LEVEL_SCORES,
    attitude=a.DIMENSIONS,flags=a.LABELS,passScore=g.PASS_SCORE,
    papers={k:b.levels_for_kind(k) for k in ('recruitment','employee')})
print(json.dumps(data, ensure_ascii=False))
"""

def sync():
    if not SYNC_ENABLED:
        raise RuntimeError('请配置 ASSESSMENT_SSH_HOST 和 ASSESSMENT_CONTAINER')
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]*', CONTAINER):
        raise ValueError('容器名格式有误')
    result = subprocess.run(['ssh','-o','BatchMode=yes','-o','ConnectTimeout=8','--',SSH_HOST,
        f'docker exec -i {CONTAINER} python -'],
        input=EXTRACT.encode(),capture_output=True,timeout=45)
    if result.returncode:
        raise RuntimeError('无法读取或校验题库，请检查虚拟机连接和评分版本。')
    data = json.loads(result.stdout)
    data['synced'] = datetime.now().strftime('%Y-%m-%d %H:%M')
    tmp = LOCAL.with_suffix('.tmp')
    tmp.write_text(json.dumps(data,ensure_ascii=False),encoding='utf-8')
    tmp.replace(LOCAL)

class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        # pythonw has no stderr for the standard access log.
        pass

    def reply(self, status, body=b'', mime='text/plain'):
        self.send_response(status)
        self.send_header('X-Sync-Enabled','yes' if SYNC_ENABLED else 'no')
        self.send_header('Content-Type',mime+'; charset=utf-8')
        self.send_header('Content-Length',str(len(body)))
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Cross-Origin-Resource-Policy','same-origin')
        self.send_header('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.headers.get('Host') != HOST:
            return self.reply(403)
        file = 'index.html' if self.path=='/' else self.path[1:]
        mime = {'index.html':'text/html','map.js':'text/javascript','map.css':'text/css','snapshot.json':'application/json'}.get(file)
        if file=='snapshot.json' and SYNC_ENABLED and LOCAL.exists():
            return self.reply(200,LOCAL.read_bytes(),mime)
        if not mime or not (ROOT/file).is_file():
            return self.reply(404)
        self.reply(200,(ROOT/file).read_bytes(),mime)

    def do_POST(self):
        if not SYNC_ENABLED or self.path!='/sync' or self.headers.get('Origin')!='http://'+HOST or self.headers.get('Host')!=HOST:
            return self.reply(403)
        if not LOCK.acquire(False):
            return self.reply(409)
        try:
            sync()
            self.reply(200)
        except (RuntimeError, ValueError, OSError, subprocess.TimeoutExpired):
            self.reply(502)
        finally:
            LOCK.release()

if __name__ == '__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--sync',action='store_true')
    parser.add_argument('--open',action='store_true')
    args=parser.parse_args()
    if args.sync:
        sync()
    else:
        # Windows permits two active listeners on the same port with SO_REUSEADDR.
        ThreadingHTTPServer.allow_reuse_address = False
        try:
            server=ThreadingHTTPServer(('127.0.0.1',18197),Handler)
        except OSError as error:
            if not args.open or error.errno!=10048: raise
            webbrowser.open('http://'+HOST)
        else:
            if args.open: webbrowser.open('http://'+HOST)
            server.serve_forever()
