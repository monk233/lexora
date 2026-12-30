#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

TARGET=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --target)
      TARGET="${2:-}"
      shift 2
      ;;
    *)
      echo "[FAIL] Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

if [[ -z "$TARGET" ]]; then
  HOST_ARCH="$(uname -m)"
  if [[ "$HOST_ARCH" == "arm64" || "$HOST_ARCH" == "aarch64" ]]; then
    TARGET="aarch64-apple-darwin"
  else
    TARGET="x86_64-apple-darwin"
  fi
fi

case "$TARGET" in
  aarch64-apple-darwin)
    ARCH_LABEL="aarch64"
    ;;
  x86_64-apple-darwin)
    ARCH_LABEL="x64"
    ;;
  *)
    echo "[FAIL] Unsupported macOS target: $TARGET" >&2
    exit 1
    ;;
esac

VERSION="$(node -e "console.log(JSON.parse(require('fs').readFileSync('src-tauri/tauri.conf.json','utf8')).version.trim())")"
if [[ -z "$VERSION" ]]; then
  echo "[FAIL] Could not read version from src-tauri/tauri.conf.json" >&2
  exit 1
fi

echo "==> Building Lexora ${VERSION} for ${TARGET} (DMG, ad-hoc unsigned)..."
CI=true npx tauri build --target "$TARGET" --bundles dmg

DMG_DIR="$REPO_ROOT/src-tauri/target/$TARGET/release/bundle/dmg"
DMG_SRC="$(find "$DMG_DIR" -maxdepth 1 -name '*.dmg' | head -n 1)"
if [[ -z "$DMG_SRC" || ! -f "$DMG_SRC" ]]; then
  echo "[FAIL] No DMG produced in $DMG_DIR" >&2
  exit 1
fi

DIST_DIR="$REPO_ROOT/dist"
mkdir -p "$DIST_DIR"
DEST="$DIST_DIR/Lexora-${VERSION}-macos-${ARCH_LABEL}.dmg"
cp -f "$DMG_SRC" "$DEST"
echo "[OK] Produced $DEST"
ls -lh "$DEST"
