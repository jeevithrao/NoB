"""Candidate checkout only: preserve exact generated contract and review all changes."""
import difflib
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

ROOT=Path(__file__).resolve().parents[1]
if os.environ.get("GITHUB_ACTIONS")!="true" or os.environ.get("DATABASE_URL_SYNC")!="postgresql://nob_user:nob_pass@localhost:5432/nob_test":
    raise SystemExit("Refusing non-disposable CI execution")
out=Path(sys.argv[1])
out.mkdir(parents=True,exist_ok=True)
snapshot=ROOT/"docs/openapi.json"
before=snapshot.read_text(encoding="utf-8")
subprocess.run([sys.executable,str(ROOT/"backend/scripts/export_openapi.py")],cwd=ROOT/"backend",check=True)
after=snapshot.read_text(encoding="utf-8")
(out/"openapi.json").write_text(after,encoding="utf-8")
diff="".join(difflib.unified_diff(before.splitlines(keepends=True),after.splitlines(keepends=True),fromfile="current",tofile="candidate",n=2))
(out/"openapi.diff").write_text(diff,encoding="utf-8")
print("Candidate OpenAPI SHA256:",hashlib.sha256(after.encode()).hexdigest(),flush=True)
print("Candidate OpenAPI Git blob SHA:",hashlib.sha1(f"blob {len(after.encode())}\0".encode()+after.encode()).hexdigest(),flush=True)
old,new=json.loads(before),json.loads(after)
def operations(d):
    return {(path,method) for path,entry in d["paths"].items() for method in entry if method in {"get","post","put","patch","delete","head","options","trace"}}
assert operations(old)==operations(new),("API operation set changed",operations(old)-operations(new),operations(new)-operations(old))
def changes(a,b,path=()):
    if isinstance(a,dict) and isinstance(b,dict):
        for key in sorted(set(a)|set(b)):
            if key not in a:yield {"path":list(path+(key,)),"kind":"add","new":b[key]}
            elif key not in b:yield {"path":list(path+(key,)),"kind":"remove","old":a[key]}
            else:yield from changes(a[key],b[key],path+(key,))
    elif isinstance(a,list) and isinstance(b,list) and len(a)==len(b):
        for i,(x,y) in enumerate(zip(a,b)):yield from changes(x,y,path+(i,))
    elif a!=b or type(a)!=type(b):
        yield {"path":list(path),"kind":"replace","old":a,"new":b}
delta=list(changes(old,new))
(out/"openapi-changes.json").write_text(json.dumps(delta,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
print("OpenAPI operation count:",len(operations(new)),"; semantic changes:",len(delta),flush=True)
# Log the exact small delta for independent review; larger diffs stay in artifact.
encoded=json.dumps(delta,ensure_ascii=False,separators=(",",":"))
if len(encoded)<=24000:print("OPENAPI_DELTA_JSON="+encoded,flush=True)
else:print("OpenAPI delta exceeds log limit; review uploaded artifact.",flush=True)
print("Snapshot updated in disposable candidate checkout only; adoption requires review.",flush=True)
