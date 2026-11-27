#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${ROOT_DIR}/dist"
XPI_PATH="${OUT_DIR}/tb-quit-confirmation.xpi"

rm -rf "${OUT_DIR}"
mkdir -p "${OUT_DIR}"

(
  cd "${ROOT_DIR}"
  zip -r "${XPI_PATH}" \
    manifest.json background.js \
    _locales experiments icons options shared README.md >/dev/null
)

echo "Built: ${XPI_PATH}"
