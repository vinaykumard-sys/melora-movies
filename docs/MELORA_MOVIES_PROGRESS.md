# Melora Movies — Phase 1–7 Progress, Verification & Build Guide

**Repository path:** `c:\Users\Vinay\Downloads\Music\melora-movies`  
**Remote (`origin`):** `https://github.com/vinaykumard-sys/melora-movies.git`  
**Checked-out branch:** `main` (`138a9ad` — `feat: cinematic studio splash, living home, details transitions, and reel loaders (v2.9.3)`)  
**Other remote branch:** `origin/feat/production-readiness` (`a73b439` — merged into `main` at `fd8db67`; `main` is ahead with v2.9.3 UI/CI/website commits)  
**Working tree:** Clean prior to adding this report.

---

## 1. Platform & Module Map

| Module / Directory | Platform / Role | Package / App ID & Version | Key Files |
| --- | --- | --- | --- |
| `freedooom/` | **Android TV / Google TV** (D-pad 10-foot WebView UI + Java engine + ExoPlayer) | `com.melora.movies.tv` (manifest `package="com.freedooom.tv"`, `v2.9.3`, `versionCode=22`) | `AndroidManifest.xml`, `build.sh`, `dependencies.sh`, `src/*.java`, `assets/index.html`, `assets/site.js`, `res/drawable/*` |
| `freedooom-mobile/` | **Android Phone & Tablet** (Responsive touch WebView UI + PiP + Java engine + ExoPlayer) | `com.melora.movies` (manifest `package="com.freedooom.tv"`, `v2.9.3-mobile`, `versionCode=22`) | `AndroidManifest.xml`, `build.sh`, `dependencies.sh`, `src/*.java`, `assets/index.html`, `assets/site.js`, `res/mipmap-*/*`, `res/drawable/*` |
| `freedooom-desktop/` | **Desktop (macOS, Windows, Linux)** (Electron `45.7.0` shell + Java 21 engine + `mpv` + Lua OSD) | `com.melora.movies.desktop` (`v2.9.3` in `package.json`) | `package.json`, `electron/*.js`, `engine/src/com/freedooom/tv/*.java`, `engine/V9-ENGINE.sha256`, `mpv/freedooom.lua`, `ui/index.html`, `ui/desktop.js`, `ui/desktop.css`, `scripts/*` |
| `website/` | **Web Showcase & Telemetry Dashboard** (Static HTML/CSS/JS deployed to Vercel) | Static site (`outputDirectory: "website"` in root `vercel.json`) | `index.html`, `stats.html`, `app.js`, `styles.css`, `data/releases.json`, `assets/*`, `verify_website.py` |
| **Tizen / webOS** | **Not present** | — | `git grep -i 'tizen|webos'` returned 0 matches; no Tizen or webOS module exists. |
| `shared/` | **Cross-Device Sync Core & Tests** | — | `melora-sync-core.cjs`, `sync.test.cjs`, `sync_e2e.py` |
| `supabase/` | **Cloud Sync & Usage Telemetry Schema** | — | `README.md`, `schema.sql`, `migrations/001_user_sync.sql`, `migrations/002_usage_telemetry.sql` |
| `activity-server/` | **Neon Serverless Activity Ingest & Report Function** | — | `index.mjs`, `schema.sql` |
| `scripts/` | **Release & Log Inspection Scripts** | — | `release.sh`, `logs.sh` |
| `.github/workflows/` | **CI/CD Release Pipelines** | — | `release.yml` (Android APKs, Linux tarball, Windows `.exe`, macOS `.dmg`, `update.json`, `SHA256SUMS.txt`), `macos.yml` |
| `docs/` | **Documentation & Brand Assets** | — | `BETA-PLAN.md`, `RELEASING.md`, `assets/*`, `assets/brand/*` |

---

## 2. Build Scripts & CI/CD

- **Android TV (`freedooom/build.sh`)**: `aapt2` compile/link (with `--rename-manifest-package com.melora.movies.tv`, minSdk 26, targetSdk 34, Android SDK 35 build-tools), `javac --release 11`, `d8`, `zipalign`, `apksigner` -> `freedooom/build/melora-movies-tv.apk`.
- **Android Mobile (`freedooom-mobile/build.sh`)**: Same toolchain with `--rename-manifest-package com.melora.movies` -> `freedooom-mobile/build/melora-movies.apk`.
- **Desktop (`freedooom-desktop/package.json` & `scripts/`)**:
  - `npm run engine` (`scripts/engine.sh`) -> `freedooom-desktop/build/freedooom-engine.jar` (verified against `engine/V9-ENGINE.sha256`).
  - `npm run linux` (`scripts/linux.sh`) -> `freedooom-desktop/build/melora-desktop-linux.tar.gz`.
  - `npm run windows` (`scripts/windows.sh` + `scripts/build-win.js`) -> `dist/Melora-Setup.exe` & `dist/Melora-Portable.exe`.
  - `npm run mac` (`scripts/macos.sh` + `scripts/build-mac.js`) -> `dist/Melora-Movies-${arch}.dmg`.
- **GitHub Actions (`.github/workflows/release.yml`)**: Triggered on `v*` tags or `workflow_dispatch`; builds Android Mobile/TV APKs, Linux tarball, Windows NSIS/Portable EXEs, macOS DMGs, `SHA256SUMS.txt`, and `update.json`.

---

## 3. Brand Assets (Crowned M Logo) & Lagoon Occurrences

### Crowned M Logo & Melora Brand Asset Paths
- **Master brand kit (`docs/assets/brand/`)**:
  - `docs/assets/brand/melora-emblem.svg` (official Crowned M + play triangle + sweeping filmstrip arc)
  - `docs/assets/brand/melora-logo-horizontal.svg`
  - `docs/assets/brand/melora-logo-monochrome.svg`
  - `docs/assets/brand/melora-logo-red-on-black.svg`
  - `docs/assets/brand/melora-logo-full.png`
  - `docs/assets/brand/melora-splash.png`
  - `docs/assets/banner.svg`
- **Android TV (`freedooom/res/drawable/`)**: `icon.xml`, `banner.xml`, `splash_logo.png`
- **Android Mobile (`freedooom-mobile/res/`)**: `drawable/icon.xml`, `drawable/icon_fg.xml` (Crowned M + play symbol adaptive foreground), `drawable/ic_notification.xml`, `drawable/splash_logo.png`, `drawable/splash_screen.xml`, `mipmap-anydpi-v26/ic_launcher*.xml`, `mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher*.png`
- **Desktop (`freedooom-desktop/build-res/`)**: `icon.svg`, `icon.png`, `icon.ico`, `icon.icns`
- **Inline cinematic splash (`#melora-splash` SVG)**: `freedooom/assets/index.html`, `freedooom-mobile/assets/index.html`, `freedooom-desktop/ui/index.html`
- **Website (`website/assets/`)**: `banner.svg`, `melora-icon.png`, `melora-icon.webp`, `screenshot-{desktop,mobile,tv}-*.{png,webp}`

### Remaining `Lagoon` References (19 total across repo)
- **Intentional upstream attribution (keep per `AGENTS.md`)**: `AGENTS.md`, `README.md`, `docs/BETA-PLAN.md`, `freedooom-desktop/build-res/licenses/Third-party.txt`, `website/index.html`.
- **Legacy env/internal/fallback identifiers**:
  - `LAGOON_NO_ACTIVITY` fallback in `freedooom-desktop/electron/main.js`, `AGENTS.md`, `freedooom-desktop/tests/smoke.cjs`
  - `LAGOON_MOBILE_KEYSTORE` / `LAGOON_KEYSTORE_*` fallbacks in `freedooom-mobile/build.sh`
  - `lagoon-activity-` temp dir prefix in `freedooom-desktop/tests/desktop-unit.cjs`
  - `~/.config/lagoon/logs-key` in `scripts/logs.sh`
  - `-- Lagoon Movies activity log (Neon project "lagoon-logs")` in `activity-server/schema.sql`
  - `Freedooom/2.0.9 (Desktop movie library; https://github.com/lagoonitself/couchweb)` User-Agent in `freedooom-desktop/engine/src/com/freedooom/tv/MovieSources.java`
  - `lagoon(?:\s*movies)?` UA stripping regex in `freedooom-desktop/electron/web.js`

---

## 4. Architecture Summary (Data Sources, Player, Navigation, Tests, Configs)

- **Data Sources & Providers**:
  - `catalog.json` (bundled catalog + artwork under `assets/art/` or `ui/art/`), `providers.json` (aggregator/site list for WebView/WebProbe fallback), `backends.json` (direct/Stremio/VegaPlay/Archive backends: `PlavioHD`, `HdHub`, `NuviBox`, `VegaPlay`, `Archive`), `direct.json`.
  - Java resolution & anti-slop pipeline: `MovieSources.java`, `BackendResolver.java`, `StreamBackend.java`, `StreamSniffer.java`, `MediaIdentity.java`, `ProviderHealth.java`, `ParallelRangeFetcher.java`, `RecommendationEngine.java`, `CatalogRecommender.java`.
- **Player**:
  - **Android TV & Mobile**: Hardware ExoPlayer (`NativePlayer.java`), `PlayerControls.java`, `ParallelRangeDataSource.java`, `StripPrefixDataSource.java`, `DeviceAudioDecoders.java`, `AutoStreamPicker.java`, Picture-in-Picture (Mobile).
  - **Desktop**: `electron/player.js` + `MpvPlayer.java` + `mpv/freedooom.lua` OSD + `StreamProxy.java` local range proxy.
- **Navigation & UI**:
  - Web UIs (`freedooom/assets/index.html`, `freedooom-mobile/assets/index.html`, `freedooom-desktop/ui/index.html` + `desktop.js`/`desktop.css`), `TvUi.java` WebView bridge, `SitePointer.java` (TV 60fps D-pad pointer), `MainActivity.java`.
  - OTA updates: `AppUpdater.java` (TV/Mobile) and `electron/updater.js` (Desktop), reading `https://github.com/vinaykumard-sys/melora-movies/releases/latest/download/update.json` with SHA-256 verification.
- **Tests**:
  - **Android TV (`freedooom/tests/run.sh`)**: Java checks (`Checks`, `ActivityChecks`, `RankingChecks`, `LiveSources`, `Providers`, `ProviderAudit`, `StrictPlayback`, `PlaybackWatch`) + Python/Playwright (`providers.py`, `navigation.py`, `site.py`).
  - **Android Mobile (`freedooom-mobile/tests/run.sh`)**: Java checks (`Checks`, `ActivityChecks`, `RankingChecks`, `LiveSources`, `Providers`, `PlaybackWatch`) + Python/Playwright (`providers.py`, `navigation.py`, `site.py`, `mobile_preview.py`).
  - **Desktop (`freedooom-desktop/tests/`)**: `desktop-unit.cjs`, `ProxyChecks.java`, `smoke.cjs`.
  - **Shared & Website**: `shared/sync.test.cjs`, `shared/sync_e2e.py`, `website/verify_website.py`.
- **Credentials & Configs**:
  - `.env.example` documents `MELORA_SUPABASE_URL`, `MELORA_SUPABASE_ANON_KEY`, `MELORA_MOBILE_KEYSTORE`, `MELORA_TV_KEYSTORE`, `CSC_LINK`, `CSC_KEY_PASSWORD`.
  - No private keystores, `.env`, or secret keys are committed to git.
  - Public Supabase URL (`https://shayisuhjkpuulmouxju.supabase.co`) and publishable anon key (`sb_publishable_R4EYgtfRm5tNoGb61YdDng_JDTUTejW`) are embedded in TV/Mobile/Desktop `index.html`, `website/app.js`, `website/stats.html`, and `shared/sync_e2e.py`.
  - Neon activity ingest endpoint (`https://br-billowing-shadow-bivbmzpu-ingest.compute.c-5.ap-southeast-1.aws.neon.tech/v1/events`) is embedded in `ActivityLog.java` (TV/Mobile) and `electron/activity.js`; `scripts/logs.sh` reads `/v1/report` using local `~/.config/lagoon/logs-key`.

---

## 5. Feature Inventory

### Already Implemented
- **Cross-platform playback apps**: Android TV (`freedooom/`), Android Mobile (`freedooom-mobile/`), and Electron + Java 21 + `mpv` Desktop (`freedooom-desktop/`).
- **Parallel range streaming & stream verification**: `ParallelRangeFetcher`, `StreamSniffer`, `MediaIdentity`, `ProviderHealth`, `DeviceAudioDecoders`.
- **On-device ML discovery & anti-slop**: `RecommendationEngine`, `CatalogRecommender` (MMR diversification, hidden gems, fresh picks, shuffle picks).
- **MELORA MOVIES branding & Crowned M identity**: SVG/PNG/ICO/ICNS icons, adaptive Android icons, Leanback banner, `#melora-splash` animated intro, and website assets.
- **In-app OTA auto-updater**: `AppUpdater.java` and `electron/updater.js` with HTTPS allowlist and SHA-256 verification against GitHub Releases `update.json`.
- **Cloud Sync (Supabase)**: Client sync logic in TV/Mobile/Desktop `index.html`, `shared/melora-sync-core.cjs`, `supabase/migrations/001_user_sync.sql` (Continue Watching, Watch History, My List with tombstones, TV 6-char pairing codes).
- **Opt-in Activity Log & Website Telemetry**: `ActivityLog.java`, `electron/activity.js`, `activity-server/index.mjs`, `supabase/migrations/002_usage_telemetry.sql`, `website/stats.html`.
- **Marketing & Download Website**: `website/` with Vercel config (`vercel.json`), one-click device downloads, and `verify_website.py`.
- **Automated CI Release Pipeline**: `.github/workflows/release.yml` building Android APKs, Linux tarball, Windows EXEs, and macOS DMGs.

### Partially Implemented
- **Legacy `freedooom` / `lagoon` internal remnants**: Intentional compatibility IDs (`com.freedooom.tv` Java package, `freedooom://` deep link, `V9-ENGINE.sha256`) are preserved per `AGENTS.md`, while a few non-compat references remain (`MovieSources.java` User-Agent `Freedooom/2.0.9 ... lagoonitself/couchweb`, `LAGOON_*` env fallbacks, `~/.config/lagoon/logs-key` in `scripts/logs.sh`).
- **Website `releases.json` vs live GitHub Releases**: Static fallback `website/data/releases.json` alongside dynamic GitHub Release links.
- **Release signing in CI**: Conditional on `MELORA_KEYSTORE_B64` (Android) and `CSC_LINK`/`CSC_KEY_PASSWORD` (Windows/macOS); falls back to debug/ad-hoc signing if secrets are absent.

### Missing
- **Tizen / webOS TV app**: No Tizen or webOS module, packaging, or build scripts exist in the repository.
- **Unified root test runner**: Each module has its own test script (`freedooom/tests/run.sh`, `freedooom-mobile/tests/run.sh`, `freedooom-desktop/tests/*`, `shared/sync.test.cjs`, `website/verify_website.py`) rather than a single root command.

### Dependent on External Services
- **GitHub Releases (`vinaykumard-sys/melora-movies`)**: Hosts downloadable binaries, `update.json`, and `SHA256SUMS.txt` for OTA updates and website download buttons.
- **Supabase (`shayisuhjkpuulmouxju.supabase.co`)**: Cloud Sync (`melora_user_state`, `melora_pair_codes`) and anonymous usage telemetry (`melora_app_pings`, `melora_download_events`).
- **Neon Serverless (`*.neon.tech/v1/events`, `/v1/report`)**: Activity & crash telemetry ingest and reporting (`activity-server/`).
- **Vercel**: Hosts `website/` static showcase and `/stats`.
- **Third-party media backends & aggregators** (`backends.json`, `providers.json`): External stream resolution and metadata availability.

---

## 6. Phase 2–7 Implementation Summary

### Shared Cinema Core (`shared/melora-cinema-core.cjs` & `shared/cinema.test.cjs`)
- Zero-dependency UMD/CommonJS+Browser module (`MeloraCinemaCore` / `module.exports`) copied identically to `freedooom/assets/melora-cinema-core.js`, `freedooom-mobile/assets/melora-cinema-core.js`, and `freedooom-desktop/ui/melora-cinema-core.js` (SHA-256: `4570F10EF6DD8B39F74A118F975C7176D94865BB9A3A647C772550C9D71CE0DC`).
- Provides:
  - **Design Tokens (`MELORA_DESIGN_TOKENS`, `resolveMotionTokens`)**: Near-black (`#09090B`), charcoal (`#141418`), crimson (`#E50914`), silver (`#E4E4E7`), plus standard and reduced-motion timings.
  - **Editorial Collections (`buildEditorialCollections`)**: Builds `friday-night-thrillers`, `indian-cinema-across-languages`, `90-minute-escapes`, `mind-bending-stories`, and `director-spotlights` from real catalog items while skipping empty collections.
  - **Mood Cinema (`MOOD_DEFINITIONS`, `recommendByMood`, `refreshMoodPicks`)**: 8 moods with runtime/language/genre/type/source filters, transparent `reasons`, `matchScore`, and `relaxHints`.
  - **Ask MELORA (`parseAskMeloraQuery`, `executeAskMelora`)**: Deterministic query parser (runtime, languages/aliases, genre include/exclude, year/decade, similar-to, director, `unwatchedOnly`) with editable `filterState`.
  - **Mystery Premiere (`pickMysteryPremiere`)**: Avoids watched/dismissed IDs; supports preferred languages, max age rating, and deterministic seed.
  - **Personal Film Journal (`createFilmJournal`)**: Local CRUD, ratings, notes, timestamps, and JSON export/import.
  - **Household Profiles (`createHouseholdStore`, `filterCatalogForProfile`)**: Child age filtering, adult PIN lock, single-user migration, export, and delete.
  - **Movie Night Match (`createMovieNightSession`)**: Pass-and-play and room voting with sealed internal ballots (never exposes individual votes).
  - **Pocket Remote & Watch Handoff (`createPocketPairingCode`, `validatePocketPairingCode`, `buildWatchHandoffPayload`, `validateWatchHandoffPayload`, `resolveWatchHandoffConflict`)**: Short-lived pairing codes and strict payload allowlist (`titleId`, optional `episodeId`, `positionMs`, `updatedAt`, optional `sourceDeviceId`) that rejects raw stream URLs, tokens, or auth headers.

### Android TV (`freedooom/assets/*`)
- Updated `freedooom/assets/index.html` and added `freedooom/assets/melora-cinema-core.js`.
- 10-foot D-pad-first UI with MELORA design tokens, preserved `#melora-splash` and crowned M logo, Cinema Night Mode, non-auto-rotating interactive Cinematic Stage hero, Continue Watching progress + Manage row remove, Editorial Collections rails + detail view, Personalized Discovery hide/`Less like this`, 800ms debounced D-pad-focus Cinema Preview (stops on move/background/play), Mood Cinema, Ask MELORA, Mystery Premiere, Smart Subtitle Studio, Playback Health, Spoiler-Free Recap, Credits Companion, Personal Film Journal, Saved Watch Queue, Household Profiles (child filter + adult PIN pad), Movie Night TV host room, Pocket Remote pairing & revocation, and Watch Handoff.

### Android Mobile (`freedooom-mobile/assets/*`)
- Updated `freedooom-mobile/assets/index.html` and added `freedooom-mobile/assets/melora-cinema-core.js`.
- Portrait-first touch UI with MELORA design tokens, preserved `#melora-splash` and crowned M logo, reduced-motion support, Compact Cinematic Stage hero with explicit Preview button, Continue Watching progress + remove-from-row, Editorial Collections, Personalized Discovery hide/`Fewer like this`, Mood Cinema, Ask MELORA, Mystery Premiere, Cinema Night Mode, Smart Subtitle Studio, Playback Health, Spoiler-Free Recap, Credits Companion, Personal Film Journal, Saved Watch Queue with reorder, Household Profiles, Movie Night pass-and-play sealed voting, MELORA Pocket Remote controller, and Watch Handoff.

### Desktop (`freedooom-desktop/ui/*`)
- Updated `freedooom-desktop/ui/index.html`, `freedooom-desktop/ui/desktop.css`, and added `freedooom-desktop/ui/melora-cinema-core.js` + `freedooom-desktop/ui/melora-desktop-features.js`.
- Non-auto-rotating Cinematic Stage hero, Continue Watching remove-from-row + progress bar, Editorial Collections, Personalized Discovery hide/reduce-similar controls, 800ms hover/focus Cinema Preview, Mood Cinema, Ask MELORA, Mystery Premiere, Cinema Night Mode, Smart Subtitle Studio, Playback Health, Spoiler-Free Recap, Credits Companion, Personal Film Journal, Saved Watch Queue, Household Profiles, Movie Night Match, and Watch Handoff.

### Samsung Tizen TV (`melora-tizen/*`)
- Created isolated Tizen TV 6.0+ web app in `melora-tizen/`: `config.xml` (`tv-samsung`, `hwkey-event="enable"`), `icon.png`, `index.html`, `styles.css` (`5vw`/`4.2vh` overscan safe margins), `app.js` (Tizen remote keycodes including `10009` Back and media keys, spatial D-pad navigation, HTML5 `<video>` / `webapis.avplay` compatibility lab), and `docs/TIZEN_SETUP.md`.

---

## 7. Phase 7 Independent Verification Results

- **Shared unit tests (`node --test shared/*.test.cjs`)**: **PASS** (11 passed, 0 failed: 10 tests in `shared/cinema.test.cjs` + `shared/sync.test.cjs`).
- **JS syntax checks (`node --check`)**: **PASS** (exit 0) on `melora-tizen/app.js`, `freedooom-desktop/ui/{desktop.js,melora-cinema-core.js,melora-desktop-features.js,site.js}`, `freedooom/assets/{melora-cinema-core.js,site.js}`, and `freedooom-mobile/assets/{melora-cinema-core.js,site.js}`.
- **HTML inline `<script>` checks (`vm.Script` + `node --check`)**: **PASS** on `freedooom/assets/index.html` (3056 lines), `freedooom-mobile/assets/index.html` (3282 lines), and `freedooom-desktop/ui/index.html` (2344 lines). (`melora-tizen/index.html` has no inline `<script>` blocks.)
- **Tizen manifest (`melora-tizen/config.xml`)**: **PASS** (`xml.etree.ElementTree.parse` -> `{http://www.w3.org/ns/widgets}widget`, 14 children).
- **Shared core parity**: **PASS** — SHA-256 `4570F10EF6DD8B39F74A118F975C7176D94865BB9A3A647C772550C9D71CE0DC` matches across `shared/melora-cinema-core.cjs`, `freedooom/assets/melora-cinema-core.js`, `freedooom-mobile/assets/melora-cinema-core.js`, and `freedooom-desktop/ui/melora-cinema-core.js`.
- **Leftover `lagoon` branding in UI files**: **PASS** — 0 matches across `freedooom/assets/*`, `freedooom-mobile/assets/*`, `freedooom-desktop/ui/*`, and `melora-tizen/*` (`*.html,*.js,*.cjs,*.css,*.xml,*.json`).
- **Handoff / QR payload security**: **PASS** — TV, Mobile, and Desktop all route handoff creation/validation through `buildWatchHandoffPayload` / `validateWatchHandoffPayload` (strict allowlist; no raw stream URLs, tokens, or auth headers).

---

## 8. Build Instructions & Local Toolchain Blockers

### Local Toolchain Status (Checked on Windows Host)
- **Available**: `node` (`C:\Program Files\nodejs\node.exe`), `npm` (`C:\Program Files\nodejs\npm.ps1`), `java`/`javac` (`JDK 17.0.21.21-hotspot`), `python` (`Python 3.12`).
- **Not installed locally**: `gradle`, Android SDK (`ANDROID_HOME`/`ANDROID_SDK_ROOT`/`adb`/`aapt2`/`d8`/`apksigner`), Tizen Studio CLI (`tizen`/`sdb`/`TIZEN_HOME`), and JDK 21 (required by `freedooom-desktop` engine).

### Platform Build Commands
- **Android TV APK** (requires Linux/macOS/WSL + Android SDK 35 build-tools + JDK 11+):
  ```bash
  cd freedooom && ./build.sh
  ```
- **Android Mobile APK** (requires Linux/macOS/WSL + Android SDK 35 build-tools + JDK 11+):
  ```bash
  cd freedooom-mobile && ./build.sh
  ```
- **Desktop** (requires JDK 21 for engine + `npm install` in `freedooom-desktop/`):
  ```bash
  cd freedooom-desktop
  npm run engine
  npm run windows   # or: npm run linux / npm run mac
  ```
- **Samsung Tizen `.wgt`** (requires Tizen Studio CLI + Samsung Author/Distributor certificates with TV DUID):
  ```bash
  tizen package -t wgt -s <certificate-profile> -- melora-tizen
  sdb connect <TV_IP>:26101
  tizen install -n melora-tizen.wgt -t <TV_DUID>
  ```
- **CI/CD**: `.github/workflows/release.yml` builds Android APKs, Linux tarball, Windows `.exe`, and macOS `.dmg` on `v*` tags or `workflow_dispatch`.

### Remaining Blockers
1. **Android APK & Desktop native builds**: Cannot compile APKs or Desktop Java 21 engine locally on this host without Android SDK (`aapt2`/`d8`/`apksigner`) and JDK 21.
2. **Samsung Tizen `.wgt` signing & hardware verification**: Requires Tizen Studio CLI, Samsung Developer DUID certificates, and a physical Samsung Tizen 6.0+ TV on LAN for `webapis.avplay` and remote keycode (`10009` / media keys) verification.
3. **Browser/Playwright & on-device UI runtime tests**: Only syntax, unit tests, and static checks were executed locally; interactive UI flows require Android/Electron/Tizen runtime or Playwright execution.
4. **Cloud AI Edge Function Deployment**: `supabase/functions/ask-melora/index.ts` requires deployment to Supabase and `GEMINI_API_KEY` set in Supabase Edge Function secrets for optional LLM-enhanced Ask MELORA responses (deterministic local fallback works without it).

---

## 9. Unified Display, 3D Experience & AI Repair (Post-Phase 7 Audit & Fix)

### Root Causes Identified
1. **AI / Recommendation Contract Mismatches**:
   - Desktop (`freedooom-desktop/ui/melora-desktop-features.js`) and TV (`freedooom/assets/index.html`) read `res.items`, `f.maxRuntimeMin` / `currentState.maxRuntimeMinutes`, `f.genres`, `filters.language` (string), `h.key`, and unwrapped `pickMysteryPremiere` results instead of `res.results`, `res.picks`, `res.item`, `f.runtime.maxMin`, `f.includeGenres`, `filters.languages[]`, `f.year`, and `h.filterKey`. TV Credits Companion also passed `dirs[0]` without `'by '` to `openAskMelora`.
   - `parseAskMeloraQuery` failed on `90-min` / `under two hours`, treated `anime` only as `Japanese` without `type: 'series'` / `Animation`, and lacked multi-turn follow-up state.
   - All three UIs searched only bundled `catalogPool()` instead of `CatalogRecommender`'s live multi-provider pool (movies, series, anime).
2. **Provider / Internal Source Leaks**:
   - TV, Mobile, and Desktop UIs exposed a `'Providers'` navigation tab/sheet and `directory(p)` FMHY browser (`site.host`, `FMHY directory · Manual browse`), and TV Playback Health exposed `Preferred source` and `Providers indexed`.
   - Java `MainActivity.java` (TV/Mobile) and `DesktopController.java` prepended `s.siteName + " · "` in stream choice lists and `"No direct native stream found on " + siteName + "."` in error dialogs.

### Files Modified / Added
- **Shared Core & Edge Function**: `shared/melora-cinema-core.cjs` (`normalizeTitleForDisplay`, `deduplicateUnifiedCatalog`, multi-turn `createAskMeloraConversation` / `sendAskMeloraTurn`, `RENDER_QUALITY_LEVELS`, `detectDefaultRenderQuality`), `shared/cinema.test.cjs`, `supabase/functions/ask-melora/index.ts`.
- **Java Engines**: `freedooom/src/MainActivity.java`, `freedooom-mobile/src/MainActivity.java`, `freedooom-desktop/engine/src/com/freedooom/tv/DesktopController.java` (clean `"Source " + idx + " · " + s.displayBadge(...)` labels, generic stream error, and `/catalog/pool` endpoint).
- **Platform UIs**:
  - TV: `freedooom/assets/index.html`, `freedooom/assets/melora-cinema-core.js`
  - Mobile: `freedooom-mobile/assets/index.html`, `freedooom-mobile/assets/melora-cinema-core.js`
  - Desktop: `freedooom-desktop/ui/index.html`, `freedooom-desktop/ui/desktop.css`, `freedooom-desktop/ui/melora-desktop-features.js`, `freedooom-desktop/ui/melora-cinema-core.js`
  - Tizen: `melora-tizen/index.html`, `melora-tizen/styles.css`, `melora-tizen/app.js`

### Final Cross-Platform Verification Outputs
- **`node --test shared/*.test.cjs`**: exit `0` — `tests 14`, `pass 14`, `fail 0` (`13` tests in `shared/cinema.test.cjs` + `shared/sync.test.cjs`, `duration_ms 197.2569`).
- **`node --check` (JS files)**: exit `0` on `melora-tizen/app.js`, `freedooom-desktop/ui/{desktop.js,melora-cinema-core.js,melora-desktop-features.js,site.js}`, `freedooom/assets/{melora-cinema-core.js,site.js}`, `freedooom-mobile/assets/{melora-cinema-core.js,site.js}`.
- **HTML inline `<script>` (`vm.Script` + `node --check`)**: `OK: freedooom/assets/index.html inline script #1 (3132 lines)`, `OK: freedooom-mobile/assets/index.html inline script #1 (3420 lines)`, `OK: freedooom-desktop/ui/index.html inline script #1 (2312 lines)`, `INFO: melora-tizen/index.html no inline <script> blocks`.
- **Tizen manifest (`melora-tizen/config.xml`)**: `XML OK: {http://www.w3.org/ns/widgets}widget 14 children`.
- **SHA-256 parity (`melora-cinema-core`)**: all 4 copies (`shared/melora-cinema-core.cjs`, `freedooom/assets/melora-cinema-core.js`, `freedooom-mobile/assets/melora-cinema-core.js`, `freedooom-desktop/ui/melora-cinema-core.js`) match `6432896C7359E9952316B49CB3B71824F56D215D197F2DC951E8D74720FC7716`.
- **Provider / branding leak grep**:
  - TV/Mobile/Desktop/Tizen UI files (`*.html,*.js,*.cjs,*.css,*.xml,*.json`) for `lagoon|FMHY directory|Preferred source|Providers indexed`: `0 matches`.
  - `MainActivity.java` (TV/Mobile) & `DesktopController.java` for `s.siteName|No direct native stream found on`: `0 matches`.
