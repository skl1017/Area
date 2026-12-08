import uvicorn

from app.logging import setup_logging
from app.migrate import migrate
from app.settings import Settings

if __name__ == "__main__":
    setup_logging()
    settings = Settings.from_env()
    migrate(settings)
    uvicorn.run("app.main:app", host="0.0.0.0", port=settings.port, log_config=None)  # noqa: S104
