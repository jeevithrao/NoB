"""Disposable TLS gateway smoke tests, no external payments/email."""
import hashlib
import json
import os
import subprocess
import tempfile
from pathlib import Path

if os.environ.get("NOB_STAGING_TEST") != "disposable-ci":
    raise SystemExit("Refusing non-CI execution")
CERT=Path(os.environ["NOB_CERT_DIR"])/"cert.pem"
MAP=Path(os.environ["NOB_MAP_RELEASE"])

def request(path,admin=False,method="GET",data=None,headers=()):
    host="admin.nob.test" if admin else "walker.nob.test"
    port=9443 if admin else 8443
    with tempfile.TemporaryDirectory() as d:
        body=Path(d)/"body";head=Path(d)/"headers"
        cmd=["curl","--silent","--show-error","--max-time","20","--noproxy","*","--path-as-is",
             "--cacert",str(CERT),"--resolve",f"{host}:{port}:127.0.0.1","-X",method,
             "-D",str(head),"-o",str(body),"-w","%{http_code}"]
        if data is not None:cmd+=["-H","Content-Type: application/json","--data",json.dumps(data)]
        for h in headers:cmd+=["-H",h]
        status=int(subprocess.check_output(cmd+[f"https://{host}:{port}"+path],text=True))
        result={k.lower():v.strip() for line in head.read_text().splitlines() if ":" in line for k,v in [line.split(":",1)]}
        return status,result,body.read_bytes()

def expect(path,status,**kw):
    result=request(path,**kw)
    assert result[0]==status,(path,result[0],result[2][:200])
    return result

_,h,b=expect("/",200)
assert b"<title>Footnotes of Bangalore</title>" in b, "Unexpected walker frontend title"
assert h["cache-control"]=="no-store"
assert h["x-frame-options"]=="DENY"
assert "worker-src 'self' blob:" in h["content-security-policy-report-only"]
expect("/sw.js",200)
assert expect("/assets/not-present.js",404)[1]["cache-control"]=="no-store"
expect("/api/health/ready",200)
expect("/api/tours",200)
expect("/api/docs",404)
expect("/api/openapi.json",404)
for path in ["/api/admin","/api/admin/tours","/api/auth/admin/login","/api//admin/tours","/api/tours/../admin/tours","/api/%61dmin/tours","/api/auth%2fadmin/login","/api/%252e%252e/admin/tours","/api/tours/%2e%2e/admin/tours"]:
    status,_,_=request(path)
    assert status in (400,404),(path,status)
expect("/api/auth/admin/login",404,method="POST",data={})
expect("/media/audio/guess.mp3?exp=1&sig=bad",403)
_,h,b=expect("/maps/bengaluru/manifest.json",200)
m=json.loads(b)
assert h["cache-control"]=="no-store"
_,h,b=expect(m["path"],200)
assert len(b)==m["bytes"] and hashlib.sha256(b).hexdigest()==m["sha256"]
assert "immutable" in h["cache-control"]
assert expect(m["path"],206,headers=["Range: bytes=0-126"])[2][:8]==b"PMTiles\x03"
expect("/maps/bengaluru/NOTICE.txt",200)
expect("/maps/bengaluru/missing.pmtiles",404)
assert expect("/maps/bengaluru/pilot/"+("a"*64)+".pmtiles",404)[1]["cache-control"]=="no-store"
expect("/webhooks/payment",401,method="POST",data={})
_,h,_=expect("/",200,admin=True)
assert "script-src 'self';" in h["content-security-policy"]
assert "frame-src 'none'" in h["content-security-policy"]
assert "'unsafe-inline'" not in h["content-security-policy"].split("script-src",1)[1].split(";",1)[0]
expect("/src/app.js",200,admin=True)
expect("/api/admin/tours",401,admin=True)
expect("/api/tours",404,admin=True)
_,h,b=expect("/api/auth/admin/login",200,admin=True,method="POST",data={
    "email":"ci-staging-admin@example.com","password":"ci-staging-only-password-123","device_identifier":"ci-staging-admin-device"})
assert h["cache-control"]=="no-store"
token=json.loads(b)["access_token"]
auth=["Authorization: Bearer "+token]
expect("/api/admin/tours",200,admin=True,headers=auth)
expect("/api/admin/tours",404,headers=auth)
# Even a valid admin JWT cannot reach the admin router on the walker origin.
expect("/api/auth/logout",204,admin=True,method="POST",headers=auth)
print("PASS: TLS, real static builds, private admin route isolation, signed-media denial, archive SHA/range and real admin auth")
