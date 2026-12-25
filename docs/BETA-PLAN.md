# Melora Movies — Closed Beta & Operations Plan (5–10 Testers)

## 1. Beta Cohort & Distribution
- **Cohort size**: 5–10 testers split across Android Phone (4–5), Android TV / Google TV (2–3), and Linux/Windows/macOS Desktop (2–3).
- **Channel**: Publish beta builds as GitHub Pre-releases (`vX.Y.Z-beta.N`, `CHANNEL=beta`) with `update-beta.json` and `SHA256SUMS.txt`.
- **Pause / Rollback**: If a critical regression is reported, delete or mark the pre-release inactive on GitHub Releases and keep `update.json` pointing to the last known-good stable tag (see `docs/RELEASING.md`).

## 2. Tester Checklist
### Android Phone
- [ ] Fresh install of `melora-movies.apk`, splash, and cold start.
- [ ] Browse Home, Search, Explore, Details, and My List without an account.
- [ ] Playback start, pause, seek, audio track switch, subtitle toggle, and orientation rotation.
- [ ] Background/kill app and verify Continue Watching + My List persist locally.
- [ ] Optional: Sign in to Cloud Sync, add/remove a title, test offline reconnect flush.
- [ ] Profile → Check for updates flow (verify version check and cancel/offline handling).

### Android TV
- [ ] Install `melora-movies-tv.apk` via ADB or Downloader.
- [ ] Navigate entire Home, Details, and Player using D-pad Up/Down/Left/Right/OK/Back (no trapped focus).
- [ ] Pair TV using 6-character code (`MLR...`) approved from signed-in Phone or Desktop.
- [ ] Verify Continue Watching & My List match Phone/Desktop after pairing.

### Desktop
- [ ] Extract `melora-desktop-linux.tar.gz` (or run Windows/macOS package when built on target OS).
- [ ] Resize window (`820x640` to `1920x1080`), toggle fullscreen, test keyboard shortcuts and mouse navigation.
- [ ] Verify `mpv` playback, audio/subtitle selection, and Cloud Sync sign-in / TV code approval.

## 3. Privacy-Conscious Crash & Activity Logging
- **Consent-first**: Activity logging is disabled by default (`activityState.enabled = false`) and requires explicit tester opt-in.
- **Automatic Redaction**: Logs strip query strings, playback URLs, auth tokens, and personal data before storage/upload (verified by `activity-log` unit tests).
- **Versioned Logs**: Every log entry carries the app `version` and platform identifier so regressions can be isolated per build.

## 4. Feedback & Bug Report Flow
Testers submit reports via GitHub Issues (`vinaykumard-sys/melora-movies/issues`) including:
1. Platform & OS version (e.g. Android 14, Google TV 12, Ubuntu 24.04).
2. App version & build (`versionName` / `versionCode`).
3. Steps to reproduce, expected vs actual behavior, and redacted log snippet (if opted in).

## 5. License, Artwork & Content-Rights Verification
- **Code & Licenses**: Preserve upstream Lagoon Movies attribution (`README.md`) and third-party license notices (`freedooom-desktop/build-res/licenses/` covering Media3/ExoPlayer, mpv, Electron, etc.).
- **Artwork & Assets**: Use approved MELORA MOVIES branding assets (`icon.png`, `banner.svg`) and real runtime app screenshots.
- **Content Rights**: Application does not host copyrighted media, does not bundle unauthorized streams, and does not bypass DRM or access controls.
