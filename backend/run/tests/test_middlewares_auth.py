import asyncio
import time
import uuid

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from app.middlewares.auth import (
    CACHE_TTL,
    REFRESH_COOLDOWN,
    AuthError,
    JwksCache,
    Principal,
    TokenVerifier,
)
from tests.conftest import AUDIENCE, ISSUER, JWKS, jwk, token

USER = uuid.uuid4()


class FakeJwks:
    """JWKS endpoint that counts its calls; `document` can change between calls."""

    def __init__(self, document=JWKS) -> None:
        self.document = document
        self.calls = 0
        self.fail = False

    async def __call__(self):
        self.calls += 1
        if self.fail:
            raise OSError("auth-service down")
        return self.document


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def verifier(fetch=None, clock=None) -> TokenVerifier:
    cache = JwksCache(fetch or FakeJwks(), clock or Clock())
    return TokenVerifier(cache, ISSUER, AUDIENCE)


def verify(v: TokenVerifier, value: str) -> Principal:
    return asyncio.run(v.verify(value))


def test_valid_token_gives_the_user() -> None:
    assert verify(verifier(), token(USER)) == Principal(user_id=USER, is_admin=False)


def test_role_admin_makes_an_admin() -> None:
    assert verify(verifier(), token(USER, role="admin")).is_admin
    assert not verify(verifier(), token(USER, role="user")).is_admin


@pytest.mark.parametrize(
    "claims",
    [
        {"exp": int(time.time()) - 120},
        {"aud": "another-api"},
        {"iss": "https://evil.example"},
        {"sub": "not-a-uuid"},
        {"sub": None},
        {"exp": None},
        {"iat": None},
    ],
    ids=["expired", "audience", "issuer", "sub-not-uuid", "no-sub", "no-exp", "no-iat"],
)
def test_rejects_bad_claims(claims) -> None:
    with pytest.raises(AuthError):
        verify(verifier(), token(USER, **claims))


def test_accepts_a_token_expired_within_the_leeway() -> None:
    assert verify(verifier(), token(USER, exp=int(time.time()) - 10)).user_id == USER


def test_rejects_a_token_signed_by_another_key() -> None:
    with pytest.raises(AuthError):
        verify(verifier(), token(USER, key=Ed25519PrivateKey.generate()))


def test_rejects_another_algorithm() -> None:
    forged = jwt.encode(
        {"sub": str(USER)}, "s" * 32, algorithm="HS256", headers={"kid": "test-key"}
    )
    with pytest.raises(AuthError, match="alg"):
        verify(verifier(), forged)


def test_rejects_garbage() -> None:
    with pytest.raises(AuthError):
        verify(verifier(), "not.a.jwt")


def test_unknown_kid_reloads_at_most_once_per_cooldown() -> None:
    fetch, clock = FakeJwks(), Clock()
    v = verifier(fetch, clock)

    async def scenario() -> None:
        for _ in range(3):
            with pytest.raises(AuthError, match="unknown kid"):
                await v.verify(token(USER, kid="rotated"))
        assert fetch.calls == 1

        # Rotation: the new key is published, the cooldown is over.
        new_key = Ed25519PrivateKey.generate()
        fetch.document = {"keys": [jwk(), jwk(new_key, "rotated")]}
        clock.now += REFRESH_COOLDOWN
        principal = await v.verify(token(USER, key=new_key, kid="rotated"))
        assert principal.user_id == USER
        assert fetch.calls == 2

    asyncio.run(scenario())


def test_keys_stay_cached_and_survive_a_jwks_outage() -> None:
    fetch, clock = FakeJwks(), Clock()
    v = verifier(fetch, clock)

    async def scenario() -> None:
        await v.verify(token(USER))
        await v.verify(token(USER))
        assert fetch.calls == 1

        fetch.fail = True
        clock.now += CACHE_TTL
        assert (await v.verify(token(USER))).user_id == USER
        assert fetch.calls == 2

    asyncio.run(scenario())


@pytest.mark.parametrize(
    "document",
    [
        {"keys": []},
        {"keys": [{"kty": "nope", "kid": "test-key"}]},
        ["not", "a", "jwks"],
        {"keys": None},
        {"keys": 5},
        {},
    ],
    ids=["empty", "invalid-keys", "not-an-object", "keys-null", "keys-not-a-list", "no-keys"],
)
def test_a_jwks_without_usable_keys_keeps_the_cached_keys(document) -> None:
    fetch, clock = FakeJwks(), Clock()
    v = verifier(fetch, clock)

    async def scenario() -> None:
        await v.verify(token(USER))
        fetch.document = document
        clock.now += CACHE_TTL
        assert (await v.verify(token(USER))).user_id == USER
        assert fetch.calls == 2

    asyncio.run(scenario())


def test_jwks_down_at_start_answers_unauthorized() -> None:
    fetch = FakeJwks()
    fetch.fail = True
    with pytest.raises(AuthError, match="unknown kid"):
        verify(verifier(fetch), token(USER))
