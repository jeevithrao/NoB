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



# The delivery contract remains MP3. Other audio-only containers are decoded
# and normalized on the server, so playback, signed URLs and offline caches
# do not have to change. The legacy MP3 upload endpoint remains intact.
NARRATION_FORMATS = {".m4a": "mov", ".mp4": "mov", ".aac": "aac", ".wav": "wav", ".ogg": "ogg"}


async def _run_audio_tool(*args: str, capture: bool = False, timeout: int = 90) -> bytes:
    import asyncio

    try:
        process = await asyncio.create_subprocess_exec(
            *args,
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE if capture else asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
        )
    except OSError as exc:
        raise UploadRejected("AUDIO_CONVERTER_UNAVAILABLE", "Audio conversion is unavailable on the server.", 503) from exc
    try:
        stdout, _ = await asyncio.wait_for(process.communicate(), timeout)
    except BaseException as exc:
        if process.returncode is None:
            process.kill()
        await process.wait()
        if isinstance(exc, TimeoutError):
            raise UploadRejected("AUDIO_CONVERSION_TIMEOUT", "Audio conversion took too long.", 422) from exc
        raise
    if process.returncode:
        raise UploadRejected("INVALID_AUDIO", "The file is not a valid supported audio recording.", 415)
    return stdout or b""


async def save_narration(file: UploadFile, relative_dir: str, stem: str | None = None) -> tuple[str, int]:
    """Accept supported audio-only containers while retaining a normalized MP3.

    Input and output are bounded. File paths are server-selected. No external
    URLs, playlists or video tracks are accepted. Old media is never modified.
    """
    import json

    suffix = os.path.splitext(file.filename or "")[1].lower()
    if suffix == ".mp3":
        return await save_mp3(file, relative_dir, stem)
    demuxer = NARRATION_FORMATS.get(suffix)
    if demuxer is None:
        raise UploadRejected("UNSUPPORTED_AUDIO", "Choose MP3, M4A, MP4, AAC, WAV or Ogg audio.", 415)

    root = os.path.realpath(settings.AUDIO_DIR)
    folder = os.path.realpath(os.path.join(root, relative_dir))
    if os.path.commonpath([root, folder]) != root:
        raise UploadRejected("INVALID_PATH", "Invalid upload location.")
    os.makedirs(folder, exist_ok=True)
    name = f"{stem or secrets.token_hex(12)}.mp3"
    # Use a private directory for both input and output; always remove partial
    # files after rejection, timeout, successful conversion or cancellation.
    with tempfile.TemporaryDirectory(dir=folder, prefix=".narration-") as temporary:
        source = os.path.join(temporary, "source")
        output = os.path.join(temporary, "normalized.mp3")
        size = 0
        with open(source, "wb") as out:
            while chunk := await file.read(CHUNK):
                size += len(chunk)
                if size > settings.MAX_AUDIO_UPLOAD_BYTES:
                    raise UploadRejected("FILE_TOO_LARGE", "Audio file is too large.", 413)
                out.write(chunk)
        if not size:
            raise UploadRejected("EMPTY_FILE", "The file is empty.")

        # Force only the permitted demuxer. The MOV default disables external
        # data references; make it explicit. Never enable network protocols.
        input_options = ["-protocol_whitelist", "file", "-f", demuxer]
        if demuxer == "mov":
            input_options += ["-enable_drefs", "0", "-use_absolute_path", "0"]
        probe = await _run_audio_tool(
            "ffprobe", "-v", "error", *input_options,
            "-show_entries", "stream=codec_type:stream_disposition=attached_pic",
            "-of", "json", source, capture=True, timeout=30,
        )
        try:
            streams = json.loads(probe)["streams"]
            audio = [stream for stream in streams if stream.get("codec_type") == "audio"]
            moving_video = any(
                stream.get("codec_type") == "video"
                and not stream.get("disposition", {}).get("attached_pic")
                for stream in streams
            )
        except (ValueError, KeyError, TypeError, AttributeError) as exc:
            raise UploadRejected("INVALID_AUDIO", "The recording could not be decoded.", 415) from exc
        if len(audio) != 1 or moving_video:
            raise UploadRejected("NOT_AUDIO_ONLY", "Upload one audio-only recording, without a video track.", 415)

        await _run_audio_tool(
            "ffmpeg", "-nostdin", "-v", "error", "-xerror", *input_options,
            "-threads", "1", "-i", source,
            "-map", "0:a:0", "-vn", "-sn", "-dn", "-map_metadata", "-1",
            "-c:a", "libmp3lame", "-b:a", "128k", "-threads", "1",
            "-fs", str(settings.MAX_AUDIO_UPLOAD_BYTES + 1), "-f", "mp3", output,
        )
        converted_size = os.path.getsize(output) if os.path.isfile(output) else 0
        if converted_size > settings.MAX_AUDIO_UPLOAD_BYTES:
            raise UploadRejected("FILE_TOO_LARGE", "Converted audio exceeds the upload limit.", 413)
        if not converted_size:
            raise UploadRejected("INVALID_AUDIO", "The recording could not be decoded.", 415)
        with open(output, "rb") as converted:
            if not looks_like_mp3(converted.read(4)):
                raise UploadRejected("INVALID_AUDIO", "The recording could not be decoded.", 415)
        os.replace(output, os.path.join(folder, name))
    return f"{relative_dir}/{name}".lstrip("/"), converted_size
