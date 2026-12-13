#!/usr/bin/env bash
set -euo pipefail
if ! command -v node >/dev/null 2>&1; then echo '[ERROR] Node.js v20+ belum terpasang.'; exit 1; fi
if [ ! -f 'index.html' ]; then echo '[ERROR] File index.html tidak ditemukan.'; exit 1; fi
if [ -f 'package-lock.json' ]; then npm ci; else npm install; fi
rm -rf dist && npm run build:linux
cd dist && sha256sum *.AppImage *.deb *.tar.gz > SHA256SUMS.txt && cd ..
ls -lh dist/*.AppImage dist/*.deb dist/*.tar.gz dist/SHA256SUMS.txt
