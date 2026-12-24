# Melora Movies for macOS, Windows, and Linux

Desktop build **2.7.0**.

MELORA MOVIES is a premium cinema and movie discovery experience built for smooth playback, intelligent discovery and an immersive viewing experience.

## Install

On macOS (Apple Silicon), open `Melora-Movies-arm64.dmg` and drag **Melora Movies.app** to **Applications**. It bundles Temurin JRE 21 and `mpv` (MoltenVK/Metal). Because the build is ad-hoc signed, right-click **Melora Movies.app** → **Open** on first launch (or run `xattr -dr com.apple.quarantine "/Applications/Melora Movies.app"`).

On Windows 10 or 11 x64, open `Melora-Setup.exe`. The installer adds Melora Movies to Start and the desktop for your user account. It includes Java and mpv. A separate `Melora-Portable.exe` can be opened without installing. Either edition saves progress and preferences in your Windows profile. A network connection is required for online content.

These builds are unsigned. If Microsoft Defender SmartScreen displays “Windows protected your PC”, verify that you trust the file and its source before choosing **More info** and **Run anyway**. A managed PC may block unsigned software.

## Controls

Move the pointer over a row to reveal paging arrows. Click a poster for details. The upper-right close button or Esc returns to the previous view. In the player, move the pointer to reveal the timeline and menus. Drag the timeline to seek.

| Key | Player action |
| --- | --- |
| Space | Pause or resume |
| Left / Right | Seek 10 seconds |
| Up / Down | Volume or menu selection |
| Enter | Confirm selection |
| F, F11, or Cmd+F | Toggle fullscreen |
| A / S | Audio / subtitles |
| M | Mute |
| Esc or Cmd+W | Close menu, cancel next episode, or return to the library |

## Desktop streaming

Seekable Cloudflare R2 copies get a preference at matching resolution and language. For large range reads the engine starts up to 16 requests and adjusts to connection speed. The ceiling is twice the available processor count, bounded to 8–24. Fast R2 connections use four workers, including after seeks. Short reads and end-of-file metadata can use one connection. Non-range sources cannot be split. Wayland playback uses OpenGL to avoid Vulkan surface loss.

## Development on Linux

Electron loads a local copy of the TV library. Desktop CSS and JavaScript are injected separately. The ten shared Java classes, including desktop changes to MovieSources, StreamSniffer and ParallelRangeFetcher, are checked against `engine/V9-ENGINE.sha256` on every build. DesktopController, WebProbePicker and MpvPlayer adapt the TV lifecycle, browser probes and player decisions. A loopback server supplies the library, progressive byte ranges and streaming playlists. mpv handles decoding in its own window with a Lua overlay. The Electron shell exchanges player events over local IPC.

Use Node 22.12+ with npm, JDK 21, and mpv 0.42 with Lua support. The Windows build also needs Wine, curl, bsdtar and a desktop session or virtual display. The cross-build here used Temurin 21.0.13.1+2 and Wine 11.23.

```sh
npm ci
npm start
npm run linux    # builds build/melora-desktop-linux.tar.gz
npm run mac      # on macOS: builds dist/Melora-Movies-<arch>.dmg
npm run windows
```

On this workstation, Wine was extracted locally for the build. To use it in a new terminal with your normal graphical display, first run `export PATH="$PWD/build/wine/usr/bin:$PATH" WINEPREFIX="$PWD/build/wine-profile"`.

The build fetches checksum-pinned Windows JDK and mpv archives, creates a Windows runtime with jlink and writes both executables to `dist/`. It does not publish or upload them. The first run of electron-builder downloads its packaging tools. The packaged app reads no files from the Android checkout.

## Checks

Run from the desktop project directory on Linux with an available display. The first smoke test uses a temporary profile and cancels a real lookup. The live test also plays RRR, checks pause, audio switching, seeking, resume and navigation. Its result depends on current provider availability and the presence of multiple audio languages.

```sh
npm run engine
env -u ELECTRON_RUN_AS_NODE node_modules/.bin/electron tests/smoke.cjs
env -u ELECTRON_RUN_AS_NODE node_modules/.bin/electron tests/smoke.cjs --live
```

Logs on Windows are in `%APPDATA%\Freedooom\logs\freedooom.log`. The log can include titles, provider names and local paths. Review it before sharing. Media availability, resolution, languages and subtitle options depend on the selected source. The Windows executables have been exercised through Wine on Linux. Native Windows GPU acceleration and SmartScreen behavior still need verification on a Windows PC.

For the offline proxy test, run the following after building the engine.

```sh
javac -cp build/freedooom-engine.jar -d build/checks tests/ProxyChecks.java
java -ea -cp build/checks:build/freedooom-engine.jar com.freedooom.tv.ProxyChecks
```
