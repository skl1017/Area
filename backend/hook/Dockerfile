FROM golang:1.27-alpine AS build
WORKDIR /src
ENV CGO_ENABLED=0 GOWORK=off
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY . .
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    go build -trimpath -ldflags "-s -w" -o /out/hook ./cmd/hook

FROM alpine:3.22
RUN adduser -D -H -u 10001 app
COPY --from=build /out/hook /usr/local/bin/hook
USER app
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/hook"]
