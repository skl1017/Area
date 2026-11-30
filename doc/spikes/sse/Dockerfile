# syntax=docker/dockerfile:1
# Une seule image pour api + worker (+ loadgen) : on choisit le binaire via `command`.
FROM rust:1-slim-bookworm AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY src ./src
COPY static ./static
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target \
    cargo build --release --bins && \
    mkdir /out && cp target/release/api target/release/worker target/release/loadgen /out/

# distroless/cc : glibc + libgcc, pas de shell -> image ~30 Mo, démarrage minimal.
FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build /out/ /app/
USER nonroot
ENTRYPOINT []
CMD ["/app/api"]
