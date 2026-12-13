# syntax=docker/dockerfile:1
# Build context: backend/ (the Worker imports ../shared-node and
# ../serviceauth); what is sent is limited by Dockerfile.dockerignore.
FROM golang:1.27-alpine AS build
ENV GOWORK=off CGO_ENABLED=0
WORKDIR /src/worker
COPY shared-node/go.mod /src/shared-node/
COPY serviceauth/go.mod serviceauth/go.sum /src/serviceauth/
COPY worker/go.mod worker/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY shared-node /src/shared-node
COPY serviceauth /src/serviceauth
COPY worker ./
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    go build -trimpath -ldflags "-s -w" -o /out/worker ./cmd/worker

FROM alpine:3.22
RUN adduser -D -u 10001 app
COPY --from=build /out/worker /usr/local/bin/worker
USER app
EXPOSE 8080
ENTRYPOINT ["worker"]
