"""One free Render instance supervises API and trusted coordinator; code runs remotely."""
import os,signal,subprocess,sys,time
from pathlib import Path
root=Path(__file__).resolve().parents[1]
port=os.environ.get('PORT','8000')
env={**os.environ,'API_BASE_URL':f'http://127.0.0.1:{port}/api','PYTHONUNBUFFERED':'1'}
children=[]
def stop(*args):
    for child in children:
        if child.poll() is None: child.terminate()
signal.signal(signal.SIGTERM,stop)
signal.signal(signal.SIGINT,stop)
try:
    children.append(subprocess.Popen([sys.executable,'-m','uvicorn','api.main:app','--host','0.0.0.0','--port',port],cwd=root,env=env))
    children.append(subprocess.Popen([sys.executable,'-m','runner.worker'],cwd=root,env=env))
    while all(child.poll() is None for child in children):time.sleep(1)
finally:
    stop()
    for child in children:
        try:child.wait(timeout=10)
        except subprocess.TimeoutExpired:child.kill()
