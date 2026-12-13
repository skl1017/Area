"""Generated OpenAPI, written the way doc/api/v0/run.openapi.yaml writes it, so that
`oasdiff breaking` compares meaning rather than spelling:

- error responses are application/problem+json (FastAPI documents application/json,
  or text/event-stream on an SSE route);
- a nullable field is `type: [X, 'null']`, or `oneOf: [$ref, null]` for a reference,
  where Pydantic writes `anyOf: [X, {type: null}]`;
- an optional query parameter is absent, never null. (Declaring it
  `X | SkipJsonSchema[None]` instead would split its 422 into one error per branch.)
- an SSE stream is a `text/event-stream` string: FastAPI writes the `itemSchema` of
  OpenAPI 3.2.
"""

from typing import Any

from fastapi import FastAPI

from app.middlewares.problems import PROBLEM_CONTENT_TYPE

_NULL = {"type": "null"}
_EVENT_STREAM = "text/event-stream"


def _nullable(node: Any) -> Any:
    if isinstance(node, list):
        return [_nullable(item) for item in node]
    if not isinstance(node, dict):
        return node
    node = {key: _nullable(value) for key, value in node.items()}
    any_of = node.get("anyOf")
    if not (isinstance(any_of, list) and len(any_of) == 2 and _NULL in any_of):
        return node
    other = any_of[1] if any_of[0] == _NULL else any_of[0]
    rest = {key: value for key, value in node.items() if key != "anyOf"}
    if "$ref" in other:
        return rest | {"oneOf": [other, _NULL]}
    if isinstance(other.get("type"), str):
        return rest | other | {"type": [other["type"], "null"]}
    return node


def _not_null(schema: dict[str, Any]) -> dict[str, Any]:
    any_of = schema.get("anyOf")
    if not (isinstance(any_of, list) and _NULL in any_of):
        return schema
    rest = {key: value for key, value in schema.items() if key != "anyOf"}
    branches = [branch for branch in any_of if branch != _NULL]
    return rest | branches[0] if len(branches) == 1 else rest | {"anyOf": branches}


def normalize(spec: dict[str, Any]) -> dict[str, Any]:
    for item in spec.get("paths", {}).values():
        for operation in item.values():
            for parameter in operation.get("parameters", []):
                if parameter.get("in") == "query" and "schema" in parameter:
                    parameter["schema"] = _not_null(parameter["schema"])
    spec = _nullable(spec)
    for item in spec.get("paths", {}).values():
        for operation in item.values():
            for status, response in operation.get("responses", {}).items():
                content = response.get("content", {})
                if status[:1] in ("4", "5"):
                    media = content.get("application/json") or content.get(_EVENT_STREAM)
                    if media is not None:
                        response["content"] = {PROBLEM_CONTENT_TYPE: media}
                elif _EVENT_STREAM in content:
                    content[_EVENT_STREAM] = {"schema": {"type": "string"}}
    return spec


def install(app: FastAPI) -> None:
    generate = app.openapi

    def openapi() -> dict[str, Any]:
        if app.openapi_schema is None:
            app.openapi_schema = normalize(generate())
        return app.openapi_schema

    app.openapi = openapi
