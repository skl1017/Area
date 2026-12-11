"""RFC 9457 Problem Details with the AREA extensions `code` and `errors`.

Every error of the service answers `application/problem+json`. The `Problem` model
is both the body sent and the schema documented in the OpenAPI, matching the
`Problem` / `ProblemError` schemas of doc/api/v0/run.openapi.yaml.
"""

import logging
from typing import Annotated, Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from pydantic.json_schema import SkipJsonSchema
from starlette.exceptions import HTTPException as StarletteHTTPException

log = logging.getLogger("run.http")

PROBLEM_CONTENT_TYPE = "application/problem+json"

ProblemCode = Annotated[str, Field(pattern=r"^[A-Z][A-Z0-9_]*$")]
UriReference = Annotated[str, Field(json_schema_extra={"format": "uri-reference"})]


class ProblemError(BaseModel):
    location: str
    code: ProblemCode
    message: str
    value: Any = None


class Problem(BaseModel):
    """Optional members are omitted, never null."""

    type: UriReference
    title: str
    status: int
    detail: str | SkipJsonSchema[None] = None
    instance: UriReference | SkipJsonSchema[None] = None
    code: ProblemCode
    errors: list[ProblemError] | SkipJsonSchema[None] = None


_HTTP_CODES = {404: ("NOT_FOUND", "Not Found"), 405: ("METHOD_NOT_ALLOWED", "Method Not Allowed")}


class ApiProblem(Exception):
    """Raised by a route or a dependency, answered as a Problem."""

    def __init__(
        self,
        status: int,
        code: str,
        title: str,
        errors: list[ProblemError] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(f"{status} {code}")
        self.problem = Problem(
            type="/problems/" + code.lower().replace("_", "-"),
            title=title,
            status=status,
            code=code,
            errors=errors,
        )
        self.headers = headers

    @classmethod
    def unauthorized(cls) -> ApiProblem:
        return cls(
            401,
            "UNAUTHORIZED",
            "Missing, invalid or expired access token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    @classmethod
    def not_found(cls) -> ApiProblem:
        return cls(404, "NOT_FOUND", "Not Found")

    @classmethod
    def validation_failed(cls, errors: list[ProblemError]) -> ApiProblem:
        return cls(422, "VALIDATION_FAILED", "Request validation failed", errors=errors)

    def response(self) -> JSONResponse:
        return JSONResponse(
            self.problem.model_dump(mode="json", exclude_none=True),
            status_code=self.problem.status,
            headers=self.headers,
            media_type=PROBLEM_CONTENT_TYPE,
        )


def problem_errors(exc: RequestValidationError) -> list[ProblemError]:
    return [
        ProblemError(
            location=".".join(str(part) for part in error["loc"]),
            code=str(error["type"]).upper().replace(".", "_"),
            message=error["msg"],
            value=error.get("input"),
        )
        for error in exc.errors()
    ]


async def _on_problem(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, ApiProblem)
    return exc.response()


async def _on_validation(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, RequestValidationError)
    return ApiProblem.validation_failed(problem_errors(exc)).response()


async def _on_http(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, StarletteHTTPException)
    code, title = _HTTP_CODES.get(exc.status_code, ("HTTP_ERROR", "HTTP error"))
    return ApiProblem(exc.status_code, code, title, headers=exc.headers).response()


async def _on_error(request: Request, exc: Exception) -> JSONResponse:
    log.exception("unhandled error on %s %s", request.method, request.url.path, exc_info=exc)
    return ApiProblem(500, "INTERNAL", "Internal Server Error").response()


def install(app: FastAPI) -> None:
    app.add_exception_handler(ApiProblem, _on_problem)
    app.add_exception_handler(RequestValidationError, _on_validation)
    app.add_exception_handler(StarletteHTTPException, _on_http)
    app.add_exception_handler(Exception, _on_error)
