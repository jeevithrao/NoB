"""Signed media is served from AUDIO_DIR / IMAGE_DIR, never outside them."""
import os

from app.config import settings
from app.core.security import sign_media_path
from app.routers.media import resolve_media_file


def _dirs(monkeypatch, tmp_path):
    audio, images = tmp_path / "somewhere" / "audio", tmp_path / "elsewhere" / "pics"
    audio.mkdir(parents=True), images.mkdir(parents=True)
    monkeypatch.setattr(settings, "AUDIO_DIR", str(audio))
    monkeypatch.setattr(settings, "IMAGE_DIR", str(images))
    return audio, images


async def test_audio_and_images_come_from_the_configured_folders(client, monkeypatch, tmp_path):
    audio, images = _dirs(monkeypatch, tmp_path)
    (audio / "walk").mkdir()
    (audio / "walk" / "01.mp3").write_bytes(b"ID3audio")
    (images / "cover.png").write_bytes(b"\x89PNGimage")

    resp = await client.get("/media/audio/walk/01.mp3" + sign_media_path("/media/audio/walk/01.mp3", 600))
    assert resp.status_code == 200 and resp.content == b"ID3audio" and resp.headers["content-type"] == "audio/mpeg"
    resp = await client.get("/media/images/cover.png" + sign_media_path("/media/images/cover.png", 600))
    assert resp.status_code == 200 and resp.headers["content-type"] == "image/png"


async def test_unsigned_or_missing_files_are_refused(client, monkeypatch, tmp_path):
    audio, _ = _dirs(monkeypatch, tmp_path)
    (audio / "a.mp3").write_bytes(b"x")
    assert (await client.get("/media/audio/a.mp3?exp=1&sig=bad")).status_code == 403
    assert (await client.get("/media/audio/nope.mp3" + sign_media_path("/media/audio/nope.mp3", 600))).status_code == 404
    assert (await client.get("/media/other/a.mp3" + sign_media_path("/media/other/a.mp3", 600))).status_code == 404


def test_paths_cannot_escape_the_media_folders(monkeypatch, tmp_path):
    audio, _ = _dirs(monkeypatch, tmp_path)
    secret = tmp_path / "secret.txt"
    secret.write_text("no")
    (audio / "ok.mp3").write_bytes(b"x")
    os.symlink(secret, audio / "link.mp3")

    assert resolve_media_file("audio/ok.mp3") == os.path.realpath(audio / "ok.mp3")
    assert resolve_media_file("audio/../../secret.txt") is None
    assert resolve_media_file("audio/link.mp3") is None  # symlink pointing outside
    assert resolve_media_file("audio/") is None and resolve_media_file("audio") is None
