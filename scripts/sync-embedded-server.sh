#!/usr/bin/env bash
set -euo pipefail

SERVER_DIR="${1:-../kokoni-ec1-server}"

if [ ! -f "$SERVER_DIR/kokoni_web" ] || [ ! -f "$SERVER_DIR/kokoni_launcher" ]; then
  echo "Error: kokoni_web or kokoni_launcher not found in $SERVER_DIR" >&2
  exit 1
fi

mkdir -p embedded
cp "$SERVER_DIR/kokoni_web" embedded/kokoni_web
cp "$SERVER_DIR/kokoni_launcher" embedded/kokoni_launcher

sha256sum embedded/kokoni_web embedded/kokoni_launcher
gzip -9 -n -f embedded/kokoni_web embedded/kokoni_launcher
ls -lh embedded/kokoni_web.gz embedded/kokoni_launcher.gz
