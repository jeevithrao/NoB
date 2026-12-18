"""Real PostgreSQL regressions for version-guarded stop editing and audio."""
from tests.helpers import auth, signup, FAKE_MP3
from tests.test_admin_draft_editor import admin_headers, make_draft, detail


async def add(client, h, tid, version, name):
    r = await client.post(f"/admin/tours/{tid}/stops?draft_version={version}",
                          headers=h, json={"name":name,"lat":12.9,"lng":77.6,"trigger_radius_m":30})
    assert r.status_code == 201, r.text
    return r.json()["id"]


async def test_draft_stop_lifecycle_and_preview(client):
    h = await admin_headers(client)
    tid = await make_draft(client, h)
    root = f"/admin/tours/{tid}/stops"
    a = await add(client, h, tid, 1, "Market")
    b = await add(client, h, tid, 2, "Garden")
    r = await client.put(f"{root}/order?draft_version=3",headers=h,json={"stop_ids":[b,a]})
    assert r.status_code == 200 and [s["id"] for s in r.json()] == [b,a], r.text
    r = await client.put(f"{root}/{b}?draft_version=4",headers=h,json={"name":"Park","trigger_radius_m":50})
    assert r.status_code == 200 and r.json()["name"] == "Park", r.text
    r = await client.post(f"{root}/{a}/archive?draft_version=5",headers=h)
    assert r.status_code == 200 and r.json()["archived_at"], r.text
    r = await client.put(f"{root}/{a}?draft_version=6",headers=h,json={"name":"Archived overwrite"})
    assert r.status_code == 409
    r = await client.post(f"{root}/{a}/restore?draft_version=6",headers=h)
    assert r.status_code == 200 and r.json()["archived_at"] is None and r.json()["order_index"] == 2, r.text
    media = f"{root}/{a}/audio"
    assert (await client.get(media,headers=h)).status_code == 404
    invalid = await client.post(f"{media}?draft_version=7",headers=h,files={"file":("invalid.mp3",b"bad bytes","audio/mpeg")})
    assert invalid.status_code == 415, invalid.text
    uploaded = await client.post(f"{media}?draft_version=7",headers=h,files={"file":("test.mp3",FAKE_MP3,"audio/mpeg")})
    assert uploaded.status_code == 201 and uploaded.json()["audio_filename"], uploaded.text
    fetched = await client.get(media,headers=h)
    assert fetched.status_code == 200 and fetched.content == FAKE_MP3
    assert fetched.headers["content-type"].startswith("audio/mpeg")
    assert "no-store" in fetched.headers["cache-control"]
    assert (await client.get(media)).status_code == 401
    user = await signup(client)
    assert (await client.get(media,headers=auth(user["access_token"]))).status_code == 403
    final = await detail(client,h,tid)
    assert final["content_version"] == 8 and final["is_published"] is False
    assert [(s["name"],s["order_index"]) for s in final["stops"]] == [("Park",1),("Market",2)]


async def test_stale_cross_tour_and_published_stop_mutations_rejected(client):
    h = await admin_headers(client)
    tid = await make_draft(client,h)
    other = await make_draft(client,h)
    a = await add(client,h,tid,1,"Stop")
    root = f"/admin/tours/{tid}/stops"
    bad = await client.put(f"{root}/{a}?draft_version=1",headers=h,json={"name":"Stale"})
    assert bad.status_code == 409 and bad.json()["error"]["code"] == "DRAFT_VERSION_MISMATCH"
    assert (await client.put(f"/admin/tours/{other}/stops/{a}?draft_version=1",headers=h,json={"name":"Cross tour"})).status_code == 404
    assert (await client.post(f"{root}?draft_version=2",headers=h,json={"name":" ", "lat":12.9,"lng":77.6})).status_code == 422
    assert (await client.post(f"{root}/{a}/audio?draft_version=2",headers=h,files={"file":("test.mp3",FAKE_MP3,"audio/mpeg")})).status_code == 201
    assert (await client.post(f"/admin/tours/{tid}/publish",headers=h)).status_code == 200
    current = await detail(client,h,tid)
    v = current["content_version"]
    for path, method, body in [
        (root,"POST",{"name":"Blocked","lat":12.9,"lng":77.6}),
        (f"{root}/order","PUT",{"stop_ids":[a]}),
        (f"{root}/{a}","PUT",{"name":"Blocked"}),
        (f"{root}/{a}/archive","POST",None),
        (f"{root}/{a}/restore","POST",None),
        (f"{root}/{a}/audio","DELETE",None),
    ]:
        r = await client.request(method,f"{path}?draft_version={v}",headers=h,json=body)
        assert r.status_code == 409 and r.json()["error"]["code"] == "DRAFT_NOT_EDITABLE",r.text
    r = await client.post(f"{root}/{a}/audio?draft_version={v}",headers=h,files={"file":("new.mp3",FAKE_MP3,"audio/mpeg")})
    assert r.status_code == 409
    assert (await detail(client,h,tid))["content_version"] == v


async def test_remove_draft_audio_requires_version_and_preserves_file(client):
    from app.routers.media import resolve_media_file

    h = await admin_headers(client)
    tid = await make_draft(client, h)
    sid = await add(client, h, tid, 1, "Quiet garden")
    path = f"/admin/tours/{tid}/stops/{sid}/audio"
    up = await client.post(f"{path}?draft_version=2", headers=h,
                           files={"file": ("test.mp3", FAKE_MP3, "audio/mpeg")})
    assert up.status_code == 201, up.text
    filename = up.json()["audio_filename"]
    assert (await client.delete(path, headers=h)).status_code == 422
    assert (await client.delete(f"{path}?draft_version=2", headers=h)).status_code == 409
    assert (await client.delete(f"{path}?draft_version=3")).status_code == 401
    ordinary = await signup(client)
    assert (await client.delete(f"{path}?draft_version=3", headers=auth(ordinary["access_token"]))).status_code == 403
    removed = await client.delete(f"{path}?draft_version=3", headers=h)
    assert removed.status_code == 200 and removed.json()["audio_filename"] is None, removed.text
    assert resolve_media_file(f"audio/{filename}") is not None
    assert (await client.get(path, headers=h)).status_code == 404
    assert (await detail(client, h, tid))["content_version"] == 4
    assert (await client.delete(f"{path}?draft_version=4", headers=h)).status_code == 409
