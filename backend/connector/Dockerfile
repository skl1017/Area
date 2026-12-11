FROM rust:1-alpine AS base
RUN apk add --no-cache musl-dev
WORKDIR /app

FROM base AS deps
COPY Cargo.toml Cargo.lock ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs \
    && cargo build --release --locked && rm -rf src

FROM deps AS lint
RUN rustup component add rustfmt clippy
COPY rustfmt.toml ./
COPY src ./src
COPY migrations ./migrations
RUN cargo fmt --check && cargo clippy --all-targets --locked -- -D warnings

FROM deps AS test
COPY src ./src
COPY migrations ./migrations
RUN cargo test --locked

FROM deps AS build
COPY src ./src
COPY migrations ./migrations
RUN touch src/main.rs && cargo build --release --locked

FROM alpine:3.22
RUN adduser -D -u 10001 app
COPY --from=build /app/target/release/connector /usr/local/bin/connector
USER app
EXPOSE 8080
ENTRYPOINT ["connector"]
