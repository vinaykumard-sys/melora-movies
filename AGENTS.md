# Project Rules & Verification Guide

## MELORA MOVIES Branding & Attribution Rules
- User-facing UI, launcher labels, window titles, documentation, and OTA feeds must use **MELORA MOVIES** (`Melora Movies`) and `https://github.com/vinaykumard-sys/melora-movies`.
- Preserve internal compatibility identifiers where required (e.g., `com.freedooom.tv` Java package, `freedooom://` / `https://freedooom.local/` bridges, `V9-ENGINE.sha256`).
- Preserve proper upstream attribution for the Lagoon Movies foundation by Anil (`lagoonitself`) and third-party open-source licenses in `README.md` and `freedooom-desktop/build-res/licenses/`.

## Verification & Build Commands (Melora Movies)
- **Android TV tests**: `bash freedooom/tests/run.sh`
- **Android Mobile tests**: `bash freedooom-mobile/tests/run.sh`
- **Android TV APK build**: `bash freedooom/build.sh` -> `freedooom/build/melora-movies-tv.apk`
- **Android Mobile APK build**: `bash freedooom-mobile/build.sh` -> `freedooom-mobile/build/melora-movies.apk`
- **Desktop engine hash + build**:
  - `(cd freedooom-desktop/engine/src/com/freedooom/tv && sha256sum StreamBackend.java BackendResolver.java StreamSniffer.java ParallelRangeFetcher.java MediaIdentity.java ProviderHealth.java MovieSources.java MiniJson.java RecommendationEngine.java CatalogRecommender.java > ../../../../V9-ENGINE.sha256)`
  - `bash freedooom-desktop/scripts/engine.sh` -> `freedooom-desktop/build/freedooom-engine.jar`
- **Desktop proxy checks**: `javac -cp freedooom-desktop/build/freedooom-engine.jar -d /tmp/fd-proxy-check freedooom-desktop/tests/ProxyChecks.java && java -ea -cp /tmp/fd-proxy-check:freedooom-desktop/build/freedooom-engine.jar com.freedooom.tv.ProxyChecks`
- **Desktop macOS DMG build (on macOS)**: `(cd freedooom-desktop && npm run mac)` -> `freedooom-desktop/dist/Melora-Movies-<arch>.dmg`
- **Desktop unit checks**: `node freedooom-desktop/tests/desktop-unit.cjs`

## Activity Log
- Every app reports plays, failures and crashes to the configured endpoint in `activity-server/`. Android: `ActivityLog.java` + `Log.java` (use this `Log`, never `android.util.Log`; keep the TV and mobile copies identical). Desktop: `electron/activity.js`, fed by `DesktopMain.activity(...)`.
- Read it with `scripts/logs.sh` (`plays`, `problems`, `servers`, `devices`, `play ID`, `tail CODE`, `name CODE "Who"`). Start there when someone reports a problem.
- A new failure path must call `ActivityLog.problem(...)` / `DesktopMain.activity("error", ...)`. Never log full stream URLs.
- Set `LAGOON_NO_ACTIVITY=1` for desktop test runs.
