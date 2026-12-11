"""Verifies user access tokens: EdDSA JWTs of auth-service, checked against its JWKS.

Same rules as workflow-service (app/services/jwks.rb, jwt_verifier.rb): the JWKS is
cached 10 minutes and reloaded at most once a minute when a `kid` is unknown
(auth.openapi.yaml, getJwks). A token from an auth-service that is down still
verifies as long as its key is cached.
"""

import asyncio
import logging
import math
import time
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Annotated, Any

import httpx
import jwt
from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.middlewares.problems import ApiProblem

log = logging.getLogger("run.auth")

ALGORITHM = "EdDSA"
CACHE_TTL = 600.0
REFRESH_COOLDOWN = 60.0
FETCH_TIMEOUT = 2.0
LEEWAY = 30
REQUIRED_CLAIMS = ["exp", "iat", "iss", "aud", "sub"]
ADMIN_ROLE = "admin"

FetchJwks = Callable[[], Awaitable[dict[str, Any]]]


class AuthError(Exception):
    """The token cannot be trusted: the request answers 401."""


def http_fetcher(url: str) -> FetchJwks:
    async def fetch() -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=FETCH_TIMEOUT) as client:
            response = await client.get(url)
            response.raise_for_status()
            return response.json()

    return fetch


class JwksCache:
    def __init__(self, fetch: FetchJwks, clock: Callable[[], float] = time.monotonic) -> None:
        self._fetch = fetch
        self._clock = clock
        self._lock = asyncio.Lock()
        self._keys: dict[str, jwt.PyJWK] = {}
        self._fetched_at = -math.inf
        self._tried_at = -math.inf

    async def key_for(self, kid: str) -> jwt.PyJWK:
        async with self._lock:
            if self._clock() - self._fetched_at >= CACHE_TTL:
                await self._reload()
            key = self._keys.get(kid)
            if key is None:
                # Maybe a new key (rotation): reload, at most once per cooldown.
                await self._reload()
                key = self._keys.get(kid)
        if key is None:
            raise AuthError(f"unknown kid: {kid}")
        return key

    async def _reload(self) -> None:
        """Keeps the stale keys if the JWKS cannot be fetched or holds no usable key."""
        if self._clock() - self._tried_at < REFRESH_COOLDOWN:
            return
        self._tried_at = self._clock()
        try:
            document = await self._fetch()
        except Exception as exc:
            log.warning("cannot fetch the JWKS: %r", exc)
            return
        entries = document.get("keys") if isinstance(document, dict) else None
        keys: dict[str, jwt.PyJWK] = {}
        for entry in entries if isinstance(entries, list) else []:
            kid = entry.get("kid") if isinstance(entry, dict) else None
            if not isinstance(kid, str) or not kid:
                continue
            try:
                keys[kid] = jwt.PyJWK(entry)
            except jwt.PyJWTError as exc:
                log.warning("ignored JWKS key %s: %s", kid, exc)
        if not keys:
            log.warning("the JWKS holds no usable key: the cached keys are kept")
            return
        self._keys = keys
        self._fetched_at = self._clock()


@dataclass(frozen=True)
class Principal:
    user_id: uuid.UUID
    is_admin: bool


class TokenVerifier:
    def __init__(self, jwks: JwksCache, issuer: str, audience: str) -> None:
        self._jwks = jwks
        self._issuer = issuer
        self._audience = audience

    async def verify(self, token: str) -> Principal:
        try:
            header = jwt.get_unverified_header(token)
        except jwt.PyJWTError as exc:
            raise AuthError(str(exc)) from exc
        # Checked before the key lookup: a forged alg never triggers a JWKS reload.
        if header.get("alg") != ALGORITHM:
            raise AuthError(f"unexpected alg: {header.get('alg')}")
        kid = header.get("kid")
        if not isinstance(kid, str) or not kid:
            raise AuthError("missing kid")

        key = await self._jwks.key_for(kid)
        try:
            claims = jwt.decode(
                token,
                key.key,
                algorithms=[ALGORITHM],
                audience=self._audience,
                issuer=self._issuer,
                leeway=LEEWAY,
                options={"require": REQUIRED_CLAIMS},
            )
        except jwt.PyJWTError as exc:
            raise AuthError(str(exc)) from exc

        try:
            user_id = uuid.UUID(claims["sub"])
        except (TypeError, ValueError, AttributeError) as exc:
            raise AuthError("sub is not a UUID") from exc
        return Principal(user_id=user_id, is_admin=claims.get("role") == ADMIN_ROLE)


# Declares the `bearerAuth` scheme in the generated OpenAPI.
_bearer = HTTPBearer(auto_error=False, scheme_name="bearerAuth", bearerFormat="JWT")


async def current_principal(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> Principal:
    if credentials is None:
        raise ApiProblem.unauthorized()
    verifier: TokenVerifier = request.app.state.verifier
    try:
        return await verifier.verify(credentials.credentials)
    except AuthError as exc:
        log.info("rejected access token: %s", exc)
        raise ApiProblem.unauthorized() from exc


CurrentPrincipal = Annotated[Principal, Depends(current_principal)]
