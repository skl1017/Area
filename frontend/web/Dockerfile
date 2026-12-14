# Build context: repository root (the app is generated from doc/api).
FROM node:24-alpine AS build
WORKDIR /repo/frontend
# npm workspace: one lockfile for every frontend package.
COPY frontend/package.json frontend/package-lock.json ./
COPY frontend/shared/package.json shared/
COPY frontend/web/package.json web/
# npm ci needs every workspace manifest; the mobile dependencies are not installed.
COPY frontend/mobile/package.json mobile/
RUN npm ci -w shared -w web
COPY doc/api /repo/doc/api
COPY frontend/shared shared/
COPY frontend/web web/
# Empty: the API is reached on the same origin, through the gateway.
ARG VITE_API_URL=
RUN npm run build -w web

FROM nginx:1.29-alpine
COPY frontend/web/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/frontend/web/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s --retries=3 CMD wget -q --spider http://127.0.0.1/ || exit 1
