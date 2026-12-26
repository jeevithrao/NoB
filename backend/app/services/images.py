"""Bounded, normalized walk photos; files are immutable and server-named."""
import io
import os
import re
import secrets
import tempfile
import uuid

from fastapi import UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError
from starlette.concurrency import run_in_threadpool

from app.config import settings
from app.core.security import sign_media_path
from app.services.uploads import CHUNK, UploadRejected

MAX_PHOTO_BYTES = 8 * 1024 * 1024
MAX_PIXELS = 16_000_000
MAX_EDGE = 1600
MAX_WEBP_BYTES = 1024 * 1024
PHOTO_KEY = re.compile(r"tours/[0-9a-f-]{36}/[0-9a-f]{32}\.(?:jpg|webp)\Z")


def managed_photo(value: str | None) -> bool:
    return isinstance(value, str) and PHOTO_KEY.fullmatch(value) is not None


def managed_photo_type(value: str | None) -> str | None:
    if not managed_photo(value):
        return None
    return "image/webp" if value.endswith(".webp") else "image/jpeg"


def catalog_photo_url(value: str | None) -> str | None:
    if not managed_photo(value):
        return value  # preserve legacy API metadata
    path = f"/media/images/{value}"
    return f"{settings.BASE_URL.rstrip('/')}{path}{sign_media_path(path, settings.SIGNED_URL_EXPIRE_SECONDS)}"


def normalize_photo(data: bytes) -> bytes:
    if not data or len(data) > MAX_PHOTO_BYTES:
        raise UploadRejected("INVALID_PHOTO_SIZE", "Choose a nonempty photo up to 8 MB.", 413)
    try:
        with Image.open(io.BytesIO(data), formats=("JPEG", "PNG", "WEBP")) as source:
            if source.width * source.height > MAX_PIXELS or getattr(source, "is_animated", False):
                raise UploadRejected("INVALID_PHOTO", "Use a still image of at most 16 megapixels.", 415)
            source.load()
            frame = ImageOps.exif_transpose(source).convert("RGBA")
            frame.thumbnail((MAX_EDGE, MAX_EDGE), Image.Resampling.LANCZOS)
            output = Image.new("RGB", frame.size, "white")
            output.paste(frame, mask=frame.getchannel("A"))
            # Preserve cover-photo resolution when possible, but bound the
            # transferred/stored bytes even for very detailed photographs.
            for edge, quality in ((1600, 82), (1600, 70), (1280, 70), (960, 60)):
                output.thumbnail((edge, edge), Image.Resampling.LANCZOS)
                encoded = io.BytesIO()
                output.save(encoded, format="WEBP", quality=quality, method=4)
                data = encoded.getvalue()
                if 0 < len(data) <= MAX_WEBP_BYTES:
                    return data
            raise UploadRejected("INVALID_PHOTO_SIZE", "Photo could not be reduced to the 1 MB storage limit.", 413)
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError, SyntaxError) as exc:
        raise UploadRejected("INVALID_PHOTO", "Choose a valid JPEG, PNG or WebP image.", 415) from exc


def _write_photo(data: bytes, tour_id: uuid.UUID) -> tuple[str, int]:
    encoded = normalize_photo(data)
    root = os.path.realpath(settings.IMAGE_DIR)
    relative = f"tours/{tour_id}"
    folder = os.path.realpath(os.path.join(root, relative))
    if os.path.commonpath([root, folder]) != root:
        raise UploadRejected("INVALID_PATH", "Invalid upload location.")
    os.makedirs(folder, exist_ok=True)
    name = secrets.token_hex(16) + ".webp"
    fd, tmp = tempfile.mkstemp(dir=folder, suffix=".part")
    try:
        with os.fdopen(fd, "wb") as out:
            out.write(encoded)
        os.replace(tmp, os.path.join(folder, name))
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    return f"{relative}/{name}", len(encoded)


async def save_photo(file: UploadFile, tour_id: uuid.UUID) -> tuple[str, int]:
    data = bytearray()
    while chunk := await file.read(CHUNK):
        data.extend(chunk)
        if len(data) > MAX_PHOTO_BYTES:
            raise UploadRejected("FILE_TOO_LARGE", "Photo exceeds 8 MB.", 413)
    return await run_in_threadpool(_write_photo, bytes(data), tour_id)
