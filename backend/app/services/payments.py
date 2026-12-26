"""Razorpay integration + the purchase payment state machine.

Everything money-related funnels through `apply_payment_result`, which is the
single place a purchase becomes `completed` or `failed`. It is idempotent: the
checkout-verify endpoint, the webhook and the "check status" fallback can all
report the same payment in any order, any number of times.
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import logging
import re
import uuid

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models import Purchase
from app.services import notifications
from app.services.circuit_breaker import CircuitOpen, ReadCircuitBreaker

logger = logging.getLogger("nob.payments")

# Tests inject an httpx.MockTransport here; production leaves it None.
_transport: httpx.AsyncBaseTransport | None = None
_read_breaker = ReadCircuitBreaker()
GATEWAY_DEADLINE_SECONDS = 20


def set_transport(transport: httpx.AsyncBaseTransport | None) -> None:
    global _transport, _read_breaker
    _transport = transport
    _read_breaker = ReadCircuitBreaker()


class GatewayError(Exception):
    """The payment provider could not be reached or rejected the request."""


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(
        base_url=settings.RAZORPAY_API_BASE,
        auth=(settings.RAZORPAY_KEY_ID or "", settings.RAZORPAY_KEY_SECRET or ""),
        timeout=15,
        transport=_transport,
    )


async def _request(method: str, path: str, **kwargs) -> httpx.Response:
    """Total deadline on provider I/O. Only safe reads participate in a breaker.

    A timeout on a mutation is an unknown result, not permission to retry it.
    Existing purchase/refund reconciliation owns that decision.
    """
    breaker = _read_breaker if method == "GET" else None
    generation = breaker.acquire() if breaker else None
    try:
        async with asyncio.timeout(GATEWAY_DEADLINE_SECONDS):
            async with _client() as client:
                response = await client.request(method, path, **kwargs)
            response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        if breaker:
            if exc.response.status_code >= 500 or exc.response.status_code == 429:
                breaker.failure(generation)
            else:
                breaker.success(generation)  # provider reachable; no retry
        raise
    except (httpx.TransportError, TimeoutError):
        if breaker:
            breaker.failure(generation)
        raise
    except BaseException:
        if breaker:
            breaker.abandon(generation)
        raise
    else:
        if breaker:
            breaker.success(generation)
        return response


# --------------------------------------------------------------------------- signatures

def _hmac_hex(secret: str, message: bytes) -> str:
    return hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()


def verify_checkout_signature(order_id: str, payment_id: str, signature: str) -> bool:
    """Razorpay Checkout returns signature = HMAC_SHA256(order_id|payment_id, key_secret)."""
    if not settings.RAZORPAY_KEY_SECRET or not isinstance(signature, str) or not re.fullmatch(r'[0-9a-f]{64}', signature):
        return False
    expected = _hmac_hex(settings.RAZORPAY_KEY_SECRET, f"{order_id}|{payment_id}".encode())
    return hmac.compare_digest(expected, signature)


def verify_webhook_signature(raw_body: bytes, signature: str | None) -> bool:
    """Webhooks carry X-Razorpay-Signature = HMAC_SHA256(raw body, webhook secret)."""
    if not settings.RAZORPAY_WEBHOOK_SECRET or not isinstance(signature, str) or not re.fullmatch(r'[0-9a-f]{64}', signature):
        return False
    expected = _hmac_hex(settings.RAZORPAY_WEBHOOK_SECRET, raw_body)
    return hmac.compare_digest(expected, signature)


# --------------------------------------------------------------------------- gateway calls

async def create_order(purchase: Purchase) -> str:
    """Create a Razorpay order for this purchase and return its id."""
    try:
        resp = await _request(
            "POST", "/orders",
            json={
                "amount": purchase.amount_paise,
                "currency": settings.PAYMENT_CURRENCY,
                "receipt": str(purchase.id),
                "notes": {"purchase_id": str(purchase.id), "tour_id": str(purchase.tour_id)},
            },
        )
        order = resp.json()
        if not isinstance(order, dict) or not isinstance(order.get("id"), str) or not order["id"]:
            raise ValueError("Invalid order response")
        return order["id"]
    except (httpx.HTTPError, TimeoutError, KeyError, ValueError) as exc:
        logger.error("Razorpay order creation failed for purchase %s: %s", purchase.id, exc)
        raise GatewayError("Could not create the payment order.") from exc


async def fetch_captured_payment(order_id: str) -> dict | None:
    """Ask Razorpay whether this order has a captured payment (webhook fallback)."""
    try:
        resp = await _request("GET", f"/orders/{order_id}/payments")
        body = resp.json()
        if not isinstance(body, dict) or not isinstance(body.get("items"), list):
            raise ValueError("Invalid payment response")
        for item in body["items"]:
            if not isinstance(item, dict):
                raise ValueError("Invalid payment entity")
            if item.get("status") == "captured":
                return item
        return None
    except (httpx.HTTPError, TimeoutError, CircuitOpen, ValueError) as exc:
        logger.error("Razorpay payment lookup failed for order %s: %s", order_id, exc)
        raise GatewayError("Could not check the payment status.") from exc


async def refund_payment(payment_id: str, amount_paise: int) -> str:
    """Issue a full refund of a captured payment."""
    try:
        resp = await _request("POST", f"/payments/{payment_id}/refund", json={"amount": amount_paise})
        refund = resp.json()
        if (
            not isinstance(refund, dict)
            or not isinstance(refund.get("id"), str)
            or not refund["id"]
            or refund.get("payment_id") != payment_id
            or type(refund.get("amount")) is not int
            or refund["amount"] != amount_paise
            or refund.get("status") != "processed"
        ):
            raise ValueError("Refund not confirmed as processed")
        return refund["id"]
    except (httpx.HTTPError, TimeoutError, CircuitOpen, ValueError) as exc:
        logger.error("Razorpay refund failed for payment %s: %s", payment_id, exc)
        raise GatewayError("Refund outcome could not be confirmed. Contact support before retrying.") from exc


async def find_processed_refund(payment_id: str, amount_paise: int) -> str | None:
    """Read provider evidence without issuing another refund."""
    try:
        resp = await _request("GET", f"/payments/{payment_id}/refunds")
        body = resp.json()
        if not isinstance(body, dict) or not isinstance(body.get("items"), list):
            raise ValueError("Invalid refund collection")
        matches = [
            item["id"] for item in body["items"]
            if isinstance(item, dict)
            and isinstance(item.get("id"), str) and item["id"]
            and item.get("payment_id") == payment_id
            and type(item.get("amount")) is int
            and item["amount"] == amount_paise
            and item.get("status") == "processed"
        ]
        return matches[0] if len(matches) == 1 else None
    except (httpx.HTTPError, TimeoutError, CircuitOpen, ValueError) as exc:
        raise GatewayError("Refund outcome could not be confirmed.") from exc


def checkout_config(purchase: Purchase) -> dict:
    """What the mobile/web SDK needs to open Razorpay Checkout. The key id is
    public by design; the key SECRET never leaves the server."""
    return {
        "provider": "razorpay",
        "key_id": settings.RAZORPAY_KEY_ID,
        "order_id": purchase.gateway_order_id,
        "amount": purchase.amount_paise,
        "currency": settings.PAYMENT_CURRENCY,
        "name": settings.PAYMENT_MERCHANT_NAME,
    }


# --------------------------------------------------------------------------- state machine

async def _has_other_active_purchase(db: AsyncSession, purchase: Purchase) -> bool:
    result = await db.execute(
        select(Purchase.id).where(
            Purchase.user_id == purchase.user_id,
            Purchase.tour_id == purchase.tour_id,
            Purchase.id != purchase.id,
            Purchase.status.in_(["pending", "completed"]),
        )
    )
    return result.first() is not None


async def apply_payment_result(
    db: AsyncSession,
    purchase: Purchase,
    *,
    payment_id: str,
    succeeded: bool,
    amount_paise: int | None = None,
) -> str:
    """Move a purchase according to a payment outcome. Returns what happened:
    completed | already_completed | failed | ignored.  Never raises for a replay."""
    if purchase.status == "refunded":
        return "ignored"  # a late event must not resurrect a refunded purchase

    if succeeded:
        if type(amount_paise) is not int or amount_paise != purchase.amount_paise:
            logger.error(
                "Amount mismatch on purchase %s: paid %s, expected %s; NOT completing",
                purchase.id, amount_paise, purchase.amount_paise,
            )
            return "ignored"
        if purchase.status == "completed":
            if purchase.gateway_payment_id not in (None, payment_id):
                logger.error(
                    "Purchase %s already completed with payment %s but order also paid by %s; refund manually",
                    purchase.id, purchase.gateway_payment_id, payment_id,
                )
            return "already_completed"
        if purchase.status == "failed" and await _has_other_active_purchase(db, purchase):
            logger.error(
                "Late payment %s for failed purchase %s but the user has another active purchase; refund manually",
                payment_id, purchase.id,
            )
            return "ignored"
        purchase.status = "completed"
        purchase.gateway_payment_id = payment_id
        await notifications.purchase_confirmed(db, purchase)
        return "completed"

    # failure
    if purchase.status == "pending":
        purchase.status = "failed"
        return "failed"
    return "ignored"  # completed/failed/refunded stay as they are
