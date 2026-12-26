"""Signed media file serving.

Replaces the static StaticFiles mount from main.py with a route that
validates the HMAC-SHA256 signature and expiry before serving any file.
This prevents permanent shareable links to audio content: each URL
becomes invalid after SIGNED_URL_EXPIRE_SECONDS seconds.

Every media request must pass through this route. Do not serve /media/ straight
from nginx or a bucket without an equivalent signature check.
"""
import mimetypes
import os

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse

from app.config import settings
from app.core.security import verify_media_signature

router = APIRouter(tags=["media"])

# Python 3.12's built-in MIME table lacks WebP; slim containers may not
# have /etc/mime.types. Known image formats must not fall back to audio.
_IMAGE_TYPES = {".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png"}


def media_content_type(disk_path: str) -> str:
    extension = os.path.splitext(disk_path)[1].lower()
    return _IMAGE_TYPES.get(extension) or mimetypes.guess_type(disk_path)[0] or "audio/mpeg"


def _not_found() -> HTTPException:
    return HTTPException(status_code=404, detail={"error": {"code": "NOT_FOUND", "message": "File not found."}})


def resolve_media_file(file_path: str) -> str | None:
    """Map /media/<kind>/<name> to a file under AUDIO_DIR or IMAGE_DIR; None if unknown or outside them."""
    kind, _, rest = file_path.partition("/")
    roots = {"audio": settings.AUDIO_DIR, "images": settings.IMAGE_DIR}
    root = roots.get(kind)
    if root is None or not rest:
        return None
    root_abs = os.path.realpath(root)
    candidate = os.path.realpath(os.path.join(root_abs, rest))
    if os.path.commonpath([root_abs, candidate]) != root_abs:  # blocks ../ and symlink escapes
        return None
    return candidate if os.path.isfile(candidate) else None


@router.get("/media/{file_path:path}")
async def serve_media(
    file_path: str,
    exp: str = Query(...),
    sig: str = Query(...),
):
    """Serve a media file after verifying its HMAC signature and expiry.

    Returns 403 for an expired or tampered URL, 404 if the file doesn't exist.
    The Accept-Ranges header enables HTTP byte-range requests so mobile audio
    players can seek without re-downloading the whole file.
    """
    path = f"/media/{file_path}"
    if not verify_media_signature(path, exp, sig):
        raise HTTPException(
            status_code=403,
            detail={"error": {"code": "INVALID_SIGNATURE", "message": "URL expired or invalid."}},
        )

    disk_path = resolve_media_file(file_path)
    if disk_path is None:
        raise _not_found()

    return FileResponse(
        disk_path,
        media_type=media_content_type(disk_path),
        headers={"Accept-Ranges": "bytes"},
    )
