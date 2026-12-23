#!/bin/bash
# Build the stand-in login app with the plain Android tools. Usage: build.sh <output folder>
set -e
here=$(cd "$(dirname "$0")" && pwd); out=$1; sdk=${ANDROID_HOME:-$HOME/Library/Android/sdk}
tools=$(ls -d "$sdk"/build-tools/* | sort -V | tail -1); jar=$(ls -d "$sdk"/platforms/android-3[67]*/android.jar | head -1)
mkdir -p "$out/classes"
javac -Xlint:-options -source 11 -target 11 -cp "$jar" -d "$out/classes" "$here"/src/com/example/login/*.java
"$tools/d8" --min-api 26 --lib "$jar" --output "$out" "$out"/classes/com/example/login/*.class
"$tools/aapt2" link -o "$out/raw.apk" --manifest "$here/AndroidManifest.xml" -I "$jar"
(cd "$out" && zip -qj raw.apk classes.dex)
"$tools/zipalign" -f 4 "$out/raw.apk" "$out/aligned.apk"
[ -f "$out/key.jks" ] || keytool -genkeypair -keystore "$out/key.jks" -alias t -storepass testtest -dname CN=test -keyalg RSA -validity 9999 2>/dev/null
"$tools/apksigner" sign --ks "$out/key.jks" --ks-pass pass:testtest --out "$out/login.apk" "$out/aligned.apk"
echo "$out/login.apk"
