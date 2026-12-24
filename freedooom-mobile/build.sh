#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
BT="$SDK/build-tools/35.0.0"
PLATFORM="$SDK/platforms/android-35/android.jar"
source ./dependencies.sh

work=$(mktemp -d build/compile.XXXXXX)
trap 'python3 -c "import shutil, sys; shutil.rmtree(sys.argv[1])" "$work"' EXIT
mkdir -p "$work"/{gen,obj,dex}
assets=assets
apk=melora-movies
if [[ ${1:-} == --test-streams ]]; then
  assets="$work/assets"
  apk=melora-movies-test
  cp -r assets "$assets"
  python3 - "$assets/direct.json" <<'PY'
import json
from pathlib import Path
import sys
path = Path(sys.argv[1])
path.write_text(json.dumps(json.loads(path.read_text()) + json.loads(Path('tests/streams.json').read_text())))
PY
fi

echo "[1/6] Compiling resources with aapt2..."
"$BT/aapt2" compile --dir res -o "$work/res.zip"

echo "[2/6] Linking resources & generating R.java..."
"$BT/aapt2" link \
  -I "$PLATFORM" \
  --manifest AndroidManifest.xml \
  --rename-manifest-package com.melora.movies \
  -A "$assets" \
  --min-sdk-version 26 \
  --target-sdk-version 34 \
  --java "$work/gen" \
  -o "$work/unaligned.apk" \
  "$work/res.zip"

echo "[3/6] Compiling Java sources..."
javac --release 11 \
  -classpath "$PLATFORM:$(IFS=:; echo "${runtime[*]}")" \
  -d "$work/obj" \
  $(find src "$work/gen" -name '*.java')

echo "[4/6] Dexing with d8..."
"$BT/d8" \
  --min-api 26 \
  --lib "$PLATFORM" \
  --output "$work/dex" "${runtime[@]}" \
  $(find "$work/obj" -name '*.class')

echo "[5/6] Adding classes.dex and aligning..."
python3 - "$work" <<'PY'
from pathlib import Path
import sys
import zipfile
work = Path(sys.argv[1])
with zipfile.ZipFile(work / "unaligned.apk", "a", zipfile.ZIP_DEFLATED) as zf:
    for dex in (work / "dex").glob("classes*.dex"):
        zf.write(dex, dex.name)
PY

"$BT/zipalign" -f -p 4 "$work/unaligned.apk" "$work/aligned.apk"

KEYSTORE="${MELORA_MOBILE_KEYSTORE:-${LAGOON_MOBILE_KEYSTORE:-build/debug.keystore}}"
KS_PASS="${MELORA_KEYSTORE_PASS:-${LAGOON_KEYSTORE_PASS:-android}}"
KEY_ALIAS="${MELORA_KEY_ALIAS:-${LAGOON_KEY_ALIAS:-melora}}"
KEY_PASS="${MELORA_KEY_PASS:-${LAGOON_KEY_PASS:-$KS_PASS}}"
if [ ! -f "$KEYSTORE" ]; then
  mkdir -p "$(dirname "$KEYSTORE")"
  keytool -genkeypair -v \
    -keystore "$KEYSTORE" \
    -storepass "$KS_PASS" \
    -alias "$KEY_ALIAS" \
    -keypass "$KEY_PASS" \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Melora Movies,O=Melora,C=US" >/dev/null 2>&1
fi

echo "[6/6] Signing APK..."
"$BT/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-pass "pass:$KS_PASS" \
  --ks-key-alias "$KEY_ALIAS" \
  --key-pass "pass:$KEY_PASS" \
  --out "$work/$apk.apk" \
  "$work/aligned.apk"

"$BT/apksigner" verify "$work/$apk.apk"
cp "$work/$apk.apk"* build/
ls -lh "build/$apk.apk"
