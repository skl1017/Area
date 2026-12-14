#!/bin/sh
# Generates the native Android project from app.json, then builds the release APK.
set -eu
npx expo prebuild --platform android --no-install --clean
cd android
./gradlew assembleRelease --no-daemon -PreactNativeArchitectures="${ABI:-arm64-v8a}"
cp app/build/outputs/apk/release/app-release.apk /out/client.apk
chown "${LOCAL_UID:-1000}:${LOCAL_GID:-1000}" /out/client.apk
ls -l /out/client.apk
