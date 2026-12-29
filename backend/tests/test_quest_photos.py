"""Private photo upload, normalization, authorization, retention and deletion."""
from tests.test_quest_api import listen
import asyncio
import io
from uuid import UUID

from PIL import Image
from sqlalchemy import select

from app.models import QuestPhoto
from app.services.quest_photos import MAX_OUTPUT, normalize_quest_photo
from app.services.uploads import UploadRejected
from tests.helpers import auth, complete_walk, signup
from tests.test_quest_api import setup_quests, endpoint, attempt


def fixture_photo():
    frame = Image.new("RGB", (1800, 1000), "#A28D6E")
    output = io.BytesIO()
    exif = frame.getexif()
    exif[270] = "private metadata"
    frame.save(output, "JPEG", exif=exif)
    return output.getvalue()


def test_normalize_removes_metadata_and_bounds_webp():
    data = normalize_quest_photo(fixture_photo())
    assert len(data) <= MAX_OUTPUT
    with Image.open(io.BytesIO(data)) as image:
        assert image.format == "WEBP"
        assert max(image.size) <= 1280
        assert not image.getexif()
    for bad in (b"", b"<svg>not a photo</svg>", b"x" * (8 * 1024 * 1024 + 1)):
        try:
            normalize_quest_photo(bad)
        except UploadRejected:
            pass
        else:
            raise AssertionError("Invalid image accepted")


async def upload(client, user, path, *, version=1, consent="true", data=None):
    return await client.post(path, headers=auth(user["access_token"]),
                             data={"content_version": str(version), "consent": consent},
                             files={"file": ("private-original.jpg", fixture_photo() if data is None else data, "image/jpeg")})


async def test_secure_photo_quest_and_user_deletion(client):
    _, owner, sid, (photo,), _ = await setup_quests(client, kinds=("photo",))
    path = f"/sessions/{sid}/quests/{photo.id}/photo"
    stranger = await signup(client)
    assert (await client.get(path)).status_code == 401
    assert (await upload(client, stranger, path)).status_code == 404
    assert (await upload(client, owner, path)).status_code == 409
    await listen(client, owner["access_token"], sid, [photo.stop_id])
    assert (await attempt(client, owner, sid, photo, action="complete", acknowledged=True)).json()["error"]["code"] == "PHOTO_UPLOAD_REQUIRED"
    assert (await upload(client, owner, path, consent="false")).status_code == 422
    assert (await upload(client, owner, path, version=2)).status_code == 409
    assert (await upload(client, owner, path, data=b"not an image")).status_code == 415
    assert (await client.get(endpoint(sid), headers=auth(owner["access_token"]))).json()["progress"]["completed"] == 0
    results = await asyncio.gather(upload(client, owner, path), upload(client, owner, path))
    assert all(r.status_code == 200 and r.json()["progress"]["stamp_unlocked"] for r in results), [r.text for r in results]
    async with client.session_factory() as db:
        photos = (await db.execute(select(QuestPhoto).where(QuestPhoto.session_id == UUID(sid)))).scalars().all()
        assert len(photos) == 1 and len(photos[0].image_data) <= MAX_OUTPUT
    saved = (await client.get(endpoint(sid), headers=auth(owner["access_token"]))).json()
    assert saved["quests"][0]["photo_saved"] and saved["quests"][0]["completion_supported"]
    h = auth(owner["access_token"])
    result = await client.get(path, headers=h)
    assert result.status_code == 200 and result.headers["content-type"] == "image/webp"
    assert result.headers["cache-control"] == "private, no-store"
    assert result.content[:4] == b"RIFF"
    assert (await client.get(path, headers=auth(stranger["access_token"]))).status_code == 404
    assert (await client.delete(path, headers=auth(stranger["access_token"]))).status_code == 404
    metadata = (await client.get("/me/quest-photos", headers=h)).json()
    assert len(metadata) == 1 and metadata[0]["quest_id"] == str(photo.id)
    assert (await client.get("/me/quest-photos", headers=auth(stranger["access_token"]))).json() == []
    exported = (await client.get("/me/export", headers=h)).json()
    assert exported["quest_photos"][0]["download_path"] == path
    assert "private-original.jpg" not in str(exported)
    await complete_walk(client, owner["access_token"], sid)
    assert (await client.get(path, headers=h)).status_code == 200
    assert (await client.delete(path, headers=h)).status_code == 204
    assert (await client.get(path, headers=h)).status_code == 404
    assert (await client.delete(path, headers=h)).status_code == 204
    assert (await upload(client, owner, path)).status_code == 200  # retry must not restore deletion
    view = (await client.get(endpoint(sid), headers=h)).json()
    assert view["progress"]["stamp_unlocked"] and not view["quests"][0]["photo_saved"]


async def test_account_erasure_removes_photo_bytes(client):
    _, owner, sid, (photo,), _ = await setup_quests(client, kinds=("photo",))
    await listen(client, owner["access_token"], sid, [photo.stop_id])
    path = f"/sessions/{sid}/quests/{photo.id}/photo"
    assert (await upload(client, owner, path)).status_code == 200
    response = await client.request("DELETE", "/me", headers=auth(owner["access_token"]), json={"confirm": "DELETE"})
    assert response.status_code == 204, response.text
    async with client.session_factory() as db:
        assert await db.get(QuestPhoto, (UUID(sid), photo.id)) is None
