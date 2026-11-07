"""Public: which versions of the legal documents are current (the app compares and re-asks)."""
from fastapi import APIRouter

from app.config import settings

router = APIRouter(prefix="/legal", tags=["legal"])


@router.get("/versions")
async def legal_versions():
    return {"terms_version": settings.TERMS_VERSION, "privacy_version": settings.PRIVACY_VERSION}
