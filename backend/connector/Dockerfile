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
RUN cargo fmt --check && cargo clippy --all-targets --locked -- -D warnings

# docker build --target test: runs the cargo test suite. Dependencies are
# compiled in the test profile first, in their own cached layer.
FROM base AS test
COPY Cargo.toml Cargo.lock ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs \
    && cargo test --locked --no-run && rm -rf src
COPY src ./src
RUN touch src/main.rs && cargo test --locked

FROM deps AS build
COPY src ./src
RUN touch src/main.rs && cargo build --release --locked

FROM alpine:3.22
RUN adduser -D -u 10001 app
COPY --from=build /app/target/release/connector /usr/local/bin/connector
USER app
EXPOSE 8080
ENTRYPOINT ["connector"]
