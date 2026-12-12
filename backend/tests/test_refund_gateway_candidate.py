import httpx
import pytest

from app.services import payments


@pytest.mark.parametrize("changes", [
    {"status": "pending"},
    {"status": "failed"},
    {"payment_id": "pay_other"},
    {"amount": 1},
    {"amount": None},
    {"id": ""},
])
async def test_unconfirmed_refund_is_rejected(monkeypatch, changes):
    body = {"id": "rfnd_test", "payment_id": "pay_test",
            "amount": 19900, "status": "processed", **changes}
    transport = httpx.MockTransport(lambda request: httpx.Response(200, json=body))
    monkeypatch.setattr(payments, "_transport", transport)
    with pytest.raises(payments.GatewayError):
        await payments.refund_payment("pay_test", 19900)


async def test_confirmed_refund_is_accepted(monkeypatch):
    body = {"id": "rfnd_test", "payment_id": "pay_test",
            "amount": 19900, "status": "processed"}
    transport = httpx.MockTransport(lambda request: httpx.Response(200, json=body))
    monkeypatch.setattr(payments, "_transport", transport)
    await payments.refund_payment("pay_test", 19900)
