"""Version-guarded route writes against real PostgreSQL."""
from tests.test_admin_draft_editor import admin_headers, make_draft, detail
from tests.helpers import auth, signup, put_audio

async def test_route_save_and_stale_rejection(client):
    h = await admin_headers(client)
    tid = await make_draft(client,h)
    url = f"/admin/tours/{tid}/route?draft_version=1"
    route = {"type":"LineString","coordinates":[[77.6,12.9],[77.61,12.91]]}
    for bad in ({"type":"LineString","coordinates":[[0,0],[0,0]]},{"type":"LineString","coordinates":[[181,0],[0,0]]},{"type":"Point","coordinates":[[0,0],[1,1]]}):
        assert (await client.put(url,headers=h,json=bad)).status_code == 422
    user = await signup(client)
    assert (await client.put(url,headers=auth(user["access_token"]),json=route)).status_code == 403
    saved = await client.put(url,headers=h,json=route)
    assert saved.status_code == 200, saved.text
    assert saved.json()["route"] == route and saved.json()["content_version"] == 2
    assert saved.json()["is_published"] is False
    stale = await client.put(url,headers=h,json={"type":"LineString","coordinates":[[0,0],[1,1]]})
    assert stale.status_code == 409
    assert (await detail(client,h,tid))["route"] == route

async def test_live_and_hidden_route_protected(client):
    h = await admin_headers(client)
    tid = await make_draft(client,h)
    put_audio("route-test.mp3")
    r=await client.post(f"/admin/tours/{tid}/stops",headers=h,json={"name":"Stop","lat":12.9,"lng":77.6,"audio_filename":"route-test.mp3"})
    assert r.status_code == 201, r.text
    assert (await client.post(f"/admin/tours/{tid}/publish",headers=h)).status_code == 200
    route={"type":"LineString","coordinates":[[77.6,12.9],[77.61,12.91]]}
    for _ in range(2):
        current=await detail(client,h,tid)
        r=await client.put(f"/admin/tours/{tid}/route?draft_version={current['content_version']}",headers=h,json=route)
        assert r.status_code == 409 and r.json()["error"]["code"] == "DRAFT_NOT_EDITABLE"
        assert (await client.post(f"/admin/tours/{tid}/unpublish",headers=h)).status_code == 200
