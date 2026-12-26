"""Backup/restore drill: source and target are disposable CI projects only."""
import os
from pathlib import Path
import shutil
import tempfile
import uuid
from staging_backup import backup, verify, compose, capture, command, media_inventory, EXPORT_MEDIA, DB_NAME, DB_USER

if os.environ.get("NOB_STAGING_TEST")!="disposable-ci" or os.environ.get("COMPOSE_PROJECT_NAME")!="nob-staging-ci":
    raise SystemExit("Refusing non-CI execution")
SOURCE="nob-staging-ci"
TARGET="nob-staging-restore-"+uuid.uuid4().hex[:12]
src=compose(SOURCE)
dst=compose(TARGET)

def query(cmd,sql):
    return capture(*cmd,"exec","-T","db","psql","-X","-v","ON_ERROR_STOP=1","-U",DB_USER,"-d",DB_NAME,"-At","-c",sql)

def fingerprint(cmd):
    tables=query(cmd,"SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename").splitlines()
    assert tables
    result={}
    for name in tables:
        assert name.replace("_","").isalnum()
        result[name]=query(cmd,f"""SELECT count(*) || ':' || md5(coalesce(string_agg(h,'' ORDER BY h),'')) FROM (SELECT md5(to_jsonb(t)::text) AS h FROM public."{name}" t) s""")
    return result

SEED_IMAGE_FIXTURES="""
from pathlib import Path
from PIL import Image
from app.config import settings
root=Path(settings.IMAGE_DIR)/'ci-restore'
root.mkdir(parents=True,exist_ok=True)
for name,fmt in [('legacy.jpg','JPEG'),('optimized.webp','WEBP')]:
    Image.new('RGB',(32,24),'#A28D6E').save(root/name,format=fmt)
"""
RESTORE_MEDIA="""
import pathlib,sys,tarfile
root=pathlib.Path('/app/media')
if any(p.is_file() or p.is_symlink() for p in root.rglob('*')):
    raise RuntimeError('Restore volume is not empty')
with tarfile.open(fileobj=sys.stdin.buffer,mode='r|gz') as tar:
    for e in tar:
        if not (e.isfile() or e.isdir()):raise RuntimeError('Unsupported entry')
        tar.extract(e,path=root,filter='data')
"""
CHECK_RESTORED="""
import asyncio
from pathlib import Path
from httpx import ASGITransport,AsyncClient
from sqlalchemy import text
from app.database import AsyncSessionLocal
from app.core.security import sign_media_path
from app.config import settings
from app.main import app

async def check():
    async with AsyncSessionLocal() as db:
        row=(await db.execute(text('''
            SELECT s.id, s.content_version, v.manifest
            FROM tour_sessions s JOIN tour_content_versions v
              ON v.tour_id=s.tour_id AND v.content_version=s.content_version
            JOIN tours t ON t.id=s.tour_id
            WHERE s.completed AND t.name LIKE 'CI staging walk %'
            ORDER BY s.id LIMIT 1
        '''))).first()
        assert row and row.content_version
        stops=row.manifest['stops']
        assert len(stops)==2
        async with AsyncClient(transport=ASGITransport(app=app),base_url='http://restore.test') as client:
            for stop in stops:
                name=stop['audio_filename']
                path=Path('/app/media/audio')/name
                assert path.is_file() and path.stat().st_size>0
                url='/media/audio/'+name
                response=await client.get(url+sign_media_path(url,60))
                assert response.status_code==200 and response.content==path.read_bytes()
                response=await client.get(url+'?exp=1&sig=invalid')
                assert response.status_code==403
            for name,mime in [('legacy.jpg','image/jpeg'),('optimized.webp','image/webp')]:
                path=Path(settings.IMAGE_DIR)/'ci-restore'/name
                url='/media/images/ci-restore/'+name
                response=await client.get(url+sign_media_path(url,60))
                assert response.status_code==200 and response.headers['content-type']==mime, (name,response.status_code,response.headers.get('content-type'))
                assert response.content==path.read_bytes()
    print('PASS: restored completed pinned walk, signed narration and both photo formats')
asyncio.run(check())
"""
with tempfile.TemporaryDirectory(prefix="nob-recovery-") as d:
    root=Path(d)
    try:
        backup(SOURCE,root/"live-rejected")
    except RuntimeError as e:
        assert "Stop gateway/backend" in str(e),str(e)
    else:raise AssertionError("Live backup unexpectedly accepted")
    # Explicitly exercise both legacy and new photo formats in the disposable backup.
    command(*src,"exec","-T","backend","python","-c",SEED_IMAGE_FIXTURES)
    command(*src,"stop","gateway","backend")
    target_created=False
    try:
        original=fingerprint(src)
        assert int(original["tour_content_versions"].split(":")[0])>0
        assert query(src,"SELECT count(*) FROM tour_sessions WHERE completed")!="0"
        folder=backup(SOURCE,root/"backups")
        manifest=verify(folder)
        assert len(manifest["media"])>=2
        for name in ("database.dump","media.tar.gz"):
            damaged=root/"damaged"
            shutil.copytree(folder,damaged)
            with (damaged/name).open("ab") as f:f.write(b"corrupt")
            try:verify(damaged)
            except ValueError as e:assert "checksum mismatch" in str(e)
            else:raise AssertionError("Corrupt backup accepted")
            shutil.rmtree(damaged)
        assert not capture("docker","ps","-aq","--filter","label=com.docker.compose.project="+TARGET)
        assert not capture("docker","volume","ls","-q","--filter","label=com.docker.compose.project="+TARGET)
        target_created=True
        command(*dst,"up","-d","--wait","--wait-timeout","120","db")
        assert query(dst,"SELECT count(*) FROM pg_tables WHERE schemaname='public'")=="0"
        verify(folder)
        with (folder/"database.dump").open("rb") as f:
            command(*dst,"exec","-T","db","pg_restore","-U",DB_USER,"-d",DB_NAME,
                    "--no-owner","--no-acl","--exit-on-error","--single-transaction",stdin=f)
        with (folder/"media.tar.gz").open("rb") as f:
            command(*dst,"run","--rm","--no-deps","-T","backend","python","-c",RESTORE_MEDIA,stdin=f)
        assert fingerprint(dst)==original,"Restored database differs"
        exported=root/"restored-media.tar.gz"
        with exported.open("wb") as f:
            command(*dst,"run","--rm","--no-deps","-T","backend","python","-c",EXPORT_MEDIA,stdout=f)
        assert media_inventory(exported)==manifest["media"],"Restored media differs"
        command(*dst,"run","--rm","--no-deps","-T","backend","python","-c",CHECK_RESTORED)
        assert fingerprint(src)==original,"Source database changed"
        print("PASS: live-writer guard, private checksummed backup, tamper rejection, separate database/media restore, matching records and source preserved",flush=True)
    finally:
        try:
            if target_created:command(*dst,"down","-v","--remove-orphans")
        finally:
            command(*src,"up","-d","--no-deps","backend","gateway")
