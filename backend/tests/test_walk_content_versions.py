"""Version opt-in, immutability, archive compatibility and legacy behavior."""
import asyncio
import uuid
from datetime import datetime, timezone

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError

from app.models import TourContentVersion
from tests.factories import make_tour
from tests.helpers import arrive, auth, put_audio, signup, start_walk
from tests.test_admin_draft_editor import admin_headers


async def package(client, user, tid):
    r = await client.get(f"/tours/{tid}/package", headers={**auth(user["access_token"]), "X-Device-Id": user["device"]})
    assert r.status_code == 200, r.text
    return r.json()


async def test_pinned_manifest_survives_route_edit_and_archive(client):
    h = await admin_headers(client)
    route = {"type":"LineString","coordinates":[[77.6,12.9],[77.61,12.91]]}
    tour = await make_tour(client, is_free=True, stops=3, route_geojson=route)
    tid = tour["id"]
    put_audio("test/01.mp3", "test/02.mp3", "test/03.mp3", "test/04.mp3")
    u = await signup(client)
    original = await package(client,u,tid)
    assert original["content_version"] == 1
    r = await client.post("/sessions",headers=auth(u["access_token"]),json={"tour_id":str(tid),"content_version":1})
    assert r.status_code == 201,r.text
    session = r.json()
    assert session["content_version"] == 1
    root = f"/admin/tours/{tid}"
    archived = tour["stop_ids"][1]
    assert (await client.post(f"{root}/stops/{archived}/archive",headers=h)).status_code == 200
    new_route = {"type":"LineString","coordinates":[[77.62,12.92],[77.63,12.93]]}
    assert (await client.put(f"{root}/route",headers=h,json=new_route)).status_code == 200
    new_stop = await client.post(f"{root}/stops",headers=h,json={"name":"New stop","lat":12.92,"lng":77.62,"audio_filename":"test/04.mp3"})
    assert new_stop.status_code == 201,new_stop.text
    new_id = new_stop.json()["id"]
    assert (await client.put(root,headers=h,json={"name":"Renamed walk","duration_min":60,"distance_km":3})).status_code == 200
    other = await signup(client)
    latest = await package(client,other,tid)
    assert latest["content_version"] > 1 and latest["route"] == new_route
    assert str(archived) not in [s["id"] for s in latest["stops"]]
    assert new_id in [s["id"] for s in latest["stops"]]
    pinned = await package(client,u,tid)
    assert pinned["content_version"] == 1 and pinned["route"] == route
    assert [s["id"] for s in pinned["stops"]] == original_ids(original)
    assert pinned["name"] == original["name"]
    assert (await arrive(client,u["access_token"],session["id"],[archived]))["accepted"] == 1
    event = {"client_event_id":str(uuid.uuid4()),"stop_id":new_id,"event_type":"arrived","occurred_at":datetime.now(timezone.utc).isoformat()}
    denied = await client.post(f"/sessions/{session['id']}/events/batch",headers=auth(u["access_token"]),json={"events":[event]})
    assert denied.status_code == 422
    summary = (await client.get(f"/sessions/{session['id']}/summary",headers=auth(u["access_token"]))).json()
    assert summary["stop_count"] == 3 and summary["tour_name"] == original["name"]
    assert summary["duration_min"] == 45 and summary["distance_km"] == 2
    stale = await client.post("/sessions",headers=auth(other["access_token"]),json={"tour_id":str(tid),"content_version":1})
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "WALK_VERSION_MISMATCH"
    resume = await client.post("/sessions",headers=auth(u["access_token"]),json={"tour_id":str(tid),"content_version":1})
    assert resume.status_code == 201 and resume.json()["id"] == session["id"]
    wrong = await client.post("/sessions",headers=auth(u["access_token"]),json={"tour_id":str(tid),"content_version":latest["content_version"]})
    assert wrong.status_code == 409


def original_ids(package):
    return [s["id"] for s in package["stops"]]


async def test_legacy_sessions_are_not_silently_reassigned(client):
    t = await make_tour(client,is_free=True)
    u = await signup(client)
    legacy = await start_walk(client,u["access_token"],t["id"])
    assert legacy["content_version"] is None
    current = await package(client,u,t["id"])
    r = await client.post("/sessions",headers=auth(u["access_token"]),json={"tour_id":str(t["id"]),"content_version":current["content_version"]})
    assert r.status_code == 201 and r.json()["id"] == legacy["id"]
    assert r.json()["content_version"] is None


async def test_concurrent_capture_and_start_single_version(client):
    t = await make_tour(client,is_free=True)
    u = await signup(client)
    other = await signup(client)
    packages = await asyncio.gather(package(client,u,t["id"]),package(client,other,t["id"]))
    assert all(p["content_version"] == 1 for p in packages)
    body={"tour_id":str(t["id"]),"content_version":1}
    a,b=await asyncio.gather(*[client.post("/sessions",headers=auth(u["access_token"]),json=body) for _ in range(2)])
    assert a.status_code == b.status_code == 201
    assert a.json()["id"] == b.json()["id"]
    async with client.session_factory() as db:
        rows=(await db.execute(select(TourContentVersion).where(TourContentVersion.tour_id==t["id"]))).scalars().all()
        assert len(rows)==1
        assert "audio_url" not in rows[0].manifest["stops"][0]
        assert "audio_filename" in rows[0].manifest["stops"][0]
        with pytest.raises(DBAPIError):
            await db.execute(text("UPDATE tour_content_versions SET manifest = '{}'::jsonb WHERE tour_id = :tid"),{"tid":t["id"]})
        await db.rollback()
