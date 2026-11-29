"""Run the existing QA harness in a fresh network-isolated Vercel VM."""
import json
import tempfile
import time
from pathlib import Path
from vercel.api import session
from vercel.sandbox import NetworkPolicy, SandboxResources
from vercel.sandbox import sync as sandbox

BOOTSTRAP = """
import json, os, sys, resource, ctypes, runpy
from pathlib import Path
payload=json.load(sys.stdin)
Path('/job').mkdir(exist_ok=True)
for name, content in payload.items():
    p=Path('/job')/name
    p.write_text(content)
    p.chmod(0o444)
os.chmod('/job',0o555)
os.environ.clear()
os.environ.update(PATH='/usr/bin:/bin', HOME='/tmp', PYTHONDONTWRITEBYTECODE='1')
resource.setrlimit(resource.RLIMIT_AS,(268435456,268435456))
resource.setrlimit(resource.RLIMIT_CPU,(50,50))
resource.setrlimit(resource.RLIMIT_NPROC,(64,64))
resource.setrlimit(resource.RLIMIT_FSIZE,(1048576,1048576))
if ctypes.CDLL(None).prctl(38,1,0,0,0)!=0: raise RuntimeError('no_new_privs failed')
os.setgroups([]);os.setgid(65534);os.setuid(65534)
sys.path.insert(0,'/job')
runpy.run_path('/job/qa_harness.py',run_name='__main__')
"""

def run(job, timeout):
    from .docker_qa import QAError
    root=Path(__file__).resolve().parents[1]/'infra'
    payload={name:(root/name).read_text(encoding='utf-8') for name in ('qa_harness.py','followup_checks.py')}
    payload['job.json']=json.dumps(job)
    started=time.monotonic()
    try:
        with session(), sandbox.create_sandbox(persistent=False,execution_time_limit=timeout+20,
                resources=SandboxResources(vcpus=1),network_policy=NetworkPolicy.deny_all(),destroy=True) as vm:
            with tempfile.TemporaryFile() as output:
                result=vm.run_command('python3',['-c',BOOTSTRAP],sudo=True,input=json.dumps(payload).encode(),
                    stdout=output,stderr=output,kill_after=timeout)
                if result.returncode!=0: raise QAError('cloud harness failed or timed out')
                size=output.tell()
                if size>65536: raise QAError('cloud harness output exceeded limit')
                output.seek(0);lines=output.read().decode().strip().splitlines()
                data=json.loads(lines[-1])
                if not isinstance(data,dict) or type(data.get('passed')) is not bool: raise QAError('invalid cloud harness result')
                data['_elapsed_seconds']=round(time.monotonic()-started,2)
                return data
    except QAError: raise
    except Exception as exc:
        raise QAError('Vercel sandbox unavailable: '+type(exc).__name__) from None

