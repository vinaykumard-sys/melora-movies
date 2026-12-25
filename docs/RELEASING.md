# Melora Movies — Release, Signing & Rollback Guide

## 1. Release Channels
- **Stable (`update.json`)**: Default channel for all users, served from `https://github.com/vinaykumard-sys/melora-movies/releases/latest/download/update.json`.
- **Beta (`update-beta.json`)**: Opt-in pre-release channel (`vX.Y.Z-beta.N` or `CHANNEL=beta`). Never marks `forced: true` unless an urgent security/compatibility fix requires it.

## 2. Manifest Schema (`update.json`)
```json
{
  "version": "2.9.1",
  "versionCode": 16,
  "channel": "stable",
  "forced": false,
  "publishedAt": "2026-12-25T00:00:00Z",
  "notes": "Release summary",
  "releaseUrl": "https://github.com/vinaykumard-sys/melora-movies/releases/tag/v2.9.1",
  "assets": {
    "android-mobile": { "url": "...", "sha256": "...", "sizeBytes": 12345678, "minOs": "Android 8.0+ (API 26)" },
    "android-tv": { "url": "...", "sha256": "...", "sizeBytes": 12345678, "minOs": "Android TV 8.0+ (API 26)" },
    "linux": { "url": "...", "sha256": "...", "sizeBytes": 12345678, "minOs": "Linux (x64)" }
  }
}
```

## 3. Verification & Upgrade Safety
- **Android Mobile & Android TV (`AppUpdater.java`)**: Enforces `https://` URLs matching `https://github.com/vinaykumard-sys/melora-movies/`, verifies SHA-256 against `update.json` before invoking `ACTION_INSTALL_PACKAGE`, and preserves app data (`localStorage`, `Room`/SQLite) across upgrades.
- **Desktop (`freedooom-desktop/electron/updater.js`)**: Enforces HTTPS + SHA-256 verification before launching platform installers or replacing the macOS `.app` bundle, preserving `userData` across upgrades.
- **Offline & Failed Downloads**: Downloads write to `.part` temporary files and are discarded on error or cancellation without disturbing the installed version.

## 4. Signing & Key Storage
- **Never commit `.keystore`, `.jks`, `.p12`, or signing passwords to git.**
- Android release signing uses `MELORA_KEYSTORE_B64` stored in GitHub Actions Secrets (base64-encoded keystore).
- Local release builds accept `MELORA_MOBILE_KEYSTORE` / `MELORA_TV_KEYSTORE` environment variables; without them, `build.sh` falls back to a local debug keystore (for local testing only, not public distribution).
- Windows Authenticode and macOS Developer ID signing require `CSC_LINK` / `CSC_KEY_PASSWORD` (and Apple notarization credentials) in CI secrets.

## 5. Rollback Procedure
1. Mark the faulty GitHub Release as **Pre-release** or delete the bad tag/release if critical.
2. Promote the previous known-good release as **Latest** on GitHub Releases so `releases/latest/download/update.json` immediately serves the stable build.
3. Because Android `versionCode` cannot downgrade in-place without uninstalling, if an installed APK has a regression, bump `versionCode` by `+1` on a hotfix build from the last good commit and publish it as the new latest release.
