# Builds the Android release APK, without Expo's cloud (EAS), and serves it.
# Build context: repository root (the API clients are generated from doc/api).
# The layer cache is what avoids useless builds: Gradle only runs again when
# frontend/mobile, frontend/shared, doc/api/v0 or the lockfile changed.
FROM node:24-bookworm-slim AS android
ARG ANDROID_CMDLINE_TOOLS_VERSION=13114758
ENV ANDROID_HOME=/opt/android-sdk \
    PATH=/opt/android-sdk/cmdline-tools/latest/bin:$PATH
RUN apt-get update \
    && apt-get install -y --no-install-recommends openjdk-17-jdk-headless ca-certificates curl unzip \
    && rm -rf /var/lib/apt/lists/*
RUN mkdir -p "$ANDROID_HOME/cmdline-tools" \
    && curl -fsSL "https://dl.google.com/android/repository/commandlinetools-linux-${ANDROID_CMDLINE_TOOLS_VERSION}_latest.zip" -o /tmp/tools.zip \
    && unzip -q /tmp/tools.zip -d /tmp/tools \
    && mv /tmp/tools/cmdline-tools "$ANDROID_HOME/cmdline-tools/latest" \
    && rm -rf /tmp/tools /tmp/tools.zip \
    && yes | sdkmanager --licenses >/dev/null
# Versions asked by React Native, Expo and AGP. Gradle downloads what is
# missing after an upgrade, but then on every build: update them here too.
RUN sdkmanager --install "platform-tools" "platforms;android-37.0" "build-tools;36.0.0" "build-tools;37.0.0" \
        "ndk;27.1.12297006" "cmake;3.22.1" >/dev/null

FROM android AS build
WORKDIR /repo/frontend
# npm workspace: one lockfile for every frontend package.
COPY frontend/package.json frontend/package-lock.json ./
COPY frontend/shared/package.json shared/
COPY frontend/mobile/package.json mobile/
# npm ci needs every workspace manifest; the web dependencies are not installed.
COPY frontend/web/package.json web/
RUN npm ci -w shared -w mobile
COPY doc/api/v0 /repo/doc/api/v0
COPY frontend/shared shared/
COPY frontend/mobile mobile/
# Default server address of the app; the user can change it in the settings.
ARG EXPO_PUBLIC_API_URL=
# One ABI: every recent phone is arm64-v8a. An x86_64 emulator needs x86_64.
ARG ANDROID_ABI=arm64-v8a
# CPUs given to Gradle and to the C++ compiler, so the build leaves the machine usable.
ARG BUILD_CPUS=6
ENV CI=1 NODE_ENV=production EXPO_NO_TELEMETRY=1 GRADLE_USER_HOME=/cache/gradle
RUN --mount=type=cache,id=area-gradle,target=/cache/gradle,sharing=locked \
    npm run generate -w mobile \
    && cd mobile \
    && npx expo prebuild --platform android --no-install --clean \
    && cd android \
    && taskset -c "0-$((BUILD_CPUS - 1))" ./gradlew assembleRelease --no-daemon --console=plain \
        --max-workers="$BUILD_CPUS" -PreactNativeArchitectures="$ANDROID_ABI" \
    && cp app/build/outputs/apk/release/app-release.apk /client.apk

FROM nginx:1.29-alpine
COPY frontend/mobile/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /client.apk /usr/share/nginx/html/client.apk
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s --retries=3 CMD wget -q --spider http://127.0.0.1/client.apk || exit 1
