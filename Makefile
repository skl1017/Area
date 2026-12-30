# AREA monorepo: lint, format and run the stack.
# Every toolchain runs in Docker: nothing but Docker is needed locally.

UID := $(shell id -u)
GID := $(shell id -g)
AS_USER := -u $(UID):$(GID) -e HOME=/tmp

GOLANGCI := golangci/golangci-lint:v2.15.0
GO_IMAGE := golang:1.27-alpine
GO_MODULES := shared-node serviceauth hook worker

UV_IMAGE := ghcr.io/astral-sh/uv:python3.14-bookworm-slim
# npm workspace of the clients: @area/shared, web and mobile, one lockfile.
FRONTEND_DIR := frontend

.PHONY: help test-go test-python test-rust lint lint-go lint-ts lint-rust lint-python lint-ruby lint-web \
	fmt fmt-go fmt-ts fmt-rust fmt-python fmt-ruby fmt-web \
	up dev down ps logs migration-run simulate-run

help:
	@echo "make lint | lint-{go,ts,rust,python,ruby,web}   check lint + format (web: shared, web, mobile)"
	@echo "make fmt  | fmt-{go,ts,rust,python,ruby,web}    rewrite files in place"
	@echo "make test-go                                   run the Go tests"
	@echo "make test-python                               run the run-service tests on a throwaway PostgreSQL"
	@echo "make test-rust                                 run the connector tests on a throwaway PostgreSQL"
	@echo "make up | dev | down | ps | logs               docker compose stack"
	@echo "make migration-run m=\"add foo\"              autogenerate a run-service migration"
	@echo "make simulate-run [shuffle=1] [user=UUID] [delay=S]  publish a simulated run, show it in run_db"

## Test ------------------------------------------------------------------------

test-go:
	@for m in $(GO_MODULES); do \
		echo "==> go test backend/$$m"; \
		docker run --rm $(AS_USER) -e GOCACHE=/tmp/gocache \
			-v $(CURDIR)/backend:/src -w /src/$$m $(GO_IMAGE) \
			go test ./... \
			|| exit 1; \
	done

# connector tests against a throwaway PostgreSQL 17. Integration tests read
# CONNECTOR_TEST_DATABASE_URL and migrate the schema themselves.
test-rust:
	@HOST_UID=$(UID) HOST_GID=$(GID) docker compose -p area-connector-test \
		-f backend/connector/docker-compose.test.yml \
		up --abort-on-container-exit --exit-code-from tests; \
	status=$$?; \
	docker compose -p area-connector-test \
		-f backend/connector/docker-compose.test.yml down --volumes >/dev/null; \
	exit $$status

# run-service tests against a throwaway PostgreSQL 17, migrated up, down and up again.
# The repository is mounted whole: the tests read doc/api/v0/run.openapi.yaml.
test-python:
	@net=area-run-test-$$$$; pg=$$net-pg; \
	trap 'docker rm -f $$pg >/dev/null 2>&1; docker network rm $$net >/dev/null 2>&1' EXIT; \
	docker network create $$net >/dev/null && \
	docker run -d --name $$pg --network $$net -e POSTGRES_PASSWORD=test -e POSTGRES_DB=run_db \
		postgres:17-alpine >/dev/null && \
	tries=0; until docker exec $$pg pg_isready -h 127.0.0.1 -U postgres -d run_db >/dev/null 2>&1; do \
		tries=$$((tries + 1)); [ $$tries -lt 60 ] || { echo "PostgreSQL not ready after 60 s" >&2; exit 1; }; \
		sleep 1; \
	done && \
	docker run --rm $(AS_USER) --network $$net -e UV_CACHE_DIR=/tmp/uv -e UV_LINK_MODE=copy \
		-e UV_PROJECT_ENVIRONMENT=/tmp/venv -e DATABASE_URL=postgres://postgres:test@$$pg:5432/run_db \
		-v $(CURDIR):/repo -w /repo/backend/run $(UV_IMAGE) \
		sh -c 'uv run --frozen alembic upgrade head && uv run --frozen alembic downgrade base \
			&& uv run --frozen alembic upgrade head && uv run --frozen pytest -p no:cacheprovider'

## Lint (format checked too) ---------------------------------------------------

lint: lint-go lint-ts lint-rust lint-python lint-ruby lint-web

lint-go:
	@for m in $(GO_MODULES); do \
		echo "==> golangci-lint backend/$$m"; \
		docker run --rm $(AS_USER) -e GOCACHE=/tmp/gocache -e GOLANGCI_LINT_CACHE=/tmp/glc \
			-v $(CURDIR)/backend:/src -w /src/$$m $(GOLANGCI) \
			sh -c 'golangci-lint run --config ../.golangci.yml ./... && golangci-lint fmt --config ../.golangci.yml --diff' \
			|| exit 1; \
	done

lint-ts:
	docker build --target lint --progress=plain backend/authentification

lint-rust:
	docker build --target lint --progress=plain backend/connector

lint-python:
	docker build --target lint --progress=plain backend/run

lint-ruby:
	docker build --target lint --progress=plain backend/workflow

# The clients (shared, web, mobile) form the frontend/ npm workspace: installed from its root.
lint-web:
	@if [ -f $(FRONTEND_DIR)/package.json ]; then \
		docker run --rm $(AS_USER) -v $(CURDIR)/$(FRONTEND_DIR):/app -w /app node:24-alpine \
			sh -c 'npm ci --no-audit --no-fund && npm run lint && npm run format:check'; \
	else echo "==> $(FRONTEND_DIR) absent, lint-web skipped"; fi

## Format (rewrite in place) ---------------------------------------------------

fmt: fmt-go fmt-ts fmt-rust fmt-python fmt-ruby fmt-web

fmt-go:
	@for m in $(GO_MODULES); do \
		docker run --rm $(AS_USER) -e GOCACHE=/tmp/gocache -e GOLANGCI_LINT_CACHE=/tmp/glc \
			-v $(CURDIR)/backend:/src -w /src/$$m $(GOLANGCI) \
			golangci-lint fmt --config ../.golangci.yml || exit 1; \
	done

fmt-ts:
	docker run --rm $(AS_USER) -v $(CURDIR)/backend/authentification:/app -w /app node:24-alpine \
		sh -c 'cd /tmp && npm i --silent --no-audit --no-fund prettier@3.10.2 && cd /app && /tmp/node_modules/.bin/prettier --write .'

# rustfmt is installed with rustup (root only), then ownership is given back.
fmt-rust:
	docker run --rm -v $(CURDIR)/backend/connector:/app -w /app rust:1-alpine \
		sh -c 'rustup component add rustfmt && cargo fmt && chown -R $$(stat -c %u:%g /app) /app/src /app/tests'

fmt-python:
	docker run --rm $(AS_USER) -e UV_CACHE_DIR=/tmp/uv -e UV_LINK_MODE=copy -e UV_PROJECT_ENVIRONMENT=/tmp/venv \
		-v $(CURDIR)/backend/run:/app -w /app $(UV_IMAGE) \
		sh -c 'uv run --frozen ruff check --fix . && uv run --frozen ruff format .'

fmt-ruby:
	docker build -q --target dev -t area-workflow-dev backend/workflow
	docker run --rm $(AS_USER) -v $(CURDIR)/backend/workflow:/app -w /app area-workflow-dev bundle exec rubocop -A

fmt-web:
	@if [ -f $(FRONTEND_DIR)/package.json ]; then \
		docker run --rm $(AS_USER) -v $(CURDIR)/$(FRONTEND_DIR):/app -w /app node:24-alpine \
			sh -c 'npm ci --no-audit --no-fund && npm run format'; \
	else echo "==> $(FRONTEND_DIR) absent, fmt-web skipped"; fi

## Stack -----------------------------------------------------------------------

up:
	docker compose up --build -d --wait

dev:
	docker compose -f docker-compose.yml -f backend/docker-compose.override.yml up --build -d --wait

down:
	docker compose down

ps:
	docker compose ps

logs:
	docker compose logs -f

## Migrations --------------------------------------------------------------------

# Autogenerates a run-service migration from app/models against the local run_db
# (stack up: make dev). Runs in the run image, whose entrypoint first upgrades run_db
# to head. Then formats it: ruff format before check, since generated lines are too
# long until ruff wraps them.
migration-run:
	@test -n "$(m)" || { echo 'usage: make migration-run m="add foo"'; exit 1; }
	docker compose run --rm --no-deps -u $(UID):$(GID) -v $(CURDIR)/backend/run:/app run \
		alembic revision --autogenerate -m "$(m)"
	docker run --rm $(AS_USER) -e UV_CACHE_DIR=/tmp/uv -e UV_LINK_MODE=copy -e UV_PROJECT_ENVIRONMENT=/tmp/venv \
		-v $(CURDIR)/backend/run:/app -w /app $(UV_IMAGE) \
		sh -c 'uv run --frozen ruff format app/migrations && uv run --frozen ruff check --fix app/migrations'

## Simulation -------------------------------------------------------------------

# Publishes the run.* events of a simulated run (backend/run/scripts/simulate_run.py)
# on the running stack, then shows what run-service persisted. shuffle=1 sends the
# step events first, so they go through q.retry.5s. user=<uuid> gives the run to that
# user (the `sub` of their access token), to read it through GET /api/v1/runs.
simulate-run:
	@run_id=$$(docker compose run --rm --no-deps -T \
		-v $(CURDIR)/backend/run/scripts:/app/scripts:ro -v $(CURDIR)/backend/run/tests:/app/tests:ro \
		run python -m scripts.simulate_run $(if $(shuffle),--shuffle) $(if $(user),--user-id $(user)) $(if $(delay),--delay $(delay)) | tail -n 1) && \
	echo "run $$run_id" && sleep $(if $(shuffle),8,2) && \
	docker compose exec -T postgres psql -U postgres -d run_db \
		-c "SELECT status, mode, created_at, started_at, finished_at FROM runs WHERE id = '$$run_id'" \
		-c "SELECT position, node_id, status, attempt, items_out FROM run_steps WHERE run_id = '$$run_id' ORDER BY position"
