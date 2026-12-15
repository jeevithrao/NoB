"""Managed photo uploads are normalized, private until advertised, and version-guarded."""
import io
from urllib.parse import urlsplit

import pytest
from PIL import Image

from app.config import settings
from app.services.images import MAX_PHOTO_BYTES, normalize_photo
from app.services.uploads import UploadRejected
from tests.helpers import auth, signup
from tests.test_admin_draft_editor import admin_headers, detail, make_draft


def png(size=(32, 24)):
    file = io.BytesIO()
    Image.new("RGBA", size, (30, 120, 80, 120)).save(file, format="PNG")
    return file.getvalue()


def test_photo_normalization():
    photo = normalize_photo(png((2000, 1000)))
    with Image.open(io.BytesIO(photo)) as image:
        assert image.format == "JPEG" and image.mode == "RGB"
        assert image.size == (1600, 800)
        assert not image.getexif()
    for bad in (b"<svg/>", b"", b"x" * (MAX_PHOTO_BYTES + 1), png((4001, 4000))):
        with pytest.raises(UploadRejected):
            normalize_photo(bad)


async def test_photo_management(client, monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "IMAGE_DIR", str(tmp_path))
    headers = await admin_headers(client)
    tid = await make_draft(client, headers)
    base = f"/admin/tours/{tid}/photos"
    v = (await detail(client, headers, tid))["content_version"]
    image = {"file": ("../../ignored.png", png(), "image/png")}
    user = await signup(client)
    denied = await client.put(f"{base}/cover?draft_version={v}", headers=auth(user["access_token"]), files=image)
    assert denied.status_code == 403
    assert (await client.put(f"{base}/cover?draft_version={v}", headers=headers, files={"file":("bad.jpg", b"<svg/>","image/jpeg")})).status_code == 415
    assert (await client.put(f"{base}/gallery-2?draft_version={v}", headers=headers, files=image)).status_code == 422
    result = await client.put(f"{base}/cover?draft_version={v}", headers=headers, files=image)
    assert result.status_code == 200, result.text
    saved = result.json()
    assert saved["content_version"] == v + 1
    key = saved["cover_image"]
    assert key.startswith(f"tours/{tid}/") and key.endswith(".jpg")
    assert (tmp_path / key).is_file()
    assert (await client.get(f"/tours/{tid}")).status_code == 404
    assert (await client.get(f"{base}/cover")).status_code == 401
    preview = await client.get(f"{base}/cover", headers=headers)
    assert preview.status_code == 200 and preview.headers["content-type"] == "image/jpeg"
    assert preview.headers["cache-control"] == "private, no-store"
    assert (await client.put(f"{base}/cover?draft_version={v}", headers=headers, files=image)).status_code == 409
    v += 1
    result = await client.put(f"{base}/gallery-1?draft_version={v}", headers=headers, files=image)
    assert result.status_code == 200, result.text
    assert len(result.json()["gallery_images"]) == 1
    v += 1
    # Explicitly advertise the editable draft; the signed photos are now public, not its route/audio.
    r = await client.put(f"/admin/tours/{tid}?draft_version={v}", headers=headers, json={"coming_soon": True})
    assert r.status_code == 200, r.text
    v += 1
    public = (await client.get(f"/tours/{tid}")).json()
    listing = (await client.get("/tours")).json()
    assert next(t for t in listing if t["id"] == tid)["cover_image"].startswith(settings.BASE_URL.rstrip("/") + "/media/images/")
    for url in [public["cover_image"], *public["gallery_images"]]:
        signed = urlsplit(url)
        assert (await client.get(f"{signed.path}?{signed.query}")).status_code == 200
        assert (await client.get(signed.path)).status_code == 422
    removed = await client.delete(f"{base}/cover?draft_version={v}", headers=headers)
    assert removed.status_code == 200, removed.text
    assert removed.json()["cover_image"] is None and removed.json()["content_version"] == v+1
    assert (tmp_path/key).exists()  # copies/old signed links may reference immutable files
    assert (await client.get(f"/tours/{tid}")).json()["cover_image"] is None
    archived = await client.post(f"/admin/tours/{tid}/archive?draft_version={v+1}", headers=headers)
    assert archived.status_code == 200, archived.text
    assert (await client.put(f"{base}/cover?draft_version={archived.json()['content_version']}", headers=headers, files=image)).status_code == 409
