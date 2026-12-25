"""Normalize private walker photos. Never retain original bytes, names, or EXIF."""
import io

from fastapi import UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError
from starlette.concurrency import run_in_threadpool

from app.services.uploads import CHUNK, UploadRejected

MAX_INPUT = 8 * 1024 * 1024
MAX_PIXELS = 16_000_000
MAX_OUTPUT = 512 * 1024
MAX_ACCOUNT_PHOTOS = 50


def normalize_quest_photo(data: bytes) -> bytes:
    if not data or len(data) > MAX_INPUT:
        raise UploadRejected("INVALID_PHOTO_SIZE", "Choose a nonempty photo up to 8 MB.", 413)
    try:
        with Image.open(io.BytesIO(data), formats=("JPEG", "PNG", "WEBP")) as source:
            if source.width * source.height > MAX_PIXELS or getattr(source, "is_animated", False):
                raise UploadRejected("INVALID_PHOTO", "Choose a still photo of at most 16 megapixels.", 415)
            source.load()
            frame = ImageOps.exif_transpose(source).convert("RGBA")
            frame.thumbnail((1280, 1280), Image.Resampling.LANCZOS)
            clean = Image.new("RGB", frame.size, "white")
            clean.paste(frame, mask=frame.getchannel("A"))
            # A fresh RGB canvas deliberately strips EXIF/GPS, ICC and comments.
            for edge, quality in ((1280, 82), (1280, 70), (960, 65), (640, 60)):
                clean.thumbnail((edge, edge), Image.Resampling.LANCZOS)
                output = io.BytesIO()
                clean.save(output, format="WEBP", quality=quality, method=4)
                encoded = output.getvalue()
                if 0 < len(encoded) <= MAX_OUTPUT:
                    return encoded
            raise UploadRejected("INVALID_PHOTO_SIZE", "Photo could not be reduced to the storage limit.", 413)
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError, SyntaxError) as exc:
        raise UploadRejected("INVALID_PHOTO", "Choose a valid still JPEG, PNG or WebP image.", 415) from exc


async def read_quest_photo(file: UploadFile) -> bytes:
    data = bytearray()
    while chunk := await file.read(CHUNK):
        data.extend(chunk)
        if len(data) > MAX_INPUT:
            raise UploadRejected("FILE_TOO_LARGE", "Photo exceeds 8 MB.", 413)
    return await run_in_threadpool(normalize_quest_photo, bytes(data))
