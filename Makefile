# AREA monorepo: lint, format and run the stack.
# Every toolchain runs in Docker: nothing but Docker is needed locally.

UID := $(shell id -u)
GID := $(shell id -g)
AS_USER := -u $(UID):$(GID) -e HOME=/tmp

GOLANGCI := golangci/golangci-lint:v2.15.0
GO_IMAGE := golang:1.27-alpine
GO_MODULES := shared-node hook worker

UV_IMAGE := ghcr.io/astral-sh/uv:python3.14-bookworm-slim
WEB_DIR := frontend/web

.PHONY: help lint lint-go lint-ts lint-rust lint-python lint-ruby lint-web \
	test test-go test-ts test-rust test-python test-ruby test-web build-web \
	fmt fmt-go fmt-ts fmt-rust fmt-python fmt-ruby fmt-web \
	up dev down ps logs

help:
	@echo "make lint | lint-{go,ts,rust,python,ruby,web}   check lint + format"
	@echo "make test | test-{go,ts,rust,python,ruby,web} run the test suites"
	@echo "make fmt  | fmt-{go,ts,rust,python,ruby,web}    rewrite files in place"
	@echo "make build-web                                 build the web client"
	@echo "make up | dev | down | ps | logs               docker compose stack"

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

# The web client is owned by frontend/web (PR #230): skipped until it exists.
lint-web:
	@if [ -f $(WEB_DIR)/package.json ]; then \
		docker run --rm $(AS_USER) -v $(CURDIR)/$(WEB_DIR):/app -w /app node:24-alpine \
			sh -c 'npm ci --no-audit --no-fund && npm run lint && npm run format:check'; \
	else echo "==> $(WEB_DIR) absent, lint-web skipped"; fi

## Tests ----------------------------------------------------------------------

test: test-go test-ts test-rust test-python test-ruby test-web

test-go:
	@for m in $(GO_MODULES); do \
		echo "==> go test backend/$$m"; \
		docker run --rm $(AS_USER) -e GOCACHE=/tmp/gocache -e GOMODCACHE=/tmp/gomod -e GOFLAGS=-mod=readonly \
			-v $(CURDIR)/backend:/src -w /src/$$m $(GO_IMAGE) \
			go test ./... \
			|| exit 1; \
	done

test-ts:
	docker build --target test --progress=plain backend/authentification

test-rust:
	docker build --target test --progress=plain backend/connector

test-python:
	docker build --target test --progress=plain backend/run

test-ruby:
	docker build --target test --progress=plain backend/workflow

# The web client generates its API client from doc/api/v0 before testing and
# building, so the whole repository is mounted.
test-web:
	@if [ -f $(WEB_DIR)/package.json ]; then \
		docker run --rm $(AS_USER) -v $(CURDIR):/repo -w /repo/$(WEB_DIR) node:24-alpine \
			sh -c 'npm ci --no-audit --no-fund && npm test'; \
	else echo "==> $(WEB_DIR) absent, test-web skipped"; fi

build-web:
	@if [ -f $(WEB_DIR)/package.json ]; then \
		docker run --rm $(AS_USER) -v $(CURDIR):/repo -w /repo/$(WEB_DIR) node:24-alpine \
			sh -c 'npm ci --no-audit --no-fund && npm run build'; \
	else echo "==> $(WEB_DIR) absent, build-web skipped"; fi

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
		sh -c 'rustup component add rustfmt && cargo fmt && chown -R $$(stat -c %u:%g /app) /app/src'

fmt-python:
	docker run --rm $(AS_USER) -e UV_CACHE_DIR=/tmp/uv -e UV_LINK_MODE=copy -e UV_PROJECT_ENVIRONMENT=/tmp/venv \
		-v $(CURDIR)/backend/run:/app -w /app $(UV_IMAGE) \
		sh -c 'uv run --frozen ruff check --fix . && uv run --frozen ruff format .'

fmt-ruby:
	docker build -q --target dev -t area-workflow-dev backend/workflow
	docker run --rm $(AS_USER) -v $(CURDIR)/backend/workflow:/app -w /app area-workflow-dev bundle exec rubocop -A

fmt-web:
	@if [ -f $(WEB_DIR)/package.json ]; then \
		docker run --rm $(AS_USER) -v $(CURDIR)/$(WEB_DIR):/app -w /app node:24-alpine \
			sh -c 'npm ci --no-audit --no-fund && npm run format'; \
	else echo "==> $(WEB_DIR) absent, fmt-web skipped"; fi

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
