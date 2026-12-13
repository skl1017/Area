import uvicorn

from app.settings import Settings

if __name__ == "__main__":
    uvicorn.run(
        "app.main:app",
        host="0.0.0.0",  # noqa: S104
        port=Settings.from_env().port,
        log_config=None,
        # Open SSE streams never end by themselves: do not let them hold a shutdown.
        timeout_graceful_shutdown=5,
    )
