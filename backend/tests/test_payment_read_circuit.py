import asyncio

import httpx
import pytest

from app.services import payments
from app.services.circuit_breaker import CircuitOpen, ReadCircuitBreaker


def test_open_half_open_and_stale_completion():
    now = [0.]
    breaker = ReadCircuitBreaker(threshold=2, cooldown=30, clock=lambda: now[0])
    old = breaker.acquire()
    breaker.failure(old)
    breaker.failure(breaker.acquire())
    breaker.success(old)  # an older in-flight success may not close the circuit
    with pytest.raises(CircuitOpen):
        breaker.acquire()
    now[0] = 30
    probe = breaker.acquire()
    with pytest.raises(CircuitOpen):
        breaker.acquire()
    breaker.abandon(probe)
    with pytest.raises(CircuitOpen):
        breaker.acquire()
    now[0] = 60
    breaker.success(breaker.acquire())
    assert breaker.acquire() is not None


async def test_read_circuit_does_not_block_or_repeat_mutations(monkeypatch):
    now = [0.]
    breaker = ReadCircuitBreaker(threshold=2, cooldown=30, clock=lambda: now[0])
    monkeypatch.setattr(payments, "_read_breaker", breaker)
    requests = []
    def gateway(request):
        requests.append(request.method)
        if request.method == "POST":
            return httpx.Response(200, json={"id": "rfnd_1", "payment_id": "pay_test", "amount": 100, "status": "processed"})
        return httpx.Response(503) if now[0] < 30 else httpx.Response(200, json={"items": []})
    monkeypatch.setattr(payments, "_transport", httpx.MockTransport(gateway))
    for _ in range(3):
        with pytest.raises(payments.GatewayError):
            await payments.fetch_captured_payment("order_test")
    assert requests == ["GET", "GET"]
    assert await payments.refund_payment("pay_test", 100) == "rfnd_1"
    assert requests == ["GET", "GET", "POST"]
    now[0] = 30
    assert await payments.find_processed_refund("pay_test", 100) is None
    assert requests == ["GET", "GET", "POST", "GET"]


async def test_total_timeout_is_unknown_mutation_result(monkeypatch):
    requests = []
    async def gateway(request):
        requests.append(request.method)
        await asyncio.sleep(1)
        return httpx.Response(200)
    monkeypatch.setattr(payments, "_transport", httpx.MockTransport(gateway))
    monkeypatch.setattr(payments, "GATEWAY_DEADLINE_SECONDS", .01)
    with pytest.raises(payments.GatewayError):
        await payments.refund_payment("pay_test", 100)
    assert requests == ["POST"]
