import json
import logging
import time
import uuid

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.routers import admin, admin_quests, auth, legal, me, media, neighbourhoods, notifications, purchases, parties, quests, sessions, social, tours

# The interactive docs list every admin route, so they exist only in development.
_docs = settings.ENVIRONMENT == "development"
app = FastAPI(
    title="NoB \u2014 Neighbourhoods of Bengaluru",
    description="Backend API for the NoB audio walking tour app",
    version="1.0.0",
    docs_url="/docs" if _docs else None,
    redoc_url="/redoc" if _docs else None,
    openapi_url="/openapi.json" if _docs else None,
)

# CORS \u2014 explicitly list allowed origins; never combine allow_origins=["*"]
# with allow_credentials=True as browsers reject that combination.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Device-Id"],
)


_request_log = logging.getLogger("uvicorn.error")


@app.middleware("http")
async def request_metrics(request: Request, call_next):
    """Low-cardinality, privacy-preserving structured request timings for p95 aggregation."""
    request_id = uuid.uuid4().hex
    started = time.perf_counter()
    status_code = 500
    try:
        response = await call_next(request)
        status_code = response.status_code
        response.headers["X-Request-Id"] = request_id
        if (request.headers.get("Authorization") and request.method == "GET"
                and not request.url.path.startswith(("/admin", "/media/"))):
            response.headers["Cache-Control"] = "private, no-store"
        return response
    finally:
        route = getattr(request.scope.get("route"), "path", None) or "unmatched"
        _request_log.info(json.dumps({
            "event": "http_request", "request_id": request_id,
            "method": request.method, "route": route, "status": status_code,
            "duration_ms": round((time.perf_counter() - started) * 1000, 2),
        }, separators=(",", ":")))


@app.middleware("http")
async def security_headers(request: Request, call_next):
    """Defence in depth for responses (nginx adds HSTS). The API only returns JSON, audio and images, so a
    locked-down CSP costs nothing; it stops a response from ever being rendered as a page."""
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    if settings.ENVIRONMENT == "development" and request.url.path in ("/docs", "/redoc", "/openapi.json"):
        return response  # Swagger UI needs its own scripts
    response.headers.setdefault("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
    if request.url.path.startswith("/admin"):
        # Preserve an explicitly private, non-cacheable media response; force
        # no-store on every other admin response, regardless of route headers.
        if response.headers.get("Cache-Control") != "private, no-store":
            response.headers["Cache-Control"] = "no-store"
    if request.url.path.startswith("/sessions/") and ("/quests" in request.url.path or "/party" in request.url.path):
        response.headers["Cache-Control"] = "private, no-store"
    return response


@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    """Normalizes every error to the {"error": {"code", "message"}} envelope
    from the API Specification doc, whether a route raised it that way
    already or FastAPI/Pydantic raised a plain string detail."""
    detail = exc.detail
    if isinstance(detail, dict) and "error" in detail:
        body = detail
    else:
        body = {"error": {"code": "HTTP_ERROR", "message": str(detail)}}
    return JSONResponse(status_code=exc.status_code, content=body, headers=exc.headers)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    """Same {"error": {...}} envelope as every other error, plus a per-field map
    so forms can highlight the offending inputs."""
    fields: dict[str, str] = {}
    for err in exc.errors():
        loc = [str(part) for part in err.get("loc", ()) if part not in ("body", "query", "path", "header")]
        message = str(err.get("msg", "Invalid value")).removeprefix("Value error, ")
        fields.setdefault(".".join(loc) or "request", message)
    first = next(iter(fields.items()), ("request", "Invalid request"))
    return JSONResponse(
        status_code=422,
        content={
            "error": {
                "code": "VALIDATION_ERROR",
                "message": f"{first[0]}: {first[1]}" if first[0] != "request" else first[1],
                "fields": fields,
            }
        },
    )


app.include_router(auth.router)
app.include_router(tours.router)
app.include_router(neighbourhoods.router)
app.include_router(me.router)
app.include_router(notifications.router)
app.include_router(purchases.router)
app.include_router(sessions.router)
app.include_router(quests.router)
app.include_router(parties.router)
app.include_router(social.router)
app.include_router(admin.router)
app.include_router(admin_quests.router)
# Signed media serving \u2014 replaces the open StaticFiles mount.
# Every /media/** request is validated against an HMAC-SHA256 signature
# before the file is returned (see app/routers/media.py).
app.include_router(media.router)
app.include_router(legal.router)


@app.get("/")
async def root():
    return {"message": "NoB API is running", "version": "1.0.0"}


@app.get("/health")
async def health():
    """Liveness: the process is up. Used by the Docker healthcheck."""
    return {"status": "healthy"}


@app.get("/health/ready", include_in_schema=False)
async def health_ready(db: AsyncSession = Depends(get_db)):
    """Readiness: the database answers. Point uptime monitoring here, not at /health."""
    try:
        await db.execute(text("SELECT 1"))
    except Exception:
        return JSONResponse(status_code=503, content={"status": "unavailable", "database": "down"})
    return {"status": "ready", "database": "up"}
