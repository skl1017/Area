FROM golang:1.25 AS build
ARG SERVICE
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -o /app ./${SERVICE}

FROM gcr.io/distroless/static-debian12
COPY --from=build /app /app
ENV GIN_MODE=release
ENTRYPOINT ["/app"]
