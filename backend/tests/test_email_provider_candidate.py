import asyncio
import ssl
from unittest.mock import patch

import pytest

from app.services import email

def test_templates():
    backend = email.MemoryBackend()
    with patch.object(email, "_backend", backend):
        asyncio.run(email.send_otp_email("walker@example.test", "123456", 10))
        asyncio.run(email.send_password_reset_email("walker@example.test", "654321", 10))
    assert len(backend.outbox) == 2
    assert backend.outbox[0].to == "walker@example.test"
    assert "123456" in backend.outbox[0].body
    assert "10 minutes" in backend.outbox[0].body
    assert "654321" in backend.outbox[1].body
    assert "reset" in backend.outbox[1].subject.lower()

@pytest.mark.parametrize("environment,choice", [("development","unknown"),("staging","console"),("production","memory")])
def test_invalid_backend(environment, choice):
    with patch.object(email, "_backend", None), patch.object(email.settings, "ENVIRONMENT", environment), patch.object(email.settings, "EMAIL_BACKEND", choice):
        with pytest.raises(RuntimeError):
            email.get_email_backend()

def test_smtp_tls():
    with patch.object(email.settings, "SMTP_HOST", "smtp.example.test"), patch.object(email.settings, "SMTP_USE_TLS", True), patch.object(email.settings, "SMTP_USERNAME", None), patch.object(email.smtplib, "SMTP") as factory:
        email.SmtpBackend._send_sync(email.OutgoingEmail("walker@example.test","Test","Test body"))
        smtp = factory.return_value.__enter__.return_value
        context = smtp.starttls.call_args.kwargs["context"]
        assert context.verify_mode == ssl.CERT_REQUIRED
        assert context.check_hostname
        smtp.send_message.assert_called_once()
