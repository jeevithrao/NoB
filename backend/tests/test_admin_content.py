"""Admin content API: security (same backend as the walker app) and the editing rules."""
import os
import re
import uuid

import pytest
from sqlalchemy import select, text

from app.models import AdminAuditLog, Stop, Tour
from tests.factories import make_admin, make_tour
from tests.helpers import FAKE_MP3, arrive, auth, buy, put_audio, signup, start_walk


def _h(admin):
    return auth(admin["access_token"])


async def _new_tour(client, admin, **fields):
    resp = await client.post("/admin/tours", json={"name": "Draft walk", **fields}, headers=_h(admin))
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _new_stop(client, admin, tour_id, name="S", **fields):
    body = {"name": name, "lat": 12.95, "lng": 77.57, **fields}
    resp = await client.post(f"/admin/tours/{tour_id}/stops", json=body, headers=_h(admin))
    assert resp.status_code == 201, resp.text
    return resp.json()


def _mp3(name="n.mp3", data=FAKE_MP3):
    return {"file": (name, data, "audio/mpeg")}


# ------------------------------------------------------------------ the guard covers every admin route


def _admin_route_templates():
    # The router's own registrations remain inspectable even in FastAPI versions
    # that lazily include routers in app.routes. Do not use private internals.
    from app.routers.admin import router
    from app.routers.admin_quests import router as quests_router

    return {
        (method, route.path)
        for registered_router in (router, quests_router)
        for route in registered_router.routes
        for method in (getattr(route, "methods", set()) or set()) - {"HEAD", "OPTIONS"}
        if getattr(route, "path", "").startswith("/admin/")
    }


def _admin_routes():
    return sorted(
        (method, re.sub(r"\{[^}]+\}", str(uuid.uuid4()), path))
        for method, path in _admin_route_templates()
    )


def test_route_discovery_finds_the_admin_surface():
    from app.main import app

    registered = _admin_route_templates()
    documented = {
        (method.upper(), path)
        for path, operations in app.openapi()["paths"].items()
        if path.startswith("/admin/")
        for method in operations
        if method in {"get", "post", "put", "patch", "delete", "trace"}
    }
    assert len(registered) >= 20
    assert registered == documented, (registered - documented, documented - registered)
    assert len(_admin_routes()) == len(registered)


@pytest.mark.parametrize("method,path", _admin_routes())
async def test_every_admin_route_rejects_anonymous_and_normal_users(client, method, path):
    """Exercise each registered admin operation through the actual HTTP app."""
    assert (await client.request(method, path)).status_code == 401
    user = await signup(client)
    resp = await client.request(method, path, headers=auth(user["access_token"]))
    assert resp.status_code == 403
    assert resp.json()["error"]["code"] == "ADMIN_REQUIRED"


async def test_signup_cannot_choose_a_role(client):
    resp = await client.post(
        "/auth/signup",
        json={"email": "sneaky@example.com", "password": "correct-horse-1", "device_id": "d1", "role": "admin",
              "terms_accepted": True, "privacy_accepted": True},
    )
    if resp.status_code in (200, 201):
        token = resp.json().get("access_token")
        if token:
            assert (await client.get("/admin/purchases", headers=auth(token))).status_code == 403


# ------------------------------------------------------------------ drafts stay private


async def test_new_tours_are_drafts_even_if_the_body_says_otherwise(client):
    admin = await make_admin(client)
    resp = await client.post("/admin/tours", json={"name": "Sneaky", "is_published": True}, headers=_h(admin))
    assert resp.status_code == 201
    assert resp.json()["is_published"] is False
    tour_id = resp.json()["id"]
    assert (await client.get(f"/tours/{tour_id}")).status_code == 404
    assert tour_id not in [t["id"] for t in (await client.get("/tours")).json()]
    listed = (await client.get("/admin/tours", headers=_h(admin))).json()
    assert tour_id in [t["id"] for t in listed]


async def test_draft_package_is_not_downloadable(client):
    admin = await make_admin(client)
    tour = await make_tour(client, published=False, is_free=True)
    user = await signup(client)
    resp = await client.get(f"/tours/{tour['id']}/package", headers={**auth(user["access_token"]), "X-Device-Id": "d"})
    assert resp.status_code == 404


# ------------------------------------------------------------------ route


GOOD_ROUTE = {"type": "LineString", "coordinates": [[77.570, 12.945], [77.572, 12.947], [77.575, 12.950]]}


async def test_route_is_stored_versioned_and_sent_in_the_package(client):
    admin = await make_admin(client)
    tour = await make_tour(client, is_free=True)
    before = (await client.get(f"/admin/tours/{tour['id']}", headers=_h(admin))).json()["content_version"]
    resp = await client.put(f"/admin/tours/{tour['id']}/route", json=GOOD_ROUTE, headers=_h(admin))
    assert resp.status_code == 200, resp.text
    assert resp.json()["route"] == GOOD_ROUTE
    assert resp.json()["content_version"] == before + 1

    user = await signup(client)
    pkg = await client.get(f"/tours/{tour['id']}/package", headers={**auth(user["access_token"]), "X-Device-Id": "d"})
    assert pkg.status_code == 200
    assert pkg.json()["route"] == GOOD_ROUTE
    assert pkg.json()["content_version"] == before + 1


@pytest.mark.parametrize(
    "route",
    [
        {"type": "Polygon", "coordinates": [[0, 0], [1, 1]]},
        {"type": "LineString", "coordinates": [[77.5, 12.9]]},
        {"type": "LineString", "coordinates": [[77.5, 12.9], [77.6, 95.0]]},
        {"type": "LineString", "coordinates": [[77.5, 12.9], [200.0, 12.9]]},
        {"type": "LineString", "coordinates": [[77.5, 12.9, 5.0], [77.6, 12.95, 5.0]]},
        {"type": "LineString", "coordinates": [[77.5, 12.9]] * 5001},
        {"type": "LineString", "coordinates": "nope"},
    ],
)
async def test_bad_routes_are_rejected(client, route):
    admin = await make_admin(client)
    tour = await make_tour(client)
    resp = await client.put(f"/admin/tours/{tour['id']}/route", json=route, headers=_h(admin))
    assert resp.status_code == 422
    assert (await client.get(f"/admin/tours/{tour['id']}", headers=_h(admin))).json()["route"] is None


# ------------------------------------------------------------------ stops


async def test_stops_append_edit_and_stay_inside_their_own_tour(client):
    admin = await make_admin(client)
    a, b = await _new_tour(client, admin), await _new_tour(client, admin)
    s1 = await _new_stop(client, admin, a["id"], "One")
    s2 = await _new_stop(client, admin, a["id"], "Two")
    assert (s1["order_index"], s2["order_index"]) == (1, 2)

    ok = await client.put(f"/admin/tours/{a['id']}/stops/{s1['id']}", json={"name": "Uno", "lat": 12.96}, headers=_h(admin))
    assert ok.status_code == 200 and ok.json()["name"] == "Uno"

    wrong_tour = await client.put(f"/admin/tours/{b['id']}/stops/{s1['id']}", json={"name": "Hijack"}, headers=_h(admin))
    assert wrong_tour.status_code == 404

    taken = await client.post(
        f"/admin/tours/{a['id']}/stops", json={"order_index": 1, "name": "Dup", "lat": 12.9, "lng": 77.5}, headers=_h(admin)
    )
    assert taken.status_code == 409


@pytest.mark.parametrize(
    "bad",
    [
        {"lat": 91, "lng": 77.5},
        {"lat": 12.9, "lng": 181},
        {"lat": 12.9, "lng": 77.5, "trigger_radius_m": 5},
        {"lat": 12.9, "lng": 77.5, "trigger_radius_m": 100000},
        {"lat": 12.9, "lng": 77.5, "name": ""},
        {"lat": 12.9, "lng": 77.5, "audio_filename": "../../etc/passwd"},
        {"lat": 12.9, "lng": 77.5, "audio_filename": "/abs.mp3"},
        {"lat": 12.9, "lng": 77.5, "narrative_text": "x" * 20001},
    ],
)
async def test_stop_input_bounds(client, bad):
    admin = await make_admin(client)
    tour = await _new_tour(client, admin)
    body = {"name": "S", **bad}
    resp = await client.post(f"/admin/tours/{tour['id']}/stops", json=body, headers=_h(admin))
    assert resp.status_code == 422, resp.text


async def test_reorder_needs_every_stop_exactly_once(client):
    admin = await make_admin(client)
    tour = await _new_tour(client, admin)
    ids = [(await _new_stop(client, admin, tour["id"], f"S{i}"))["id"] for i in range(3)]
    url = f"/admin/tours/{tour['id']}/stops/order"
    assert (await client.put(url, json={"stop_ids": ids[:2]}, headers=_h(admin))).status_code == 400
    assert (await client.put(url, json={"stop_ids": [ids[0], ids[0], ids[1]]}, headers=_h(admin))).status_code == 400
    assert (await client.put(url, json={"stop_ids": ids + [str(uuid.uuid4())]}, headers=_h(admin))).status_code == 400
    ok = await client.put(url, json={"stop_ids": [ids[2], ids[0], ids[1]]}, headers=_h(admin))
    assert ok.status_code == 200
    assert [s["id"] for s in ok.json()] == [ids[2], ids[0], ids[1]]
    assert [s["order_index"] for s in ok.json()] == [1, 2, 3]


async def test_archive_hides_the_stop_but_keeps_walk_history(client):
    admin = await make_admin(client)
    tour = await make_tour(client, stops=3, is_free=True)
    put_audio("test/01.mp3", "test/02.mp3", "test/03.mp3")
    user = await signup(client)
    session = await start_walk(client, user["access_token"], tour["id"])
    stop_id = tour["stop_ids"][1]

    resp = await client.post(f"/admin/tours/{tour['id']}/stops/{stop_id}/archive", headers=_h(admin))
    assert resp.status_code == 200 and resp.json()["archived_at"]

    pkg = await client.get(f"/tours/{tour['id']}/package", headers={**auth(user["access_token"]), "X-Device-Id": "d"})
    names = [s["name"] for s in pkg.json()["stops"]]
    assert "Stop 2" not in names and [s["order_index"] for s in pkg.json()["stops"]] == [1, 2]  # no gap left
    assert (await client.get(f"/tours/{tour['id']}")).json()["stop_count"] == 2

    async with client.session_factory() as db:  # the row, and so every session event pointing at it, still exists
        assert await db.get(Stop, uuid.UUID(str(stop_id))) is not None

    # a walker who has an older download can still report an arrival at the archived stop
    result = await arrive(client, user["access_token"], session["id"], [stop_id])  # 200 or the helper fails
    assert result["accepted"] == 1

    back = await client.post(f"/admin/tours/{tour['id']}/stops/{stop_id}/restore", headers=_h(admin))
    assert back.status_code == 200 and back.json()["archived_at"] is None and back.json()["order_index"] == 3


# ------------------------------------------------------------------ publishing rules


async def test_publish_needs_stops_with_real_audio(client):
    admin = await make_admin(client)
    tour = await _new_tour(client, admin)
    assert (await client.post(f"/admin/tours/{tour['id']}/publish", headers=_h(admin))).json()["error"]["code"] == "NO_STOPS"

    stop = await _new_stop(client, admin, tour["id"])
    resp = await client.post(f"/admin/tours/{tour['id']}/publish", headers=_h(admin))
    assert resp.status_code == 400 and "no audio" in resp.json()["error"]["message"]

    ghost = await client.put(f"/admin/tours/{tour['id']}/stops/{stop['id']}", json={}, headers=_h(admin))
    assert ghost.status_code == 200
    up = await client.post(f"/admin/tours/{tour['id']}/stops/{stop['id']}/audio", files=_mp3(), headers=_h(admin))
    assert up.status_code == 201
    done = await client.post(f"/admin/tours/{tour['id']}/publish", headers=_h(admin))
    assert done.status_code == 200 and done.json()["is_published"] is True
    assert (await client.get(f"/tours/{tour['id']}")).status_code == 200


async def test_a_missing_audio_file_blocks_publish(client):
    admin = await make_admin(client)
    tour = await _new_tour(client, admin)
    await _new_stop(client, admin, tour["id"], audio_filename="nowhere/ghost.mp3")
    resp = await client.post(f"/admin/tours/{tour['id']}/publish", headers=_h(admin))
    assert resp.status_code == 400 and "missing" in resp.json()["error"]["message"]


async def test_a_live_walk_cannot_be_edited_into_a_broken_state(client):
    admin = await make_admin(client)
    tour = await _new_tour(client, admin)
    stop = await _new_stop(client, admin, tour["id"])
    await client.post(f"/admin/tours/{tour['id']}/stops/{stop['id']}/audio", files=_mp3(), headers=_h(admin))
    assert (await client.post(f"/admin/tours/{tour['id']}/publish", headers=_h(admin))).status_code == 200
    version = (await client.get(f"/admin/tours/{tour['id']}", headers=_h(admin))).json()["content_version"]

    blocked = await client.post(f"/admin/tours/{tour['id']}/stops/{stop['id']}/archive", headers=_h(admin))
    assert blocked.status_code == 409 and blocked.json()["error"]["code"] == "WOULD_BREAK_PUBLISHED_TOUR"

    full = (await client.get(f"/admin/tours/{tour['id']}", headers=_h(admin))).json()
    assert full["stops"][0]["archived_at"] is None  # rolled back
    assert full["content_version"] == version

    # a new stop with no audio would also leave the live walk incomplete
    bad = await client.post(f"/admin/tours/{tour['id']}/stops", json={"name": "Late", "lat": 12.9, "lng": 77.5}, headers=_h(admin))
    assert bad.status_code == 409


async def test_unpublish_hides_the_walk_but_keeps_purchases(client):
    admin = await make_admin(client)
    tour = await make_tour(client)
    user = await signup(client)
    await buy(client, user["access_token"], tour["id"])
    assert (await client.post(f"/admin/tours/{tour['id']}/unpublish", headers=_h(admin))).json()["is_published"] is False
    assert (await client.get(f"/tours/{tour['id']}")).status_code == 404
    purchases = (await client.get("/admin/purchases", headers=_h(admin))).json()
    assert len(purchases) == 1


# ------------------------------------------------------------------ uploads


async def test_upload_is_named_by_the_server_and_served_through_signed_urls(client, audio_dir):
    admin = await make_admin(client)
    tour = await _new_tour(client, admin, is_free=True)
    stop = await _new_stop(client, admin, tour["id"])
    resp = await client.post(
        f"/admin/tours/{tour['id']}/stops/{stop['id']}/audio", files=_mp3("../../evil name.mp3"), headers=_h(admin)
    )
    assert resp.status_code == 201, resp.text
    stored = resp.json()["audio_filename"]
    assert stored.startswith(f"tours/{tour['id']}/{stop['id']}-") and stored.endswith(".mp3")
    assert "evil" not in stored
    assert os.path.isfile(os.path.join(audio_dir, stored))
    assert [p for p in audio_dir.rglob("*.part")] == []  # no temp file left behind
    assert "path" not in resp.json()


async def test_upload_rejects_non_mp3_empty_and_oversized_files(client, audio_dir, monkeypatch):
    from app.config import settings

    admin = await make_admin(client)
    tour = await _new_tour(client, admin)
    stop = await _new_stop(client, admin, tour["id"])
    url = f"/admin/tours/{tour['id']}/stops/{stop['id']}/audio"

    html = await client.post(url, files=_mp3("a.mp3", b"<html><script>alert(1)</script></html>"), headers=_h(admin))
    assert html.status_code == 415 and html.json()["error"]["code"] == "NOT_MP3"
    assert (await client.post(url, files=_mp3("a.mp3", b""), headers=_h(admin))).status_code == 400

    monkeypatch.setattr(settings, "MAX_AUDIO_UPLOAD_BYTES", 1000)
    big = await client.post(url, files=_mp3("a.mp3", FAKE_MP3 + b"\0" * 5000), headers=_h(admin))
    assert big.status_code == 413 and big.json()["error"]["code"] == "FILE_TOO_LARGE"

    assert list(audio_dir.rglob("*")) == [] or all(p.is_dir() for p in audio_dir.rglob("*"))  # nothing was kept
    stop_now = [s for s in (await client.get(f"/admin/tours/{tour['id']}", headers=_h(admin))).json()["stops"]][0]
    assert stop_now["audio_filename"] is None


async def test_upload_to_someone_elses_stop_id_is_a_404_and_normal_users_cannot_upload(client):
    admin = await make_admin(client)
    a, b = await _new_tour(client, admin), await _new_tour(client, admin)
    stop = await _new_stop(client, admin, a["id"])
    assert (await client.post(f"/admin/tours/{b['id']}/stops/{stop['id']}/audio", files=_mp3(), headers=_h(admin))).status_code == 404
    user = await signup(client)
    assert (await client.post(f"/admin/tours/{a['id']}/stops/{stop['id']}/audio", files=_mp3(), headers=auth(user["access_token"]))).status_code == 403


async def test_legacy_upload_is_hardened(client, audio_dir):
    admin = await make_admin(client)
    ok = await client.post("/admin/audio/upload?subfolder=malleshwaram", files=_mp3("one_1.mp3"), headers=_h(admin))
    assert ok.status_code == 201 and ok.json() == {"filename": "malleshwaram/one_1.mp3", "size_bytes": len(FAKE_MP3)}
    assert (audio_dir / "malleshwaram" / "one_1.mp3").is_file()

    for sub in ["../x", "a/b", "UP", "a.b", ""]:
        r = await client.post(f"/admin/audio/upload?subfolder={sub}", files=_mp3("x.mp3"), headers=_h(admin))
        assert r.status_code in (404, 405, 422), (sub, r.status_code)  # empty/odd values never reach disk
    bad_name = await client.post("/admin/audio/upload", files=_mp3("x.php.mp3"), headers=_h(admin))
    assert bad_name.status_code == 400
    wrong_type = await client.post("/admin/audio/upload", files=_mp3("x.mp3", b"MZ\x90\x00"), headers=_h(admin))
    assert wrong_type.status_code == 415


# ------------------------------------------------------------------ audit trail


async def test_every_change_is_audited_with_the_actor(client):
    admin = await make_admin(client)
    tour = await _new_tour(client, admin)
    stop = await _new_stop(client, admin, tour["id"])
    await client.put(f"/admin/tours/{tour['id']}", json={"description": "d"}, headers=_h(admin))
    await client.put(f"/admin/tours/{tour['id']}/route", json=GOOD_ROUTE, headers=_h(admin))
    await client.post(f"/admin/tours/{tour['id']}/stops/{stop['id']}/archive", headers=_h(admin))

    async with client.session_factory() as db:
        rows = (await db.execute(select(AdminAuditLog).order_by(AdminAuditLog.created_at))).scalars().all()
    assert [r.action for r in rows] == ["tour.create", "stop.create", "tour.update", "tour.route.set", "stop.archive"]
    assert all(str(r.actor_id) == admin["user"]["id"] for r in rows) if "user" in admin else True
    assert rows[2].details == {"fields": ["description"]}
    assert "password" not in str(rows[0].details).lower()

    listed = await client.get("/admin/audit?limit=2", headers=_h(admin))
    assert listed.status_code == 200 and len(listed.json()) == 2


async def test_a_failed_change_leaves_no_audit_row(client):
    admin = await make_admin(client)
    tour = await _new_tour(client, admin)
    await client.put(f"/admin/tours/{tour['id']}/route", json={"type": "LineString", "coordinates": [[1, 1]]}, headers=_h(admin))
    async with client.session_factory() as db:
        actions = [r.action for r in (await db.execute(select(AdminAuditLog))).scalars().all()]
    assert actions == ["tour.create"]


async def test_audit_log_is_append_only_in_the_database(client):
    admin = await make_admin(client)
    await _new_tour(client, admin)
    async with client.session_factory() as db:
        for statement in ("UPDATE admin_audit_log SET action = 'x'", "DELETE FROM admin_audit_log"):
            with pytest.raises(Exception, match="append-only"):
                await db.execute(text(statement))
            await db.rollback()


async def test_normal_users_cannot_read_the_audit_log(client):
    user = await signup(client)
    assert (await client.get("/admin/audit", headers=auth(user["access_token"]))).status_code == 403


# ------------------------------------------------------------------ limits and headers


async def test_list_endpoints_cap_page_size(client):
    admin = await make_admin(client)
    for path in ("/admin/purchases", "/admin/tours", "/admin/audit"):
        assert (await client.get(f"{path}?limit=100000", headers=_h(admin))).status_code == 422


async def test_admin_writes_are_rate_limited(client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "ADMIN_WRITE_LIMIT_PER_MINUTE", 3)
    admin = await make_admin(client)
    codes = [
        (await client.post("/admin/tours", json={"name": f"T{i}"}, headers=_h(admin))).status_code for i in range(5)
    ]
    assert codes[:3] == [201, 201, 201] and 429 in codes[3:]


async def test_security_headers_and_no_store_on_admin(client):
    admin = await make_admin(client)
    resp = await client.get("/admin/tours", headers=_h(admin))
    assert resp.headers["x-content-type-options"] == "nosniff"
    assert resp.headers["x-frame-options"] == "DENY"
    assert "default-src 'none'" in resp.headers["content-security-policy"]
    assert resp.headers["cache-control"] == "no-store"
    assert (await client.get("/health")).headers["x-content-type-options"] == "nosniff"


def test_docs_are_off_outside_development():
    """In staging/production /docs, /redoc and /openapi.json do not exist (they would list every admin route)."""
    import subprocess
    import sys

    env = dict(
        os.environ, ENVIRONMENT="staging", MOCK_PAYMENTS="false", RAZORPAY_KEY_ID="k", RAZORPAY_KEY_SECRET="s",
        RAZORPAY_WEBHOOK_SECRET="w", EMAIL_BACKEND="smtp", EXPOSE_DEV_OTP="false", DEBUG="false",
        SECRET_KEY="q9Zr7LmT2vXb8NwKd4HsPj6YcEa1UfGt3RoVi0Bn",
    )
    out = subprocess.run(
        [sys.executable, "-c", "from app.main import app;print(app.docs_url, app.redoc_url, app.openapi_url)"],
        cwd=os.path.dirname(os.path.dirname(__file__)), env=env, capture_output=True, text=True,
    )
    assert out.stdout.strip() == "None None None", out.stderr[-500:]
