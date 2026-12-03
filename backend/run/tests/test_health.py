from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.health import router


def test_live_answers_ok_without_dependencies() -> None:
    app = FastAPI()
    app.include_router(router)

    response = TestClient(app).get("/health/live")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
