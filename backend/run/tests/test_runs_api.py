"""GET /api/v1/runs and GET /api/v1/runs/{runId} against a real run_db.

Every 200 body is validated against doc/api/v0/run.openapi.yaml."""

import base64
import json
import uuid
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
import yaml
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator
from sqlalchemy import Engine

from app.main import create_app
from app.middlewares.auth import JwksCache, TokenVerifier
from tests.conftest import AUDIENCE, ISSUER, JWKS, seed_run, token
from tests.samples import T0

CONTRACT = Path(__file__).resolve().parents[3] / "doc/api/v0/run.openapi.yaml"
SPEC = yaml.safe_load(CONTRACT.read_text())


def crafted_cursor(data: Any) -> str:
    return base64.urlsafe_b64encode(json.dumps(data).encode()).decode().rstrip("=")


ALICE = uuid.uuid4()
BOB = uuid.uuid4()
ADMIN = uuid.uuid4()

STEPS = [
    {
        "node_id": "node_2",
        "node_type": "discord.send_message",
        "position": 2,
        "status": "skipped",
        "attempt": 0,
    },
    {
        "node_id": "trigger",
        "node_type": "github.issue_opened",
        "position": 0,
        "status": "succeeded",
        "items_out": [{"title": "Bug"}],
        "started_at": T0 + timedelta(seconds=1),
        "finished_at": T0 + timedelta(seconds=1.25),
    },
    {
        "node_id": "node_1",
        "node_type": "condition.label_contains",
        "position": 1,
        "status": "failed",
    },
]


def contract_validator(name: str) -> Draft202012Validator:
    schema = {"$ref": f"#/components/schemas/{name}", "components": SPEC["components"]}
    return Draft202012Validator(schema)


def assert_matches(body: Any, name: str) -> None:
    errors = [e.message for e in contract_validator(name).iter_errors(body)]
    assert errors == [], errors


def assert_problem(response, status: int, code: str) -> dict[str, Any]:
    assert response.status_code == status
    assert response.headers["content-type"].startswith("application/problem+json")
    body = response.json()
    assert_matches(body, "Problem")
    assert body["code"] == code
    assert body["status"] == status
    return body


def bearer(user: uuid.UUID, role: str | None = None) -> dict[str, str]:
    return {"Authorization": f"Bearer {token(user, role=role)}"}


@pytest.fixture
def client(sessions) -> TestClient:
    # Outside a `with` block, TestClient does not run the lifespan (no RabbitMQ):
    # the state it would build is set here.
    app = create_app()

    async def jwks():
        return JWKS

    app.state.verifier = TokenVerifier(JwksCache(jwks), ISSUER, AUDIENCE)
    app.state.sessions = sessions
    return TestClient(app, raise_server_exceptions=False)


# Authentication ---------------------------------------------------------------


@pytest.mark.parametrize("path", ["/api/v1/runs", f"/api/v1/runs/{uuid.uuid4()}"])
def test_without_token_answers_401(client: TestClient, path: str) -> None:
    response = client.get(path)
    assert_problem(response, 401, "UNAUTHORIZED")
    assert response.headers["www-authenticate"] == "Bearer"


def test_invalid_token_answers_401(client: TestClient) -> None:
    response = client.get("/api/v1/runs", headers={"Authorization": "Bearer nope"})
    assert_problem(response, 401, "UNAUTHORIZED")


def test_basic_scheme_answers_401(client: TestClient) -> None:
    response = client.get("/api/v1/runs", headers={"Authorization": "Basic YTpi"})
    assert_problem(response, 401, "UNAUTHORIZED")


# GET /runs ----------------------------------------------------------------------


def test_lists_only_my_runs_most_recent_first(client: TestClient, engine: Engine) -> None:
    old = seed_run(engine, ALICE, at=0)
    recent = seed_run(engine, ALICE, at=60, status="running")
    seed_run(engine, BOB, at=30)

    response = client.get("/api/v1/runs", headers=bearer(ALICE))

    assert response.status_code == 200
    body = response.json()
    assert_matches(body, "RunPage")
    assert [item["id"] for item in body["items"]] == [str(recent), str(old)]
    assert body["nextCursor"] is None
    first, second = body["items"]
    assert first["status"] == "running"
    assert first["finishedAt"] is None
    assert first["durationMs"] is None
    assert second["durationMs"] == 1500


def test_an_admin_lists_only_their_own_runs(client: TestClient, engine: Engine) -> None:
    seed_run(engine, ALICE)
    mine = seed_run(engine, ADMIN)

    body = client.get("/api/v1/runs", headers=bearer(ADMIN, "admin")).json()

    assert [item["id"] for item in body["items"]] == [str(mine)]


def test_empty_list(client: TestClient, engine: Engine) -> None:
    body = client.get("/api/v1/runs", headers=bearer(ALICE)).json()
    assert body == {"items": [], "nextCursor": None}


def test_filters(client: TestClient, engine: Engine) -> None:
    workflow = uuid.uuid4()
    wanted = seed_run(engine, ALICE, at=0, workflow_id=workflow, status="failed", mode="test")
    seed_run(engine, ALICE, at=1, workflow_id=workflow, status="succeeded", mode="test")
    seed_run(engine, ALICE, at=2, workflow_id=workflow, status="failed", mode="live")
    seed_run(engine, ALICE, at=3, status="failed", mode="test")

    response = client.get(
        "/api/v1/runs",
        params={"workflowId": str(workflow), "status": "failed", "mode": "test"},
        headers=bearer(ALICE),
    )

    assert [item["id"] for item in response.json()["items"]] == [str(wanted)]


def test_paginates_with_the_cursor(client: TestClient, engine: Engine) -> None:
    # Two runs share created_at: the id breaks the tie.
    ids = {seed_run(engine, ALICE, at=at) for at in (0, 1, 2, 2, 3)}

    seen: list[str] = []
    cursor = None
    pages = 0
    while True:
        params = {"limit": 2} | ({"cursor": cursor} if cursor else {})
        body = client.get("/api/v1/runs", params=params, headers=bearer(ALICE)).json()
        assert_matches(body, "RunPage")
        seen += [item["id"] for item in body["items"]]
        pages += 1
        cursor = body["nextCursor"]
        if cursor is None:
            break

    assert pages == 3
    assert sorted(seen) == sorted(str(i) for i in ids)
    assert len(seen) == len(set(seen))


def test_last_full_page_has_no_cursor(client: TestClient, engine: Engine) -> None:
    seed_run(engine, ALICE, at=0)
    seed_run(engine, ALICE, at=1)
    body = client.get("/api/v1/runs", params={"limit": 2}, headers=bearer(ALICE)).json()
    assert len(body["items"]) == 2
    assert body["nextCursor"] is None


@pytest.mark.parametrize(
    ("params", "location"),
    [
        ({"limit": 0}, "query.limit"),
        ({"limit": 101}, "query.limit"),
        ({"status": "done"}, "query.status"),
        ({"mode": "prod"}, "query.mode"),
        ({"workflowId": "nope"}, "query.workflowId"),
        ({"cursor": "x" * 257}, "query.cursor"),
        ({"cursor": "not-a-cursor"}, "query.cursor"),
        ({"cursor": crafted_cursor({"c": "2026-01-01T00:00:00+00:00", "i": 123})}, "query.cursor"),
        ({"cursor": crafted_cursor({"c": 123, "i": str(uuid.uuid4())})}, "query.cursor"),
        ({"cursor": crafted_cursor(["2026-01-01T00:00:00+00:00"])}, "query.cursor"),
        ({"cursor": crafted_cursor({"c": "2026-01-01", "i": str(uuid.uuid4())})}, "query.cursor"),
    ],
)
def test_invalid_query_answers_422(client: TestClient, params, location: str) -> None:
    response = client.get("/api/v1/runs", params=params, headers=bearer(ALICE))
    body = assert_problem(response, 422, "VALIDATION_FAILED")
    assert [error["location"] for error in body["errors"]] == [location]


# GET /runs/{runId} --------------------------------------------------------------


def test_reads_my_run_with_its_steps_in_order(client: TestClient, engine: Engine) -> None:
    run_id = seed_run(engine, ALICE, status="failed", steps=STEPS)

    response = client.get(f"/api/v1/runs/{run_id}", headers=bearer(ALICE))

    assert response.status_code == 200
    body = response.json()
    assert_matches(body, "Run")
    assert body["id"] == str(run_id)
    assert body["error"] == {"nodeId": "node_2", "code": "TIMEOUT", "message": "too slow"}
    assert [step["nodeId"] for step in body["steps"]] == ["trigger", "node_1", "node_2"]
    trigger = body["steps"][0]
    assert trigger["itemsOut"] == [{"title": "Bug"}]
    assert trigger["durationMs"] == 250
    assert body["steps"][2]["durationMs"] is None


def test_the_run_of_another_user_answers_404(client: TestClient, engine: Engine) -> None:
    run_id = seed_run(engine, BOB)
    response = client.get(f"/api/v1/runs/{run_id}", headers=bearer(ALICE))
    assert_problem(response, 404, "NOT_FOUND")


def test_an_admin_reads_any_run(client: TestClient, engine: Engine) -> None:
    run_id = seed_run(engine, BOB, steps=STEPS)
    response = client.get(f"/api/v1/runs/{run_id}", headers=bearer(ADMIN, "admin"))
    assert response.status_code == 200
    assert_matches(response.json(), "Run")


def test_an_unknown_role_is_not_admin(client: TestClient, engine: Engine) -> None:
    run_id = seed_run(engine, BOB)
    response = client.get(f"/api/v1/runs/{run_id}", headers=bearer(ALICE, "superuser"))
    assert_problem(response, 404, "NOT_FOUND")


def test_unknown_run_answers_404(client: TestClient, engine: Engine) -> None:
    response = client.get(f"/api/v1/runs/{uuid.uuid4()}", headers=bearer(ALICE))
    assert_problem(response, 404, "NOT_FOUND")


def test_run_id_must_be_a_uuid(client: TestClient, engine: Engine) -> None:
    response = client.get("/api/v1/runs/42", headers=bearer(ALICE))
    body = assert_problem(response, 422, "VALIDATION_FAILED")
    assert [error["location"] for error in body["errors"]] == ["path.runId"]


# OpenAPI ------------------------------------------------------------------------


def test_generated_openapi_declares_the_contract_operations(client: TestClient) -> None:
    spec = client.get("/openapi.json").json()
    assert spec["openapi"].startswith("3.1")
    operations = {
        (path, method): operation
        for path, item in spec["paths"].items()
        for method, operation in item.items()
    }
    list_runs = operations[("/api/v1/runs", "get")]
    get_run = operations[("/api/v1/runs/{runId}", "get")]
    assert list_runs["operationId"] == "listRuns"
    assert get_run["operationId"] == "getRun"
    assert {p["name"] for p in list_runs["parameters"]} == {
        "workflowId",
        "status",
        "mode",
        "limit",
        "cursor",
    }
    assert set(list_runs["responses"]) == {"200", "401", "422"}
    assert set(get_run["responses"]) == {"200", "401", "404", "422"}
    assert list_runs["security"] == [{"bearerAuth": []}]
    assert set(get_run["responses"]["404"]["content"]) == {"application/problem+json"}
    assert spec["components"]["securitySchemes"]["bearerAuth"]["scheme"] == "bearer"
