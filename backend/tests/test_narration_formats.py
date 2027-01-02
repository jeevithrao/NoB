"""Real, tiny synthetic media fixtures; no user content or network."""
import io
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import UploadFile
from app.services import uploads


@unittest.skipUnless(shutil.which("ffprobe") and shutil.which("ffmpeg"), "needs audio tools")
class NarrationFormats(unittest.IsolatedAsyncioTestCase):
    def make_media(self, path, video=False):
        cmd = ["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.2"]
        if video:
            cmd += ["-f", "lavfi", "-i", "color=c=black:s=32x32:d=0.2", "-shortest"]
        subprocess.run(cmd + [str(path)], check=True, timeout=15)

    async def test_supported_audio_containers_are_normalized_to_mp3(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(uploads.settings, "AUDIO_DIR", tmp):
            for suffix in ("m4a", "mp4", "aac", "wav", "ogg"):
                with self.subTest(suffix=suffix):
                    source = Path(tmp, f"test.{suffix}")
                    self.make_media(source)
                    result, size = await uploads.save_narration(
                        UploadFile(io.BytesIO(source.read_bytes()), filename=source.name), "walk"
                    )
                    self.assertTrue(result.endswith(".mp3"))
                    output = Path(tmp, result)
                    self.assertEqual(size, output.stat().st_size)
                    self.assertTrue(uploads.looks_like_mp3(output.read_bytes()[:4]))
                    subprocess.run(["ffmpeg", "-v", "error", "-xerror", "-i", str(output), "-f", "null", "-"], check=True, timeout=15)

    async def test_real_video_and_invalid_content_rejected_and_no_partial_files(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(uploads.settings, "AUDIO_DIR", tmp):
            source = Path(tmp, "video.mp4")
            self.make_media(source, video=True)
            for data in (source.read_bytes(), b"not an audio file"):
                with self.assertRaises(uploads.UploadRejected):
                    await uploads.save_narration(UploadFile(io.BytesIO(data), filename="test.mp4"), "walk")
                self.assertEqual(list(Path(tmp, "walk").iterdir()), [])

    async def test_source_size_limit(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(uploads.settings, "AUDIO_DIR", tmp), patch.object(uploads.settings, "MAX_AUDIO_UPLOAD_BYTES", 16):
            with self.assertRaises(uploads.UploadRejected) as err:
                await uploads.save_narration(UploadFile(io.BytesIO(b"x"*17), filename="test.m4a"), "walk")
            self.assertEqual(err.exception.status_code, 413)
            self.assertEqual(list(Path(tmp, "walk").iterdir()), [])
