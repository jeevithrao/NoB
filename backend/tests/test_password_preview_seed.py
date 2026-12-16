import wave
from pathlib import Path

import pytest
from sqlalchemy import select, func

from app.config import settings
from app.models import Neighbourhood, Stop, Tour
from app.routers.admin import publish_problems
from app.seed_beta import APPROVED
from app.seed_password_preview import populate_demo, require_disposable_preview, write_tone


def enable_preview(monkeypatch):
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    monkeypatch.setattr(settings, "PASSWORD_ONLY_AUTH", True)
    monkeypatch.setattr(settings, "MOCK_PAYMENTS", True)
    monkeypatch.setattr(settings, "EXPOSE_DEV_OTP", False)
    monkeypatch.setattr(settings, "DATABASE_URL", "postgresql+asyncpg://nob_ci:nob_ci_only@db:5432/nob_ci")
    monkeypatch.setattr(settings, "DATABASE_URL_SYNC", "postgresql://nob_ci:nob_ci_only@db:5432/nob_ci")


def test_preview_guard(monkeypatch):
    enable_preview(monkeypatch)
    require_disposable_preview()
    monkeypatch.setattr(settings, "PASSWORD_ONLY_AUTH", False)
    with pytest.raises(RuntimeError):
        require_disposable_preview()


def test_tone_is_playable_pcm_and_not_overwritten(audio_dir):
    write_tone("password-preview/test.wav", 1)
    p = audio_dir / "password-preview/test.wav"
    before = p.read_bytes()
    with wave.open(str(p), "rb") as audio:
        assert audio.getnchannels() == 1 and audio.getsampwidth() == 2
        assert audio.getnframes() == audio.getframerate() * 3
        assert any(audio.readframes(audio.getnframes()))
    write_tone("password-preview/test.wav", 2)
    assert p.read_bytes() == before


async def test_preview_populates_only_two_placeholders_and_is_repeatable(client, monkeypatch):
    enable_preview(monkeypatch)
    async with client.session_factory() as db:
        for slug, name, description, windows, note in APPROVED:
            hood = Neighbourhood(name=name, slug=slug, city="Bangalore")
            db.add(hood)
            await db.flush()
            db.add(Tour(name=name, city="Bangalore", neighbourhood_id=hood.id,
                        description=description, recommended_windows=windows,
                        timing_note=note, coming_soon=True, is_free=True, price_paise=0))
        await db.commit()
        await populate_demo(db)
        first = (await db.scalars(select(Tour))).all()
        tours = {t.name: t for t in first}
        assert len(tours) == 3
        assert tours["Malleshwaram"].is_published and tours["Malleshwaram"].is_free
        assert tours["Basavanagudi"].is_published and not tours["Basavanagudi"].is_free
        assert not tours["RT Nagar"].is_published and tours["RT Nagar"].coming_soon
        for name in ("Malleshwaram", "Basavanagudi"):
            t = tours[name]
            stops = (await db.scalars(select(Stop).where(Stop.tour_id == t.id))).all()
            assert len(stops) >= 2 and t.route_geojson is None
            assert not publish_problems(t, stops)
        count = await db.scalar(select(func.count(Stop.id)))
        await populate_demo(db)
        assert await db.scalar(select(func.count(Stop.id))) == count
