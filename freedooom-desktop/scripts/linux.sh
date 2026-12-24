#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/build/melora-desktop-linux.tar.gz"
STAGE="$(mktemp -d /tmp/melora-linux-XXXXXX)"
trap 'rm -rf "$STAGE"' EXIT

PKG="$STAGE/melora-desktop-linux"
mkdir -p "$PKG/build" "$PKG/build-res"
cp -r "$ROOT/electron" "$PKG/"
cp -r "$ROOT/ui" "$PKG/"
cp -r "$ROOT/mpv" "$PKG/"
cp "$ROOT/package.json" "$PKG/"
cp "$ROOT/build/freedooom-engine.jar" "$PKG/build/"
cp "$ROOT/build-res/icon.png" "$PKG/build-res/"
if [ -d "$ROOT/build-res/licenses" ]; then
  cp -r "$ROOT/build-res/licenses" "$PKG/build-res/"
fi

cat > "$PKG/install.sh" <<'INSTALL_EOF'
#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
INST="$HOME/.local/share/melora-movies"
BIN="$HOME/.local/bin"
APPS="$HOME/.local/share/applications"
mkdir -p "$INST" "$BIN" "$APPS"
cp -r "$HERE/." "$INST/"
ELECTRON_BIN="$(command -v electron || ls /usr/lib/electron*/electron 2>/dev/null | sort -V | tail -n 1 || true)"
if [ -z "$ELECTRON_BIN" ]; then
  echo "Warning: electron not found in PATH or /usr/lib/electron*/electron. Install electron (plus java 21+ and mpv) to run Melora Movies."
  ELECTRON_BIN="electron"
fi
cat > "$BIN/melora-movies" <<EOF
#!/usr/bin/env bash
set -eu
unset ELECTRON_RUN_AS_NODE ELECTRON_FORCE_IS_PACKAGED FREEDOOOM_MPV
exec "$ELECTRON_BIN" --disable-features=Vulkan --class=melora-movies --name=melora-movies "\$HOME/.local/share/melora-movies"
EOF
chmod +x "$BIN/melora-movies"
ln -sf "$BIN/melora-movies" "$BIN/melora"
cat > "$APPS/melora-movies.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Melora Movies
Comment=Premium cinema and movie discovery experience
Exec=$BIN/melora-movies
Icon=$INST/build-res/icon.png
StartupWMClass=melora-movies
Terminal=false
Categories=AudioVideo;Video;Player;
Keywords=Movies;Shows;Streaming;Melora;
EOF
command -v update-desktop-database >/dev/null && update-desktop-database "$APPS" || true
echo "Installed Melora Movies Desktop to $INST (launchers: $BIN/melora, $BIN/melora-movies)"
INSTALL_EOF
chmod +x "$PKG/install.sh"

tar -C "$STAGE" -czf "$OUT" melora-desktop-linux
ls -lh "$OUT"
