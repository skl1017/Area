"""GET /api/v1/runs, GET /api/v1/runs/{runId} and its SSE stream against a real run_db.

Every 200 body is validated against doc/api/v0/run.openapi.yaml."""

import asyncio
import base64
import contextlib
import json
import time
import uuid
from collections.abc import Iterator
from contextlib import asynccontextmanager
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
import yaml
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator
from sqlalchemy import Engine

from app import store
from app.events import parse
from app.live import RunChanges
from app.main import create_app
from app.middlewares.auth import JwksCache, TokenVerifier
from app.routes import runs
from app.settings import Settings
from tests import samples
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
    app.state.changes = RunChanges("unused")
    return TestClient(app, raise_server_exceptions=False)


@pytest.fixture
def live_client(sessions) -> Iterator[TestClient]:
    """A client whose app listens to run_changed, as in production."""
    app = create_app()

    async def jwks():
        return JWKS

    @asynccontextmanager
    async def lifespan(app):
        app.state.verifier = TokenVerifier(JwksCache(jwks), ISSUER, AUDIENCE)
        app.state.sessions = sessions
        app.state.changes = RunChanges(Settings.from_env().listen_url)
        listening = asyncio.create_task(app.state.changes.run())
        with app.state.changes.subscribe(uuid.uuid4()) as connected:
            await asyncio.wait_for(connected.wait(), 5)
        yield
        listening.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await listening

    app.router.lifespan_context = lifespan
    with TestClient(app, raise_server_exceptions=False) as client:
        yield client


def sse_events(response) -> Iterator[tuple[str, Any]]:
    """(event, decoded data) of each event of the stream, comments left out."""
    event, data = None, []
    for line in response.iter_lines():
        if line.startswith("event:"):
            event = line.removeprefix("event:").strip()
        elif line.startswith("data:"):
            data.append(line.removeprefix("data:").strip())
        elif not line and data:
            yield event, json.loads("\n".join(data))
            event, data = None, []


# Authentication ---------------------------------------------------------------


@pytest.mark.parametrize(
    "path",
    ["/api/v1/runs", f"/api/v1/runs/{uuid.uuid4()}", f"/api/v1/runs/{uuid.uuid4()}/events"],
)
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


# GET /runs/{runId}/events -------------------------------------------------------


def test_a_finished_run_streams_one_event_then_ends(client: TestClient, engine: Engine) -> None:
    run_id = seed_run(engine, ALICE, status="failed", steps=STEPS)

    with client.stream("GET", f"/api/v1/runs/{run_id}/events", headers=bearer(ALICE)) as response:
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("text/event-stream")
        assert response.headers["cache-control"] == "no-cache"
        events = list(sse_events(response))

    assert [event for event, _ in events] == ["run"]
    body = events[0][1]
    assert_matches(body, "Run")
    assert body == client.get(f"/api/v1/runs/{run_id}", headers=bearer(ALICE)).json()


def test_streams_each_change_until_the_run_finishes(
    live_client: TestClient, engine: Engine, sessions, monkeypatch
) -> None:
    # Far beyond the wait below: only the notification can wake the stream.
    monkeypatch.setattr(runs, "RESYNC_INTERVAL", 60.0)
    run_id = seed_run(engine, ALICE, status="running", workflow_id=uuid.UUID(samples.WORKFLOW_ID))
    finished = samples.run_finished(str(run_id), at=5, user_id=str(ALICE))

    async def finish() -> None:
        async with sessions.begin() as session:
            await store.apply(session, parse(json.dumps(finished).encode()))

    url = f"/api/v1/runs/{run_id}/events"
    with live_client.stream("GET", url, headers=bearer(ALICE)) as response:
        events = sse_events(response)
        _, first = next(events)
        assert first["status"] == "running"

        started = time.monotonic()
        asyncio.run(finish())
        _, last = next(events)
        assert time.monotonic() - started < 5
        assert next(events, None) is None

    assert_matches(last, "Run")
    assert last["status"] == "succeeded"


def test_a_late_step_event_is_streamed_after_the_run_finished(
    live_client: TestClient, engine: Engine, sessions, monkeypatch
) -> None:
    monkeypatch.setattr(runs, "RESYNC_INTERVAL", 60.0)
    run_id = seed_run(
        engine,
        ALICE,
        status="succeeded",
        workflow_id=uuid.UUID(samples.WORKFLOW_ID),
        steps=[
            {
                "node_id": "node_2",
                "node_type": "discord.send_message",
                "position": 2,
                "status": "running",
            }
        ],
    )
    completed = samples.step_completed(str(run_id), "node_2")

    async def complete() -> None:
        async with sessions.begin() as session:
            await store.apply(session, parse(json.dumps(completed).encode()))

    url = f"/api/v1/runs/{run_id}/events"
    with live_client.stream("GET", url, headers=bearer(ALICE)) as response:
        events = sse_events(response)
        _, first = next(events)
        assert first["steps"][0]["status"] == "running"

        asyncio.run(complete())
        _, last = next(events)
        assert next(events, None) is None

    assert last["steps"][0]["status"] == "succeeded"


def test_a_finished_run_with_a_stuck_step_ends_after_the_grace(
    client: TestClient, engine: Engine, monkeypatch
) -> None:
    monkeypatch.setattr(runs, "SETTLE_GRACE", 0.2)
    run_id = seed_run(
        engine,
        ALICE,
        status="failed",
        steps=[{"node_id": "trigger", "node_type": "t", "position": 0, "status": "running"}],
    )

    url = f"/api/v1/runs/{run_id}/events"
    with client.stream("GET", url, headers=bearer(ALICE)) as response:
        assert len(list(sse_events(response))) == 1


def test_an_admin_follows_any_run(client: TestClient, engine: Engine) -> None:
    run_id = seed_run(engine, BOB)
    url = f"/api/v1/runs/{run_id}/events"
    with client.stream("GET", url, headers=bearer(ADMIN, "admin")) as response:
        assert [body["id"] for _, body in sse_events(response)] == [str(run_id)]


def test_following_the_run_of_another_user_answers_404(client: TestClient, engine: Engine) -> None:
    run_id = seed_run(engine, BOB)
    response = client.get(f"/api/v1/runs/{run_id}/events", headers=bearer(ALICE))
    assert_problem(response, 404, "NOT_FOUND")


def test_following_an_unknown_run_answers_404(client: TestClient, engine: Engine) -> None:
    response = client.get(f"/api/v1/runs/{uuid.uuid4()}/events", headers=bearer(ALICE))
    assert_problem(response, 404, "NOT_FOUND")


def test_following_needs_a_uuid(client: TestClient, engine: Engine) -> None:
    response = client.get("/api/v1/runs/42/events", headers=bearer(ALICE))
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
    stream = operations[("/api/v1/runs/{runId}/events", "get")]
    assert stream["operationId"] == "streamRunEvents"
    assert set(stream["responses"]) == {"200", "401", "404", "422"}
    contract = SPEC["paths"]["/api/v1/runs/{runId}/events"]["get"]["responses"]["200"]
    assert stream["responses"]["200"]["content"] == contract["content"]
    assert set(stream["responses"]["404"]["content"]) == {"application/problem+json"}
    assert spec["components"]["securitySchemes"]["bearerAuth"]["scheme"] == "bearer"
