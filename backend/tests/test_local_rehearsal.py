"""Local rehearsal reads the saved draft without altering public purchase rules."""
from app.config import settings
from tests.test_admin_draft_editor import admin_headers, detail, make_draft


async def test_rehearsal_only_when_explicitly_enabled(client, monkeypatch):
    h = await admin_headers(client)
    tid = await make_draft(client, h)
    # create two ordered stops, intentionally without audio
    for version, name in [(1, "First stop"), (2, "Second stop")]:
        r = await client.post(f"/admin/tours/{tid}/stops?draft_version={version}", headers=h,
                              json={"name":name,"lat":12.943,"lng":77.57})
        assert r.status_code == 201, r.text
    before = await detail(client, h, tid)
    monkeypatch.setattr(settings, "DEV_WALK_PREVIEW", "")
    assert (await client.get("/tours/local-rehearsal")).status_code == 404
    monkeypatch.setattr(settings, "DEV_WALK_PREVIEW", "Draft walk")
    r = await client.get("/tours/local-rehearsal")
    assert r.status_code == 200, r.text
    assert r.headers["cache-control"] == "no-store"
    item = next(x for x in r.json() if x["detail"]["id"] == tid)
    assert [x["name"] for x in item["stops"]] == ["First stop", "Second stop"]
    assert all(x["audio_url"] is None and "narrative_text" not in x for x in item["stops"])
    after = await detail(client, h, tid)
    assert before["content_version"] == after["content_version"]
    assert after["draft_editable"] and not after["is_published"]
    assert (await client.get(f"/tours/{tid}")).status_code == 404
    monkeypatch.setattr(settings, "MOCK_PAYMENTS", False)
    assert (await client.get("/tours/local-rehearsal")).status_code == 404
    monkeypatch.setattr(settings, "MOCK_PAYMENTS", True)
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    assert (await client.get("/tours/local-rehearsal")).status_code == 404
