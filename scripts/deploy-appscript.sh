#!/usr/bin/env bash
# 自動部署測試版 Apps Script：推送 appscript/Code.gs，沿用原部署網址發布新版本。
# 前置：已完成 clasp login，且 Google 帳號已開啟 Apps Script API。
set -euo pipefail
SCRIPT_ID="1z-b7sSCZRSB9wXLvghhDCb5ZpJlM3GrMEsjoTOdaJHjiYdo6LqFhT14Y"
DEPLOYMENT_ID="AKfycbw-Bdj6jjALlnHD94-oX1BKUZdbgds2GKa7PLxW-PN70S-qykf1tyV1moFw44HhAUHdYQ"
DESC="${1:-自動部署}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
cp "$ROOT/appscript/Code.gs" "$TMP/程式碼.js"
cp "$ROOT/appscript/appsscript.json" "$TMP/appsscript.json"
cat > "$TMP/.clasp.json" << JSON
{"scriptId":"$SCRIPT_ID","rootDir":"","scriptExtensions":[".js",".gs"],"htmlExtensions":[".html"],"jsonExtensions":[".json"],"filePushOrder":[],"skipSubdirectories":false}
JSON
cd "$TMP"
npx --yes @google/clasp@3 push --force
VERSION_OUT="$(npx --yes @google/clasp@3 version "$DESC")"
echo "$VERSION_OUT"
VERSION="$(echo "$VERSION_OUT" | grep -oE '[0-9]+' | tail -1)"
npx --yes @google/clasp@3 redeploy "$DEPLOYMENT_ID" --versionNumber "$VERSION" --description "$DESC"
echo "health:"
curl -sL --max-time 30 "https://script.google.com/macros/s/$DEPLOYMENT_ID/exec?action=health"
echo
