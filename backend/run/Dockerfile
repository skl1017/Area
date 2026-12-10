FROM ghcr.io/astral-sh/uv:python3.14-bookworm-slim AS base
ENV UV_LINK_MODE=copy UV_COMPILE_BYTECODE=1 UV_PROJECT_ENVIRONMENT=/opt/venv
WORKDIR /app
COPY pyproject.toml uv.lock ./

FROM base AS lint
RUN uv sync --frozen --only-group dev
COPY app ./app
COPY tests ./tests
COPY scripts ./scripts
RUN /opt/venv/bin/ruff check . && /opt/venv/bin/ruff format --check .

FROM base AS deps
RUN uv sync --frozen --no-dev

FROM python:3.14-slim AS runtime
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PATH=/opt/venv/bin:$PATH
RUN useradd --system --uid 10001 --no-create-home app
COPY --from=deps /opt/venv /opt/venv
WORKDIR /app
COPY app ./app
# Migration step: docker-entrypoint.sh runs `alembic upgrade head` before CMD.
COPY alembic.ini docker-entrypoint.sh ./
USER app
ENV PORT=8080
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD ["python", "-c", "import os,urllib.request as u; u.urlopen('http://localhost:%s/health/live' % os.environ.get('PORT','8080'), timeout=2)"]
ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["python", "-m", "app"]
