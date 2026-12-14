"""Catalogue visibility is separate from purchase and content version history."""
from tests.test_admin_draft_editor import admin_headers, detail, make_draft
from tests.helpers import signup, auth


async def test_coming_soon_metadata_archive_restore_and_copy(client):
    h = await admin_headers(client)
    tid = await make_draft(client, h)
    d = await detail(client, h, tid)
    response = await client.put(f"/admin/tours/{tid}?draft_version={d['content_version']}", headers=h, json={
        "coming_soon": True, "recommended_windows": ["7 AM–12 PM", "6–8 PM"],
        "timing_note": "Provisional", "languages": ["English", "Kannada"],
    })
    assert response.status_code == 200, response.text
    assert response.json()["coming_soon"] is True
    d = await detail(client, h, tid)
    assert d["recommended_windows"] == ["7 AM–12 PM", "6–8 PM"]
    assert d["languages"] == ["English", "Kannada"]
    public = await client.get(f"/tours/{tid}")
    assert public.status_code == 200, public.text
    assert public.json()["is_published"] is False
    assert public.json()["status"] == "not_purchased" and public.json()["stops_preview"] == []
    assert tid in [t["id"] for t in (await client.get("/tours")).json()]
    version = d["content_version"]
    base = f"/admin/tours/{tid}"
    # Unauthenticated admin mutation must never succeed.
    unauthorized = await client.post(f"{base}/archive?draft_version={version}")
    assert unauthorized.status_code in (401,403)
    copied = await client.post(f"{base}/copy-draft?draft_version={version}", headers=h)
    assert copied.status_code == 201, copied.text
    clone = copied.json()
    assert clone["id"] != tid and not clone["is_published"] and not clone["coming_soon"]
    assert clone["recommended_windows"] == d["recommended_windows"]
    archive = await client.post(f"{base}/archive?draft_version={version}", headers=h)
    assert archive.status_code == 200, archive.text
    assert archive.json()["archived_at"] and archive.json()["content_version"] == version
    assert (await client.get(f"/tours/{tid}")).status_code == 404
    assert tid not in [t["id"] for t in (await client.get("/admin/tours", headers=h)).json()]
    assert tid in [t["id"] for t in (await client.get("/admin/tours?include_archived=true", headers=h)).json()]
    assert (await client.put(f"{base}?draft_version={version}", headers=h, json={"name":"Cannot edit"})).status_code == 409
    restore = await client.post(f"{base}/restore?draft_version={version}", headers=h)
    assert restore.status_code == 200, restore.text
    assert restore.json()["archived_at"] is None
    assert (await client.get(f"/tours/{tid}")).status_code == 200


async def test_coming_soon_cannot_be_downloaded_or_purchased(client):
    h = await admin_headers(client)
    r = await client.post("/admin/tours", headers=h, json={"name":"RT Nagar", "coming_soon":True,"price_paise":0,"is_free":True})
    assert r.status_code == 201, r.text
    tid = r.json()["id"]
    user = await signup(client)
    headers = auth(user["access_token"])
    assert (await client.get(f"/tours/{tid}/package",headers={**headers,"X-Device-Id":user["device"]})).status_code == 404
    assert (await client.post("/sessions",headers=headers,json={"tour_id":tid})).status_code == 404
    assert (await client.post("/purchases",headers=headers,json={"tour_id":tid})).status_code == 404
