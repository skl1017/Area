FROM lukemathwalker/cargo-chef:latest-rust-1-alpine AS chef
RUN apk add --no-cache musl-dev
WORKDIR /app

FROM chef AS planner
COPY . .
RUN cargo chef prepare --recipe-path recipe.json

FROM chef AS deps
COPY --from=planner /app/recipe.json recipe.json
RUN cargo chef cook --release --locked --recipe-path recipe.json

FROM deps AS lint
RUN rustup component add rustfmt clippy
COPY . .
RUN cargo fmt --check && cargo clippy --all-targets --locked --features test-support -- -D warnings

FROM deps AS test
COPY . .
RUN cargo test --locked --features test-support

FROM deps AS build
COPY . .
RUN cargo build --release --locked

FROM alpine:3.22
RUN adduser -D -u 10001 app
COPY --from=build /app/target/release/connector /usr/local/bin/connector
USER app
EXPOSE 8080
ENTRYPOINT ["connector"]
