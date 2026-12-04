#!/bin/sh
# kintone プラグインの zip を作成する（Node.js 不要。openssl と python3 を使用）
# 使い方: ./build.sh            … 初回は秘密鍵 private.ppk を生成
#         ./build.sh 鍵ファイル … 既存の秘密鍵で署名（プラグインIDを維持して更新する場合）
set -eu
cd "$(dirname "$0")"
KEY="${1:-private.ppk}"
OUT=dist
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$OUT"

if [ ! -f "$KEY" ]; then
  openssl genrsa -traditional -out "$KEY" 1024 2>/dev/null || openssl genrsa -out "$KEY" 1024 2>/dev/null
  echo "秘密鍵を作成しました: $KEY（プラグイン更新時に必要です。大切に保管してください）"
fi

python3 - "$TMP/contents.zip" <<'PY'
import os, sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED) as z:
    for root, _, files in os.walk('src'):
        for f in sorted(files):
            if f.startswith('.'): continue
            p = os.path.join(root, f)
            z.write(p, os.path.relpath(p, 'src'))
PY

openssl rsa -in "$KEY" -pubout -outform DER -out "$TMP/PUBKEY" 2>/dev/null
openssl dgst -sha1 -sign "$KEY" -out "$TMP/SIGNATURE" "$TMP/contents.zip"

ID=$(openssl dgst -sha256 -binary "$TMP/PUBKEY" | xxd -p -c 256 | cut -c1-32 | tr '0-9a-f' 'a-p')

python3 - "$TMP" "$OUT/plugin.zip" <<'PY'
import sys, zipfile, os
tmp, out = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for n in ('contents.zip', 'PUBKEY', 'SIGNATURE'):
        z.write(os.path.join(tmp, n), n)
PY

# 署名の自己検証
openssl rsa -in "$KEY" -pubout -out "$TMP/pub.pem" 2>/dev/null
openssl dgst -sha1 -verify "$TMP/pub.pem" -signature "$TMP/SIGNATURE" "$TMP/contents.zip" >/dev/null
echo "作成しました: $OUT/plugin.zip（プラグインID: $ID）"
