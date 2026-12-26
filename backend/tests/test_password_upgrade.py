"""Password hash migration keeps existing users and admins able to sign in."""
import uuid

from passlib.hash import bcrypt
from app.core.security import hash_password, verify_password, verify_and_upgrade_password
from app.models import User
from tests.helpers import signup, new_device


def test_new_password_is_argon2id_and_bcrypt_upgrade_is_compatible():
    secret = "test-password-not-a-real-secret"
    new = hash_password(secret)
    assert new.startswith("$argon2id$")
    assert verify_password(secret, new)
    old = bcrypt.hash(secret)
    assert verify_password(secret, old)
    assert verify_and_upgrade_password("incorrect", old) == (False, None)
    valid, replacement = verify_and_upgrade_password(secret, old)
    assert valid and replacement.startswith("$argon2id$")
    assert verify_password(secret, replacement)


async def test_login_migrates_legacy_hash(client):
    account = await signup(client)
    uid = uuid.UUID(account["user"]["id"])
    async with client.session_factory() as db:
        user = await db.get(User, uid)
        user.password_hash = bcrypt.hash(account["password"])
        await db.commit()
    response = await client.post("/auth/login", json={
        "email": account["email"], "password": account["password"],
        "device_identifier": new_device(),
    })
    assert response.status_code == 200, response.text
    async with client.session_factory() as db:
        user = await db.get(User, uid)
        assert user.password_hash.startswith("$argon2id$")
