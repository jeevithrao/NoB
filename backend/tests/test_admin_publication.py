"""Guarded publication and withdrawal, with public-catalogue and concurrency checks."""
import asyncio
from tests.test_admin_draft_editor import admin_headers, make_draft, detail
from tests.helpers import auth, signup, put_audio

async def ready(client,h):
    tid=await make_draft(client,h)
    put_audio("publish-test.mp3")
    r=await client.post(f"/admin/tours/{tid}/stops",headers=h,json={"name":"Stop","lat":12.9,"lng":77.6,"audio_filename":"publish-test.mp3"})
    assert r.status_code==201,r.text
    return tid

async def test_guarded_publish_and_withdraw(client):
    h=await admin_headers(client)
    tid=await make_draft(client,h)
    root=f"/admin/tours/{tid}"
    assert (await client.get(f"/tours/{tid}")).status_code==404
    assert (await client.post(f"{root}/publish?draft_version=1",headers=h)).status_code==400
    put_audio("publish-test.mp3")
    assert (await client.post(f"{root}/stops",headers=h,json={"name":"Stop","lat":12.9,"lng":77.6,"audio_filename":"publish-test.mp3"})).status_code==201
    assert (await client.post(f"{root}/publish?draft_version=1",headers=h)).status_code==409
    r=await client.post(f"{root}/publish?draft_version=2",headers=h)
    assert r.status_code==200,r.text
    assert r.json()["is_published"] is True and r.json()["content_version"]==3
    assert (await client.get(f"/tours/{tid}")).status_code==200
    assert (await client.post(f"{root}/publish?draft_version=3",headers=h)).status_code==409
    assert (await client.post(f"{root}/unpublish?draft_version=2",headers=h)).status_code==409
    r=await client.post(f"{root}/unpublish?draft_version=3",headers=h)
    assert r.status_code==200,r.text
    assert r.json()["is_published"] is False and r.json()["content_version"]==4
    assert (await client.get(f"/tours/{tid}")).status_code==404
    assert (await client.post(f"{root}/publish?draft_version=4",headers=h)).status_code==409
    assert (await detail(client,h,tid))["draft_editable"] is False

async def test_guarded_withdraw_and_concurrent_booking(client):
    h=await admin_headers(client)
    tid=await ready(client,h)
    root=f"/admin/tours/{tid}"
    assert (await client.post(f"{root}/publish?draft_version=2",headers=h)).status_code==200
    u=await signup(client)
    uh=auth(u["access_token"])
    assert (await client.post(f"{root}/unpublish?draft_version=3",headers=uh)).status_code==403
    withdrawal,booking=await asyncio.gather(
        client.post(f"{root}/unpublish?draft_version=3",headers=h),
        client.post("/purchases",headers=uh,json={"tour_id":tid}),
    )
    assert (withdrawal.status_code,booking.status_code) in [(200,404),(409,201)],(withdrawal.text,booking.text)
    actual=await detail(client,h,tid)
    assert actual["is_published"]==(booking.status_code==201)
    if booking.status_code==201:
        r=await client.post(f"{root}/unpublish?draft_version=3",headers=h)
        assert r.status_code==409 and r.json()["error"]["code"]=="WALK_HAS_HISTORY"

async def test_existing_free_walk_session_blocks_withdrawal(client):
    h=await admin_headers(client)
    tid=await ready(client,h)
    root=f"/admin/tours/{tid}"
    assert (await client.put(f"{root}?draft_version=2",headers=h,json={"price_paise":0,"is_free":True})).status_code==200
    assert (await client.post(f"{root}/publish?draft_version=3",headers=h)).status_code==200
    u=await signup(client)
    r=await client.post("/sessions",headers=auth(u["access_token"]),json={"tour_id":tid})
    assert r.status_code==201,r.text
    r=await client.post(f"{root}/unpublish?draft_version=4",headers=h)
    assert r.status_code==409 and r.json()["error"]["code"]=="WALK_HAS_HISTORY"
