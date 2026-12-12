"""Check actual running containers, not CLI formatting or suppressed errors."""
import json
import os
import subprocess

if os.environ.get("NOB_STAGING_TEST") != "disposable-ci" or os.environ.get("COMPOSE_PROJECT_NAME") != "nob-staging-ci":
    raise SystemExit("Refusing non-CI execution")

COMPOSE=["docker","compose","-f","compose.staging.yml"]
def run(*args):
    return subprocess.check_output(args,text=True).strip()

def inspect(service):
    cid=run(*COMPOSE,"ps","-q",service)
    assert cid and "\n" not in cid,(service,"expected exactly one running container")
    info=json.loads(run("docker","inspect",cid))[0]
    assert info["State"]["Running"],service
    assert info["Config"]["Labels"]["com.docker.compose.project"]=="nob-staging-ci",service
    return info

def bindings(info):
    # Docker may include exposed ports with null bindings. Those are NOT
    # published ports. Inspect both runtime and configured host bindings.
    return {port:rows for port,rows in (info["NetworkSettings"].get("Ports") or {}).items() if rows}

for service in ("db","backend","gateway"):
    info=inspect(service)
    ports=bindings(info)
    configured=info["HostConfig"].get("PortBindings") or {}
    if service=="gateway":
        expected={"8443/tcp":[{"HostIp":"127.0.0.1","HostPort":"8443"}],
                  "9443/tcp":[{"HostIp":"127.0.0.1","HostPort":"9443"}]}
        assert ports==expected,(service,ports)
        assert configured==expected,(service,configured)
    else:
        assert not ports,(service,"published runtime ports",ports)
        assert not any(configured.values()),(service,"configured host bindings",configured)
    assert info["HostConfig"]["NetworkMode"]!="host",service
    if service in ("backend","gateway"):
        uid=int(run(*COMPOSE,"exec","-T",service,"id","-u"))
        status=run(*COMPOSE,"exec","-T",service,"cat","/proc/1/status")
        process_uid=[int(x) for x in next(line for line in status.splitlines() if line.startswith("Uid:")).split()[1:]]
        assert uid>0 and all(x==uid for x in process_uid),(service,uid,process_uid)
        if service=="backend":assert uid==10001,(service,uid)
        hc=info["HostConfig"]
        assert hc["ReadonlyRootfs"],service
        assert "ALL" in (hc["CapDrop"] or []),service
        assert any(x.startswith("no-new-privileges") for x in (hc["SecurityOpt"] or [])),service
        print(f"PASS: {service} UID {uid}, non-root PID 1, read-only filesystem, dropped capabilities",flush=True)
    print(f"PASS: {service} host bindings {ports}",flush=True)
