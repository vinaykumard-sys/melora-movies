<p align="center">
  <img src="docs/assets/banner.svg" alt="MELORA MOVIES — Cinema &amp; Movie Discovery Platform" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/vinaykumard-sys/melora-movies/releases/latest">
    <img src="https://img.shields.io/github/v/release/vinaykumard-sys/melora-movies?color=E50914&label=Latest%20Release&style=for-the-badge" alt="Latest Release" />
  </a>
  <img src="https://img.shields.io/badge/Android%20TV-4K%20HDR-18181B?style=for-the-badge&logo=android&logoColor=E50914" alt="Android TV" />
  <img src="https://img.shields.io/badge/Android%20Mobile-Touch%20UI-18181B?style=for-the-badge&logo=android&logoColor=E50914" alt="Android Mobile" />
  <img src="https://img.shields.io/badge/Desktop-macOS%2C%20Windows%20%26%20Linux-18181B?style=for-the-badge&logo=electron&logoColor=E50914" alt="Desktop" />
</p>

<p align="center">
  <b>MELORA MOVIES</b> is a premium cinema and movie discovery experience built for smooth playback, intelligent discovery and an immersive viewing experience.<br/>
  Built for <b>Android TV</b>, <b>Android Mobile</b>, <b>macOS</b>, <b>Windows</b>, and <b>Linux</b> — featuring instant browsing, parallel range streaming, on-device ML discovery, and hardware-accelerated playback.
</p>

---

## Downloads — [Latest Release](https://github.com/vinaykumard-sys/melora-movies/releases/latest)

| Platform | Package | Notes |
| --- | --- | --- |
| **Android TV / Google TV** | [**`melora-movies-tv.apk`**](https://github.com/vinaykumard-sys/melora-movies/releases/latest/download/melora-movies-tv.apk) | D-pad first, 4K UI, hardware ExoPlayer, Leanback banner, in-app OTA updates |
| **Android Phone & Tablet** | [**`melora-movies.apk`**](https://github.com/vinaykumard-sys/melora-movies/releases/latest/download/melora-movies.apk) | Portrait, landscape & tablet responsive touch UI, PiP, in-app OTA updates |
| **macOS (Apple Silicon / arm64)** | [**`Melora-Movies-arm64.dmg`**](https://github.com/vinaykumard-sys/melora-movies/releases/latest/download/Melora-Movies-arm64.dmg) | Native Apple Silicon DMG — bundles Temurin JRE 21 + `mpv` (MoltenVK/Metal), in-app OTA updates |
| **Windows 10 / 11 (x64)** | [**`Melora-Setup.exe`**](https://github.com/vinaykumard-sys/melora-movies/releases/latest/download/Melora-Setup.exe) | One-click installer — bundles Java 21 runtime + `mpv`, in-app OTA updates |
| **Windows 10 / 11 Portable** | [**`Melora-Portable.exe`**](https://github.com/vinaykumard-sys/melora-movies/releases/latest/download/Melora-Portable.exe) | Run directly from anywhere without installing, self-updating |
| **Linux Desktop (x64)** | [**`melora-desktop-linux.tar.gz`**](https://github.com/vinaykumard-sys/melora-movies/releases/latest/download/melora-desktop-linux.tar.gz) | Includes one-command `./install.sh` + desktop entry, in-app OTA updates |
| **Update Feed & Checksums** | [**`update.json`**](https://github.com/vinaykumard-sys/melora-movies/releases/latest/download/update.json) · [**`SHA256SUMS.txt`**](https://github.com/vinaykumard-sys/melora-movies/releases/latest/download/SHA256SUMS.txt) | Signed OTA update manifest & SHA-256 verification hashes |

---

## How to Install

### Android TV / Google TV / Fire TV

1. Open the **Google Play Store** (or Amazon Appstore) on your TV and install **Downloader by AFTVnews** (or **Send Files to TV**).
2. Download [**`melora-movies-tv.apk`**](https://github.com/vinaykumard-sys/melora-movies/releases/latest/download/melora-movies-tv.apk) (or send it from your phone to your TV) and open the APK to trigger Android's **Install** prompt.
3. *(First time only)* If Android asks for permission, click **Settings** → turn on **Allow from this source** → press **Back** → click **Install**.
4. Open **Melora Movies** from your TV Apps row.

### Android Phone & Tablet

1. Tap [**`melora-movies.apk`**](https://github.com/vinaykumard-sys/melora-movies/releases/latest/download/melora-movies.apk) on your phone to download.
2. Open the downloaded file from your notifications or Files app.
3. *(First time only)* Allow **Install unknown apps** for your browser/Files app, then tap **Install**.

### macOS (Apple Silicon)

1. Download and open [**`Melora-Movies-arm64.dmg`**](https://github.com/vinaykumard-sys/melora-movies/releases/latest/download/Melora-Movies-arm64.dmg).
2. Drag **Melora Movies.app** into **Applications**.
3. *(First time only — ad-hoc signed build)* Right-click **Melora Movies.app** → **Open**, or run:

```bash
xattr -dr com.apple.quarantine "/Applications/Melora Movies.app"
```

Everything (Java 21 runtime + `mpv` with MoltenVK/Metal and VideoToolbox hardware decoding) is bundled — no extra setup needed.

### Windows 10 / 11

- **Recommended (Installer):** Download and run [**`Melora-Setup.exe`**](https://github.com/vinaykumard-sys/melora-movies/releases/latest/download/Melora-Setup.exe). *(If Windows SmartScreen appears, click **More info** → **Run anyway**.)* Everything (Java 21 + `mpv`) is bundled — no extra setup needed.
- **Portable (No Install):** Download and double-click [**`Melora-Portable.exe`**](https://github.com/vinaykumard-sys/melora-movies/releases/latest/download/Melora-Portable.exe) from anywhere.

### Linux Desktop

Make sure `electron`, `java` (21+), and `mpv` are installed, then run:

```bash
curl -fL https://github.com/vinaykumard-sys/melora-movies/releases/latest/download/melora-desktop-linux.tar.gz -o /tmp/melora-linux.tar.gz
tar -xzf /tmp/melora-linux.tar.gz -C /tmp
bash /tmp/melora-desktop-linux/install.sh
```

Launch **Melora Movies** from your application menu or run `melora-movies` in a terminal.

### Automatic Over-the-Air (OTA) Updates

Once installed, you never need to repeat the manual install steps:
- Whenever a new version is released, an **Update now** button appears automatically at the top of Melora Movies (and anytime under **My Melora Movies → Check for updates**).
- Click **Update now** — Melora Movies downloads the new version, verifies its SHA-256 checksum, and installs it directly on your TV, phone, Mac, Windows PC, or Linux desktop while keeping your watch history and **My list**.

---

## Screenshots

<table>
  <tr>
    <td width="67%" valign="top">
      <p align="center"><b>Android TV &amp; Desktop — Home</b></p>
      <img src="docs/assets/screenshot-tv-home.png" alt="Melora Movies TV and Desktop Home" width="100%" />
      <br/><br/>
      <p align="center"><b>Exploratory Detail View — More Like This, Fresh Picks &amp; Hidden Gems</b></p>
      <img src="docs/assets/screenshot-tv-detail.png" alt="Melora Movies Detail Page with Fresh Picks and Hidden Gems" width="100%" />
    </td>
    <td width="33%" valign="top">
      <p align="center"><b>Android Mobile</b></p>
      <img src="docs/assets/screenshot-mobile-home.png" alt="Melora Movies Mobile Home" width="100%" />
    </td>
  </tr>
</table>

---

## Highlights & Engineering

- **Parallel Range Streaming (`ParallelRangeFetcher`)** — Splits large progressive streams into adaptive concurrent HTTP range workers (up to 8–24 workers on desktop, tuned for Android TV & mobile memory) with cached head slices and instant seek recovery.
- **On-Device ML Discovery & Anti-Slop Engine (`RecommendationEngine` + `CatalogRecommender`)**
  - Trains locally on your watch history, saved **My list**, language preferences, cast/director affinity, and thumbs-down signals — **zero tracking or cloud accounts**.
  - **MMR diversification** + session impression tracking ensures **More like this** never repeats the same list twice.
  - Dedicated **Hidden gems to explore** rails, **Fresh picks** button on every title, and **Shuffle picks** in category views.
  - Automatic anti-slop gate filters out unrated placeholders, future unreleased entries, and broken metadata.
- **Honest 4K & Wrong-Film Guards (`StreamSniffer` + `MediaIdentity`)**
  - Verifies actual container dimensions, runtime match (rejects wrong films before playback starts), and decodable device audio tracks (rejects unplayable DTS/Atmos tracks when a playable Hindi/Telugu/Tamil/English track exists).
- **Native Hardware Playback on Every Device**
  - **Android TV & Mobile:** Hardware-accelerated ExoPlayer (`NativePlayer`) with custom remote/touch OSD, preferred audio language auto-selection, and Picture-in-Picture.
  - **macOS, Windows & Linux Desktop:** Electron shell + Java 21 G1GC local engine + dedicated `mpv` playback window with custom Lua OSD (`mpv/freedooom.lua`), pipelined JSON IPC, GPU-composited rail scrolling, and passive compositor wheel input.

---

## Activity Log (Testing)

While testing, the app can optionally send playback events, errors, and crashes along with the device model and app version to the configured diagnostics endpoint. The app asks on first launch, sends nothing before you consent, and has a toggle under **Profile → Activity log**. Stream addresses, names, and accounts are never sent.

## Repository Structure

```text
melora-movies/
├── freedooom/           # Android TV app (Java + ExoPlayer + 4K D-pad WebView UI)
├── freedooom-mobile/    # Android Mobile & Tablet app (Touch UI + PiP + ExoPlayer)
├── freedooom-desktop/   # macOS, Windows & Linux Desktop app (Electron + Java 21 Engine + mpv)
└── docs/assets/         # README banner & screenshots
```

---

## Build, Test & Deploy from Source

### Prerequisites
- **JDK 21** (Eclipse Temurin 21 recommended)
- **Android SDK** (`aapt2`, `d8`, `zipalign`, `apksigner` for APK builds)
- **Node.js 22+ & `mpv`** (for Desktop development)
- **Python 3 + `uv` / Playwright** (for automated UI test suites)

### Quick Commands

```bash
# Android TV — run full Java + Playwright (960p/720p/1080p/4K) test suite & build APK
bash freedooom/tests/run.sh
bash freedooom/build.sh
# -> freedooom/build/melora-movies-tv.apk

# Install directly onto an Android TV over Wi-Fi ADB
adb connect <TV_IP>:5555
adb -s <TV_IP>:5555 install -r freedooom/build/melora-movies-tv.apk

# Android Mobile — run full Java + Playwright (phone/landscape/tablet) suite & build APK
bash freedooom-mobile/tests/run.sh
bash freedooom-mobile/build.sh
# -> freedooom-mobile/build/melora-movies.apk

# Desktop (macOS, Linux & Windows) — build Java engine, run smoke test, or package installers
cd freedooom-desktop
npm ci
npm run engine
npm start
# npm run mac       # builds dist/Melora-Movies-arm64.dmg (macOS)
# npm run windows   # builds dist/Melora-Setup.exe & dist/Melora-Portable.exe
# npm run linux     # builds build/melora-desktop-linux.tar.gz
```

---

## Attribution & Open-Source Acknowledgments

- **Upstream Foundation:** **MELORA MOVIES** is built upon the open-source **Lagoon Movies** architecture created by **Anil** ([`@lagoonitself`](https://github.com/lagoonitself)) at [`lagoonitself/lagoon-movies`](https://github.com/lagoonitself/lagoon-movies).
- **Third-Party Components:**
  - **AndroidX Media3 / ExoPlayer** — hardware-accelerated Android media playback
  - **mpv** & **FFmpeg** — desktop media playback and demuxing/decoding (see `freedooom-desktop/build-res/licenses/` for GPL-2.0, GPL-3.0, and third-party notices)
  - **Electron** — cross-platform desktop application shell
  - **Eclipse Temurin JDK 21** — bundled Java runtime for the local streaming and discovery engine
