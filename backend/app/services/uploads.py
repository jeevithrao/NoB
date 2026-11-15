"""Safe audio upload: the server picks the name, the size is capped while streaming, and the content is checked."""
import os
import secrets
import tempfile

from fastapi import UploadFile

from app.config import settings

CHUNK = 64 * 1024


class UploadRejected(Exception):
    def __init__(self, code: str, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.code, self.message, self.status_code = code, message, status_code


def looks_like_mp3(head: bytes) -> bool:
    """ID3v2 tag, or an MPEG audio frame sync (11 set bits). The browser's Content-Type is not trusted."""
    if head[:3] == b"ID3":
        return True
    return len(head) >= 2 and head[0] == 0xFF and (head[1] & 0xE0) == 0xE0


async def save_mp3(file: UploadFile, relative_dir: str, stem: str | None = None) -> tuple[str, int]:
    """Stream to a temp file in the target folder, reject if too big or not MP3, then rename into place.

    relative_dir and stem are chosen by the server (ids and random hex), never taken from the client.
    Returns (path relative to AUDIO_DIR, size in bytes)."""
    root = os.path.realpath(settings.AUDIO_DIR)
    folder = os.path.realpath(os.path.join(root, relative_dir))
    if os.path.commonpath([root, folder]) != root:
        raise UploadRejected("INVALID_PATH", "Invalid upload location.")
    os.makedirs(folder, exist_ok=True)

    name = f"{stem or secrets.token_hex(12)}.mp3"
    final_path = os.path.join(folder, name)
    fd, tmp_path = tempfile.mkstemp(dir=folder, suffix=".part")
    size = 0
    try:
        with os.fdopen(fd, "wb") as out:
            head = b""
            while chunk := await file.read(CHUNK):
                if not head:
                    head = chunk[:4]
                    if not looks_like_mp3(head):
                        raise UploadRejected("NOT_MP3", "That file is not an MP3.", 415)
                size += len(chunk)
                if size > settings.MAX_AUDIO_UPLOAD_BYTES:
                    raise UploadRejected("FILE_TOO_LARGE", "Audio file is too large.", 413)
                out.write(chunk)
        if size == 0:
            raise UploadRejected("EMPTY_FILE", "The file is empty.")
        os.replace(tmp_path, final_path)
    except BaseException:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)
        raise
    return f"{relative_dir}/{name}".lstrip("/"), size
