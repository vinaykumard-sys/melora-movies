#!/usr/bin/env bash
set -euo pipefail

# One-command OTA release builder & publisher for Melora Movies.
# Usage: bash scripts/release.sh <version> <android_version_code> [release_notes]
# Example: bash scripts/release.sh 2.5.0 12 "Over-the-air updates, cleaner player UI, fixed Explore banner."

VERSION="${1:?Usage: bash scripts/release.sh <version> <versionCode> [notes]}"
VCODE="${2:?Usage: bash scripts/release.sh <version> <versionCode> [notes]}"
NOTES="${3:-Bug fixes and playback improvements.}"
TAG="v${VERSION}"
REPO="vinaykumard-sys/melora-movies"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/build/release-${TAG}"

rm -rf "$OUT"
mkdir -p "$OUT"

echo "==> Updating version metadata to ${VERSION} (versionCode ${VCODE})..."
sed -i -E "s/android:versionCode=\"[0-9]+\"/android:versionCode=\"${VCODE}\"/" \
  "$ROOT/freedooom/AndroidManifest.xml" "$ROOT/freedooom-mobile/AndroidManifest.xml"
sed -i -E "s/android:versionName=\"[^\"]+\"/android:versionName=\"${VERSION}\"/" \
  "$ROOT/freedooom/AndroidManifest.xml"
sed -i -E "s/android:versionName=\"[^\"]+\"/android:versionName=\"${VERSION}-mobile\"/" \
  "$ROOT/freedooom-mobile/AndroidManifest.xml"
node -e '
const fs = require("fs"), p = process.argv[1], v = process.argv[2];
const pkg = JSON.parse(fs.readFileSync(p, "utf8"));
pkg.version = v;
pkg.description = "MELORA MOVIES is a premium cinema and movie discovery experience built for smooth playback, intelligent discovery and an immersive viewing experience.";
fs.writeFileSync(p, JSON.stringify(pkg, null, 2) + "\n");
' "$ROOT/freedooom-desktop/package.json" "$VERSION"

echo "==> Building Android TV APK..."
bash "$ROOT/freedooom/build.sh"
cp "$ROOT/freedooom/build/melora-movies-tv.apk" "$OUT/melora-movies-tv.apk"

echo "==> Building Android Mobile APK..."
bash "$ROOT/freedooom-mobile/build.sh"
cp "$ROOT/freedooom-mobile/build/melora-movies.apk" "$OUT/melora-movies.apk"

echo "==> Building Desktop engine + Linux tarball..."
(cd "$ROOT/freedooom-desktop" && npm run linux)
cp "$ROOT/freedooom-desktop/build/melora-desktop-linux.tar.gz" "$OUT/melora-desktop-linux.tar.gz"

echo "==> Building Windows Setup & Portable installers..."
(cd "$ROOT/freedooom-desktop" && npm run windows)
cp "$ROOT/freedooom-desktop/dist/Melora-Setup.exe" "$OUT/Melora-Setup.exe"
cp "$ROOT/freedooom-desktop/dist/Melora-Portable.exe" "$OUT/Melora-Portable.exe"

MAC_ARM64_SRC="${MAC_ARM64_DMG:-$ROOT/freedooom-desktop/dist/Melora-Movies-arm64.dmg}"
MAC_X64_SRC="${MAC_X64_DMG:-$ROOT/freedooom-desktop/dist/Melora-Movies-x64.dmg}"
if [[ "$(uname -s)" == "Darwin" && ! -f "$MAC_ARM64_SRC" && ! -f "$MAC_X64_SRC" ]]; then
  echo "==> Building macOS DMG..."
  (cd "$ROOT/freedooom-desktop" && npm run mac)
fi
if [[ -f "$MAC_ARM64_SRC" ]]; then
  cp "$MAC_ARM64_SRC" "$OUT/Melora-Movies-arm64.dmg"
fi
if [[ -f "$MAC_X64_SRC" ]]; then
  cp "$MAC_X64_SRC" "$OUT/Melora-Movies-x64.dmg"
fi

echo "==> Generating SHA256SUMS.txt & update.json..."
SHA_FILES=(melora-movies-tv.apk melora-movies.apk Melora-Setup.exe Melora-Portable.exe melora-desktop-linux.tar.gz)
[[ -f "$OUT/Melora-Movies-arm64.dmg" ]] && SHA_FILES+=(Melora-Movies-arm64.dmg)
[[ -f "$OUT/Melora-Movies-x64.dmg" ]] && SHA_FILES+=(Melora-Movies-x64.dmg)
(cd "$OUT" && sha256sum "${SHA_FILES[@]}" > SHA256SUMS.txt)

node -e '
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const [outDir, version, vcode, tag, repo, notes] = process.argv.slice(1);
const channel = process.env.CHANNEL || (tag.includes("-beta") || tag.includes("-rc") ? "beta" : "stable");
const base = `https://github.com/${repo}/releases/download/${tag}`;
const sha = f => crypto.createHash("sha256").update(fs.readFileSync(path.join(outDir, f))).digest("hex");
const size = f => fs.statSync(path.join(outDir, f)).size;
const assets = {
  "android-tv": { url: `${base}/melora-movies-tv.apk`, sha256: sha("melora-movies-tv.apk"), sizeBytes: size("melora-movies-tv.apk"), minOs: "Android TV 8.0+ (API 26)" },
  "android-mobile": { url: `${base}/melora-movies.apk`, sha256: sha("melora-movies.apk"), sizeBytes: size("melora-movies.apk"), minOs: "Android 8.0+ (API 26)" },
  "windows-setup": { url: `${base}/Melora-Setup.exe`, sha256: sha("Melora-Setup.exe"), sizeBytes: size("Melora-Setup.exe"), minOs: "Windows 10/11 (x64)" },
  "windows-portable": { url: `${base}/Melora-Portable.exe`, sha256: sha("Melora-Portable.exe"), sizeBytes: size("Melora-Portable.exe"), minOs: "Windows 10/11 (x64)" },
  "linux": { url: `${base}/melora-desktop-linux.tar.gz`, sha256: sha("melora-desktop-linux.tar.gz"), sizeBytes: size("melora-desktop-linux.tar.gz"), minOs: "Linux (x64)" }
};
if (fs.existsSync(path.join(outDir, "Melora-Movies-arm64.dmg"))) {
  assets["macos-arm64"] = { url: `${base}/Melora-Movies-arm64.dmg`, sha256: sha("Melora-Movies-arm64.dmg"), sizeBytes: size("Melora-Movies-arm64.dmg"), minOs: "macOS 12+ (Apple Silicon)" };
}
if (fs.existsSync(path.join(outDir, "Melora-Movies-x64.dmg"))) {
  assets["macos-x64"] = { url: `${base}/Melora-Movies-x64.dmg`, sha256: sha("Melora-Movies-x64.dmg"), sizeBytes: size("Melora-Movies-x64.dmg"), minOs: "macOS 12+ (Intel)" };
}
const manifest = {
  version,
  versionCode: Number(vcode),
  channel,
  forced: false,
  publishedAt: new Date().toISOString(),
  notes,
  releaseUrl: `https://github.com/${repo}/releases/tag/${tag}`,
  assets
};
const outName = channel === "beta" ? "update-beta.json" : "update.json";
fs.writeFileSync(path.join(outDir, outName), JSON.stringify(manifest, null, 2) + "\n");
if (channel === "beta") fs.writeFileSync(path.join(outDir, "update.json"), JSON.stringify(manifest, null, 2) + "\n");
' "$OUT" "$VERSION" "$VCODE" "$TAG" "$REPO" "$NOTES"

echo "==> Release artifacts ready in $OUT:"
ls -lh "$OUT"
cat "$OUT/update.json"
