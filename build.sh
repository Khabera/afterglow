#!/usr/bin/env bash
# Builds build/afterglow.apk with the Android SDK build tools directly (no Gradle, no network).
#
# Needs: an Android SDK with build-tools and one platform, and a JDK 11 or newer.
# Finds the SDK from ANDROID_HOME / ANDROID_SDK_ROOT, else the Android Studio default location.
# Finds the JDK from JAVA_HOME, else Android Studio's bundled JBR, else java on PATH.
set -euo pipefail
cd "$(dirname "$0")"

SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [ -z "$SDK" ]; then
  for d in "${LOCALAPPDATA:-}/Android/Sdk" "$HOME/Library/Android/sdk" "$HOME/Android/Sdk"; do
    [ -d "$d" ] && SDK="$d" && break
  done
fi
[ -d "$SDK" ] || { echo "Android SDK not found. Set ANDROID_HOME." >&2; exit 1; }

BT="$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)"
PLATFORM="$(ls -d "$SDK"/platforms/android-* | sort -V | tail -1)"
ANDROID_JAR="$PLATFORM/android.jar"

if [ -n "${JAVA_HOME:-}" ]; then JBIN="$JAVA_HOME/bin"
elif [ -d "/c/Program Files/Android/Android Studio/jbr/bin" ]; then JBIN="/c/Program Files/Android/Android Studio/jbr/bin"
elif [ -d "/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin" ]; then JBIN="/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin"
else JBIN="$(dirname "$(command -v java)")"
fi

MIN_SDK=26
TARGET_SDK=34
VERSION_CODE=1
VERSION_NAME=1.0
OUT=build
KEYSTORE=keystore/afterglow-debug.jks

echo "SDK:        $SDK"
echo "Build tools $(basename "$BT"), platform $(basename "$PLATFORM")"
echo "JDK:        $("$JBIN/java" -version 2>&1 | head -1)"

rm -rf "$OUT"
mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex"

echo "[1/6] Compiling resources"
"$BT/aapt2" compile --dir app/res -o "$OUT/res.zip"

echo "[2/6] Linking manifest and resources"
# Assets are added in step 5: aapt2 on Windows stores asset paths with backslashes,
# which Android cannot find.
"$BT/aapt2" link -o "$OUT/base.apk" -I "$ANDROID_JAR" \
  --manifest app/AndroidManifest.xml --java "$OUT/gen" \
  --min-sdk-version "$MIN_SDK" --target-sdk-version "$TARGET_SDK" \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" \
  "$OUT/res.zip"

echo "[3/6] Compiling Java"
find app/java "$OUT/gen" -name '*.java' > "$OUT/sources.txt"
"$JBIN/javac" -source 8 -target 8 -Xlint:-options -encoding UTF-8 \
  -bootclasspath "$ANDROID_JAR" -classpath "$BT/core-lambda-stubs.jar" \
  -d "$OUT/classes" @"$OUT/sources.txt"

echo "[4/6] Converting to dex"
find "$OUT/classes" -name '*.class' > "$OUT/classes.txt"
"$JBIN/java" -cp "$BT/lib/d8.jar" com.android.tools.r8.D8 \
  --release --min-api "$MIN_SDK" --lib "$ANDROID_JAR" --output "$OUT/dex" @"$OUT/classes.txt"

echo "[5/6] Packaging"
cp "$OUT/base.apk" "$OUT/unaligned.apk"
( cd "$OUT/dex" && "$BT/aapt" add ../unaligned.apk classes.dex > /dev/null )
( cd app && find assets -type f | sort | xargs "$BT/aapt" add "../$OUT/unaligned.apk" > /dev/null )
# Music: your own files in music/ come first, then the bundled ones in music/bundled/.
# They are stored uncompressed under assets/music/ with plain file names (aapt can
# mishandle spaces and non-ASCII characters); the app shows each track's title tag.
mkdir -p "$OUT/assets/music"
n=0
while IFS= read -r -d '' f; do
  n=$((n + 1))
  base="$(basename "$f")"
  ext="${base##*.}"; ext="$(printf '%s' "$ext" | tr '[:upper:]' '[:lower:]')"
  safe="$(printf '%s' "${base%.*}" | LC_ALL=C tr -c 'A-Za-z0-9._-' '_' | cut -c1-60)"
  cp "$f" "$OUT/assets/music/$(printf '%03d' "$n")-$safe.$ext"
done < <( { find music -maxdepth 1 -type f -print0 | sort -z; find music/bundled -maxdepth 1 -type f -print0 | sort -z; } 2>/dev/null \
          | grep -z -i -E '\.(mp3|m4a|aac|ogg|oga|opus|flac|wav)$' )
if [ "$n" -gt 0 ]; then
  ( cd "$OUT" && find assets/music -type f | sort | xargs "$BT/aapt" add -0 "" unaligned.apk > /dev/null )
fi
echo "      $n music files"
if "$BT/aapt" list "$OUT/unaligned.apk" | grep -q '\\'; then
  echo "Error: an APK entry name contains a backslash:" >&2
  "$BT/aapt" list "$OUT/unaligned.apk" | grep '\\' >&2
  exit 1
fi
"$BT/aapt" list "$OUT/unaligned.apk" | grep -q '^assets/web/index.html$' \
  || { echo "Error: assets/web/index.html is missing from the APK" >&2; exit 1; }
"$BT/zipalign" -p -f 4 "$OUT/unaligned.apk" "$OUT/aligned.apk"

echo "[6/6] Signing"
if [ ! -f "$KEYSTORE" ]; then
  mkdir -p "$(dirname "$KEYSTORE")"
  "$JBIN/keytool" -genkeypair -keystore "$KEYSTORE" -storepass android -keypass android \
    -alias afterglow -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Afterglow Debug" > /dev/null 2>&1
  echo "      Created $KEYSTORE (keep it: updates must be signed with the same key)"
fi
"$JBIN/java" -jar "$BT/lib/apksigner.jar" sign --ks "$KEYSTORE" --ks-pass pass:android \
  --key-pass pass:android --out "$OUT/afterglow.apk" "$OUT/aligned.apk"
"$JBIN/java" -jar "$BT/lib/apksigner.jar" verify "$OUT/afterglow.apk"

echo "Built $OUT/afterglow.apk ($(du -k "$OUT/afterglow.apk" | cut -f1) KB)"
