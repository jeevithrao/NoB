"""Client IP behind reverse proxies, and the readiness check."""
import pytest
from starlette.requests import Request

from app.config import settings
from app.core.rate_limit import client_ip
from app.database import get_db
from app.main import app


def _request(xff: str | None, peer: str = "10.0.0.9") -> Request:
    headers = [(b"x-forwarded-for", xff.encode())] if xff is not None else []
    return Request({"type": "http", "headers": headers, "client": (peer, 1234), "method": "GET", "path": "/"})


def test_nginx_only_uses_the_last_entry(monkeypatch):
    monkeypatch.setattr(settings, "TRUSTED_PROXY_HOPS", 1)
    # a client-forged first entry is ignored; nginx appended the real peer last
    assert client_ip(_request("6.6.6.6, 203.0.113.7")) == "203.0.113.7"
    assert client_ip(_request("203.0.113.7")) == "203.0.113.7"


def test_behind_cloudflare_each_visitor_keeps_their_own_address(monkeypatch):
    monkeypatch.setattr(settings, "TRUSTED_PROXY_HOPS", 2)
    # visitor -> Cloudflare (adds visitor) -> nginx (adds Cloudflare): the last entry is Cloudflare's
    assert client_ip(_request("203.0.113.7, 172.70.1.1")) == "203.0.113.7"
    assert client_ip(_request("203.0.113.8, 172.70.1.1")) == "203.0.113.8"
    # a forged leading entry cannot override it
    assert client_ip(_request("6.6.6.6, 203.0.113.7, 172.70.1.1")) == "203.0.113.7"


def test_fewer_entries_than_hops_and_no_header(monkeypatch):
    monkeypatch.setattr(settings, "TRUSTED_PROXY_HOPS", 2)
    assert client_ip(_request("203.0.113.7")) == "203.0.113.7"
    assert client_ip(_request(None, peer="192.0.2.5")) == "192.0.2.5"


async def test_liveness_and_readiness_when_database_is_up(client):
    assert (await client.get("/health")).json() == {"status": "healthy"}
    resp = await client.get("/health/ready")
    assert resp.status_code == 200 and resp.json() == {"status": "ready", "database": "up"}


async def test_readiness_fails_when_database_is_down(client):
    class _Broken:
        async def execute(self, *a, **k):
            raise ConnectionError("db down")

    async def _broken_db():
        yield _Broken()

    app.dependency_overrides[get_db] = _broken_db
    assert (await client.get("/health")).status_code == 200  # still alive
    resp = await client.get("/health/ready")
    assert resp.status_code == 503 and resp.json()["database"] == "down"
