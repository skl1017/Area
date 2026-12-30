# syntax=docker/dockerfile:1
# Build context: backend/ (hook imports ../serviceauth).
FROM golang:1.27-alpine AS build
ENV GOWORK=off CGO_ENABLED=0
WORKDIR /src/hook
COPY serviceauth/go.mod serviceauth/go.sum /src/serviceauth/
COPY hook/go.mod hook/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY serviceauth /src/serviceauth
COPY hook ./
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    go build -trimpath -ldflags "-s -w" -o /out/hook ./cmd/hook

FROM alpine:3.22
RUN adduser -D -H -u 10001 app
COPY --from=build /out/hook /usr/local/bin/hook
USER app
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/hook"]