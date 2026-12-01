# Android APK build with Docker Compose

From this directory, build a debug APK with:

```sh
LOCAL_UID=$(id -u) LOCAL_GID=$(id -g) docker compose run --build --rm apk-builder
```

The first run downloads the Android SDK and Gradle dependencies and can take a while. Later runs reuse the Docker image and the `gradle-cache` volume.

The `app/` directory is bind-mounted into the container, so the APK is written to the host at:

```text
app/build/outputs/apk/debug/app-debug.apk
```

To run the local unit tests in the same container:

```sh
LOCAL_UID=$(id -u) LOCAL_GID=$(id -g) docker compose run --build --rm apk-builder ./gradlew --no-daemon testDebugUnitTest
```

The container uses Java 25, the Android 37 SDK platform, and Build-Tools 36 and 37. The Android SDK's preview repository is enabled because API 37 is currently distributed there. The SDK is writable by the build user in case Gradle needs additional SDK components. Local `local.properties` and generated build files are excluded from the Docker build context.
