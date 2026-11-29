import hmac
import json
import os
import sys
from http.server import BaseHTTPRequestHandler
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent/'runtime'))
from runner.vercel_qa import run

class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        expected=os.environ.get('RUNNER_TOKEN','')
        supplied=self.headers.get('Authorization','').removeprefix('Bearer ')
        if not expected or not hmac.compare_digest(supplied,expected):
            self.send_error(401);return
        try:
            length=int(self.headers.get('Content-Length','0'))
            if not 0<length<=1048576: raise ValueError()
            job=json.loads(self.rfile.read(length))
            if not isinstance(job,dict) or job.get('mode') not in ('qa','invoke'): raise ValueError()
        except (ValueError,TypeError):
            self.send_error(400);return
        try:
            result=run(job,30 if job['mode']=='invoke' else 60)
            body=json.dumps(result).encode();self.send_response(200)
            self.send_header('Content-Type','application/json');self.end_headers();self.wfile.write(body)
        except Exception:
            self.send_error(502,'Cloud sandbox execution failed')
