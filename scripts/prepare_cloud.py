from pathlib import Path
import shutil
root=Path(__file__).resolve().parents[1]
out=root/'web/api/runtime'
for folder in ['runner','infra']:(out/folder).mkdir(parents=True,exist_ok=True)
for name in ['runner/vercel_qa.py','infra/qa_harness.py','infra/followup_checks.py']:
    shutil.copy2(root/name,out/name)
(out/'runner/docker_qa.py').write_text('class QAError(Exception): pass\n')
