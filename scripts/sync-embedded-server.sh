#!/usr/bin/env bash
set -euo pipefail

# Usage:
#   ./scripts/sync-embedded-server.sh [SERVER_DIR] [VERSION]
# Example:
#   ./scripts/sync-embedded-server.sh ../kokoni-ec1-server v0.2.0

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

SERVER_DIR="${1:-../kokoni-ec1-server}"
VERSION="${2:-}"

if [ ! -f "$SERVER_DIR/kokoni_web" ] || [ ! -f "$SERVER_DIR/kokoni_launcher" ]; then
  echo "Error: kokoni_web or kokoni_launcher not found in $SERVER_DIR" >&2
  echo "Build them for 32-bit ARM first (e.g. GOOS=linux GOARCH=arm GOARM=7)." >&2
  exit 1
fi

if [ -z "$VERSION" ] && command -v git >/dev/null 2>&1; then
  VERSION="$(git -C "$SERVER_DIR" describe --tags --exact-match 2>/dev/null || git -C "$SERVER_DIR" describe --tags --abbrev=0 2>/dev/null || true)"
fi

# Verify 32-bit ARM little-endian ELF header (EI_CLASS=1, EI_DATA=1, e_machine=40/EM_ARM)
python3 - "$SERVER_DIR/kokoni_web" "$SERVER_DIR/kokoni_launcher" "$VERSION" <<'PY'
import sys

web_path, launcher_path, version = sys.argv[1], sys.argv[2], sys.argv[3]
for path in (web_path, launcher_path):
    with open(path, "rb") as f:
        data = f.read()
    if len(data) < 20 or data[:4] != b"\x7fELF":
        raise SystemExit(f"Error: {path} is not a valid ELF binary")
    ei_class, ei_data = data[4], data[5]
    e_machine = int.from_bytes(data[18:20], "little")
    if ei_class != 1 or ei_data != 1 or e_machine != 40:
        raise SystemExit(
            f"Error: {path} is not a 32-bit little-endian ARM (EM_ARM) binary "
            f"(class={ei_class}, data={ei_data}, machine={e_machine})"
        )
    if version and version.encode() not in data:
        raise SystemExit(
            f"Error: version string '{version}' was not found inside {path} "
            "(make sure kokoni-ec1-server was built with matching -ldflags version)"
        )
PY

mkdir -p embedded
cp "$SERVER_DIR/kokoni_web" embedded/kokoni_web
cp "$SERVER_DIR/kokoni_launcher" embedded/kokoni_launcher
chmod 755 embedded/kokoni_web embedded/kokoni_launcher

WEB_SHA="$(sha256sum embedded/kokoni_web | awk '{print $1}')"
LAUNCHER_SHA="$(sha256sum embedded/kokoni_launcher | awk '{print $1}')"

echo "kokoni_web      sha256: $WEB_SHA"
echo "kokoni_launcher sha256: $LAUNCHER_SHA"

gzip -9 -n -f embedded/kokoni_web embedded/kokoni_launcher

# Update SHA-256 constants in embedded_test.go and version in embedded.go
python3 - "$WEB_SHA" "$LAUNCHER_SHA" "$VERSION" <<'PY'
import pathlib, re, sys

web_sha, launcher_sha, version = sys.argv[1], sys.argv[2], sys.argv[3]

test_file = pathlib.Path("embedded_test.go")
test_src = test_file.read_text(encoding="utf-8")
test_src, n1 = re.subn(r'(const wantWebSHA = ")[0-9a-f]{64}(")', rf"\g<1>{web_sha}\2", test_src)
test_src, n2 = re.subn(r'(const wantLauncherSHA = ")[0-9a-f]{64}(")', rf"\g<1>{launcher_sha}\2", test_src)
if n1 != 1 or n2 != 1:
    raise SystemExit("Error: failed to update SHA-256 constants in embedded_test.go")
test_file.write_text(test_src, encoding="utf-8")

if version:
    emb_file = pathlib.Path("embedded.go")
    emb_src = emb_file.read_text(encoding="utf-8")
    emb_src, n3 = re.subn(r'(const embeddedServerVersion = ")[^"]+(")', rf"\g<1>{version}\2", emb_src)
    if n3 != 1:
        raise SystemExit("Error: failed to update embeddedServerVersion in embedded.go")
    emb_file.write_text(emb_src, encoding="utf-8")
    print(f"Updated embeddedServerVersion = {version} in embedded.go")
else:
    print("Note: VERSION not specified; check embeddedServerVersion in embedded.go manually.")
PY

ls -lh embedded/kokoni_web.gz embedded/kokoni_launcher.gz
