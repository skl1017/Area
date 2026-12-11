"""RFC 9457 Problem Details with the AREA extensions `code` and `errors`.

Every error of the service answers `application/problem+json`, matching the
`Problem` / `ProblemError` schemas of doc/api/v0/run.openapi.yaml.
"""

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

log = logging.getLogger("run.http")

PROBLEM_CONTENT_TYPE = "application/problem+json"

_HTTP_CODES = {404: ("NOT_FOUND", "Not Found"), 405: ("METHOD_NOT_ALLOWED", "Method Not Allowed")}


class Problem(Exception):
    def __init__(
        self,
        status: int,
        code: str,
        title: str,
        detail: str | None = None,
        errors: list[dict[str, Any]] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(f"{status} {code}")
        self.status = status
        self.code = code
        self.title = title
        self.detail = detail
        self.errors = errors
        self.headers = headers

    @classmethod
    def unauthorized(cls) -> Problem:
        return cls(
            401,
            "UNAUTHORIZED",
            "Missing, invalid or expired access token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    @classmethod
    def not_found(cls) -> Problem:
        return cls(404, "NOT_FOUND", "Not Found")

    @classmethod
    def validation_failed(cls, errors: list[dict[str, Any]]) -> Problem:
        return cls(422, "VALIDATION_FAILED", "Request validation failed", errors=errors)

    def body(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "type": "/problems/" + self.code.lower().replace("_", "-"),
            "title": self.title,
            "status": self.status,
            "code": self.code,
        }
        if self.detail is not None:
            payload["detail"] = self.detail
        if self.errors is not None:
            payload["errors"] = self.errors
        return payload


def problem_response(problem: Problem) -> JSONResponse:
    return JSONResponse(
        jsonable_encoder(problem.body()),
        status_code=problem.status,
        headers=problem.headers,
        media_type=PROBLEM_CONTENT_TYPE,
    )


def _location(loc: tuple[Any, ...]) -> str:
    return ".".join(str(part) for part in loc)


def problem_errors(exc: RequestValidationError) -> list[dict[str, Any]]:
    errors = []
    for error in exc.errors():
        entry = {
            "location": _location(error["loc"]),
            "code": str(error["type"]).upper().replace(".", "_"),
            "message": error["msg"],
        }
        if "input" in error and error["input"] is not None:
            entry["value"] = error["input"]
        errors.append(entry)
    return errors


async def _on_problem(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, Problem)
    return problem_response(exc)


async def _on_validation(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, RequestValidationError)
    return problem_response(Problem.validation_failed(problem_errors(exc)))


async def _on_http(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, StarletteHTTPException)
    code, title = _HTTP_CODES.get(exc.status_code, ("HTTP_ERROR", "HTTP error"))
    return problem_response(Problem(exc.status_code, code, title, headers=exc.headers))


async def _on_error(request: Request, exc: Exception) -> JSONResponse:
    log.exception("unhandled error on %s %s", request.method, request.url.path, exc_info=exc)
    return problem_response(Problem(500, "INTERNAL", "Internal Server Error"))


def install(app: FastAPI) -> None:
    app.add_exception_handler(Problem, _on_problem)
    app.add_exception_handler(RequestValidationError, _on_validation)
    app.add_exception_handler(StarletteHTTPException, _on_http)
    app.add_exception_handler(Exception, _on_error)
