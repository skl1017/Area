# Shared base: Ruby with the toolchain needed to build native gems (pg).
FROM ruby:3.4-slim AS base
ENV BUNDLE_PATH=/usr/local/bundle
WORKDIR /app
RUN apt-get update -qq \
    && apt-get install -y --no-install-recommends build-essential libpq-dev libyaml-dev pkg-config \
    && rm -rf /var/lib/apt/lists/*

# Development gems (rubocop). Used by `make fmt` and as the base of the lint stage.
FROM base AS dev
COPY Gemfile Gemfile.lock ./
RUN bundle install

# docker build --target lint: fails on any RuboCop offense (style and layout).
FROM dev AS lint
COPY . .
RUN bundle exec rubocop

# docker build --target test: runs the minitest suite. The URLs are only read
# at boot; no test connects to PostgreSQL or RabbitMQ.
FROM dev AS test
ENV RAILS_ENV=test \
    DATABASE_URL=postgres://test:test@localhost:5432/workflow_test \
    AMQP_URL=amqp://guest:guest@localhost:5672
COPY . .
RUN bin/rails test

# Production gems only.
FROM base AS build
ENV BUNDLE_DEPLOYMENT=1 BUNDLE_WITHOUT=development:test
COPY Gemfile Gemfile.lock ./
RUN bundle install && rm -rf "${BUNDLE_PATH}"/ruby/*/cache
COPY . .

# Runtime image.
FROM ruby:3.4-slim AS runtime
ENV RAILS_ENV=production \
    BUNDLE_PATH=/usr/local/bundle \
    BUNDLE_DEPLOYMENT=1 \
    BUNDLE_WITHOUT=development:test \
    PORT=8080
RUN apt-get update -qq \
    && apt-get install -y --no-install-recommends libpq5 \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 1000 app \
    && useradd --system --uid 1000 --gid app --create-home app
WORKDIR /app
COPY --from=build /usr/local/bundle /usr/local/bundle
COPY --from=build --chown=app:app /app /app
RUN mkdir -p tmp log && chown app:app tmp log
USER app
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=5 \
    CMD ["ruby", "-rnet/http", "-e", "exit(Net::HTTP.get_response(URI(\"http://localhost:#{ENV.fetch('PORT', '8080')}/health/ready\")).is_a?(Net::HTTPSuccess) ? 0 : 1)"]
CMD ["bundle", "exec", "puma", "-C", "config/puma.rb"]
