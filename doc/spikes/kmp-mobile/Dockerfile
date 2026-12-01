FROM eclipse-temurin:25-jdk-noble

ARG ANDROID_CMDLINE_TOOLS_VERSION=13114758
ARG BUILD_UID=1000
ARG BUILD_GID=1000

ENV ANDROID_HOME=/opt/android-sdk \
    ANDROID_SDK_ROOT=/opt/android-sdk \
    HOME=/home/android \
    GRADLE_USER_HOME=/home/android/.gradle \
    PATH=/opt/android-sdk/cmdline-tools/latest/bin:/opt/android-sdk/platform-tools:$PATH

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl unzip \
    && rm -rf /var/lib/apt/lists/*

RUN mkdir -p "${ANDROID_HOME}/cmdline-tools" \
    && curl -fsSL "https://dl.google.com/android/repository/commandlinetools-linux-${ANDROID_CMDLINE_TOOLS_VERSION}_latest.zip" -o /tmp/android-command-line-tools.zip \
    && unzip -q /tmp/android-command-line-tools.zip -d /tmp/android-command-line-tools \
    && mv /tmp/android-command-line-tools/cmdline-tools "${ANDROID_HOME}/cmdline-tools/latest" \
    && rm -rf /tmp/android-command-line-tools /tmp/android-command-line-tools.zip \
    && yes | sdkmanager --licenses >/dev/null \
    && sdkmanager --channel=3 --install "platform-tools" "platforms;android-37.0" "build-tools;36.0.0" "build-tools;37.0.0"

RUN mkdir -p /workspace /home/android/.gradle \
    && chown -R "${BUILD_UID}:${BUILD_GID}" "${ANDROID_HOME}" /workspace /home/android

WORKDIR /workspace
COPY --chown=${BUILD_UID}:${BUILD_GID} . .

USER ${BUILD_UID}:${BUILD_GID}

CMD ["./gradlew", "--no-daemon", "assembleDebug"]
