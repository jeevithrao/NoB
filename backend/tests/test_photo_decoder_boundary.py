"""CVE-2026-137940 exposure regression: no signed-integer images or ImageMath."""
import ast
import io
from pathlib import Path

import pytest
from PIL import Image

from app.services.images import normalize_photo
from app.services.quest_photos import normalize_quest_photo
from app.services.uploads import UploadRejected


def image_bytes(mode, format):
    out = io.BytesIO()
    Image.new(mode, (24, 16)).save(out, format)
    return out.getvalue()


@pytest.mark.parametrize("normalize", [normalize_photo, normalize_quest_photo])
def test_restrict_photo_formats_and_integer_modes(normalize):
    # Signed/integer TIFF and high-bit-depth PNG must be rejected before decode.
    for data in (image_bytes("I", "TIFF"), image_bytes("I;16", "PNG")):
        with pytest.raises(UploadRejected):
            normalize(data)
    for mode, format in (("RGB", "JPEG"), ("RGBA", "PNG"), ("L", "PNG"), ("P", "PNG"), ("RGB", "WEBP")):
        with Image.open(io.BytesIO(normalize(image_bytes(mode, format)))) as result:
            assert result.format == "WEBP" and result.mode == "RGB"
            assert not result.getexif()


def test_app_does_not_import_pillow_image_math():
    app = Path(__file__).resolve().parents[1] / "app"
    for path in app.rglob("*.py"):
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Import):
                assert not any(alias.name.startswith(("PIL.ImageMath", "PIL._imagingmath")) for alias in node.names), path
            elif isinstance(node, ast.ImportFrom):
                assert node.module not in ("PIL.ImageMath", "PIL._imagingmath"), path
                if node.module == "PIL":
                    assert not any(alias.name in ("ImageMath", "_imagingmath", "*") for alias in node.names), path


def test_signed_image_mime_does_not_require_system_database(monkeypatch):
    from app.routers import media
    monkeypatch.setattr(media.mimetypes, "guess_type", lambda path: (None, None))
    assert media.media_content_type("/media/tours/sample.webp") == "image/webp"
    assert media.media_content_type("/media/tours/sample.jpg") == "image/jpeg"
    assert media.media_content_type("/media/tours/sample.PNG") == "image/png"
    assert media.media_content_type("/media/audio/sample.mp3") == "audio/mpeg"
