#!/usr/bin/env bash
# Build the unsigned NusaBay client IPA on a local Mac.
#
# This is the same sequence .github/workflows/ios-ipa.yml runs, minus the CI
# wrapper, so a laptop build and a runner build produce the same artifact.
# Needs: Xcode, Node 22+, CocoaPods, curl, unzip, python3.
#
#   tools/build-ipa.sh              # full build
#   ENGINE_ZIP=/path/to.zip tools/build-ipa.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENGINE_URL="${ENGINE_URL:-https://cdn.growtopia.loc.cc/NusaBay-Engine-v21.zip}"
ENGINE_ZIP="${ENGINE_ZIP:-}"
OUT="${OUT:-$ROOT/NusaBayClient-unsigned.ipa}"

cd "$ROOT"

echo "== deps"
(cd client && npm ci --legacy-peer-deps)

echo "== patch ExpoModulesJSI (Swift 6.2 strict concurrency)"
(cd client && python3 scripts/patch-expo-jsi.py)

echo "== expo prebuild"
(cd client && npx expo prebuild --platform ios --clean)

echo "== pods"
(cd client/ios && pod install)

echo "== engine bundle"
if [ -n "$ENGINE_ZIP" ]; then
  cp "$ENGINE_ZIP" engine.zip
else
  curl -fsSL "$ENGINE_URL" -o engine.zip
fi
rm -rf engine-bundle && mkdir -p engine-bundle
unzip -q engine.zip -d engine-bundle
python3 client/scripts/patch-p2p-target.py engine-bundle/Frameworks/libgtacompat.dylib

echo "== xcodebuild"
(
  cd client/ios
  WORKSPACE=$(ls -d ./*.xcworkspace | head -1)
  SCHEME=$(basename ./*.xcodeproj .xcodeproj | head -1)
  xcodebuild -workspace "$WORKSPACE" -scheme "$SCHEME" \
    -configuration Release -sdk iphoneos -derivedDataPath build \
    CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" \
    build
)

echo "== embed engine + package"
APP=$(find client/ios/build/Build/Products/Release-iphoneos -maxdepth 1 -name '*.app' | head -1)
[ -n "$APP" ] || { echo "no .app produced"; exit 1; }
mkdir -p "$APP/Frameworks"
cp engine-bundle/Frameworks/*.dylib "$APP/Frameworks/"
cp engine-bundle/GTA5Engine.dylib "$APP/Frameworks/GTA5Engine.dylib"
cp -R engine-bundle/Resources/. "$APP/"
rm -rf Payload && mkdir Payload
cp -R "$APP" Payload/
rm -f "$OUT"
zip -qry "$OUT" Payload

echo
echo "IPA: $OUT"
ls -lh "$OUT"
