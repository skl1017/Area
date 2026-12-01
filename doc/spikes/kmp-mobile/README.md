# Compilation d'un APK Android avec Docker Compose

Depuis ce répertoire, compilez un APK de débogage avec :

```sh
LOCAL_UID=$(id -u) LOCAL_GID=$(id -g) docker compose run --build --rm apk-builder
```

La première exécution télécharge le SDK Android et les dépendances Gradle, et peut prendre un certain temps. Les exécutions suivantes réutilisent l'image Docker et le volume `gradle-cache`.

Le répertoire `app/` est monté en bind mount dans le conteneur, de sorte que l'APK est écrit sur l'hôte à l'emplacement suivant :

```text
app/build/outputs/apk/debug/app-debug.apk
```

Pour exécuter les tests unitaires locaux dans le même conteneur :

```sh
LOCAL_UID=$(id -u) LOCAL_GID=$(id -g) docker compose run --build --rm apk-builder ./gradlew --no-daemon testDebugUnitTest
```

Le conteneur utilise Java 25, la plateforme SDK Android 37, ainsi que les Build-Tools 36 et 37. Le dépôt de préversions du SDK Android est activé, car l'API 37 y est actuellement distribuée. Le SDK est accessible en écriture pour l'utilisateur de compilation, au cas où Gradle aurait besoin de composants SDK supplémentaires. Le fichier local `local.properties` et les fichiers de compilation générés sont exclus du contexte de build Docker.
