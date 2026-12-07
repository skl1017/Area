# Build context: repository root (the app is generated from doc/api).
FROM node:24-alpine AS build
WORKDIR /repo/frontend/web
COPY frontend/web/package.json frontend/web/package-lock.json ./
RUN npm ci
COPY doc/api /repo/doc/api
COPY frontend/web ./
# Empty: the API is reached on the same origin, through nginx.
ARG VITE_API_URL=
RUN npm run build

FROM nginx:1.29-alpine
COPY frontend/web/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /repo/frontend/web/dist /usr/share/nginx/html
# Where nginx forwards /api, /about.json and /.well-known (the Traefik gateway).
ENV API_UPSTREAM=http://gateway:80
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s --retries=3 CMD wget -q --spider http://127.0.0.1/ || exit 1
