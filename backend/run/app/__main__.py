import uvicorn

from app.settings import Settings

if __name__ == "__main__":
    uvicorn.run("app.main:app", host="0.0.0.0", port=Settings.from_env().port, log_config=None)  # noqa: S104
