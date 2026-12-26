"""Constrain the image-decoder boundary shared by every upload normalizer."""
from PIL import Image

from app.services.uploads import UploadRejected

# Only ordinary still photo modes. In particular, never accept integer/float
# (I, I;16, F) images or evaluate pixel arithmetic on untrusted input.
_ALLOWED_MODES = frozenset({"1", "L", "LA", "P", "PA", "RGB", "RGBA", "RGBX", "CMYK", "YCbCr"})
_ALLOWED_FORMATS = frozenset({"JPEG", "PNG", "WEBP"})


def validate_photo_source(source: Image.Image, *, max_pixels: int) -> None:
    if (
        source.format not in _ALLOWED_FORMATS
        or source.mode not in _ALLOWED_MODES
        or source.width <= 0
        or source.height <= 0
        or source.width * source.height > max_pixels
        or getattr(source, "is_animated", False)
    ):
        raise UploadRejected(
            "INVALID_PHOTO",
            "Choose a still JPEG, PNG or WebP photo of at most 16 megapixels in a standard colour mode.",
            415,
        )
