#!/usr/bin/env bash
# Wrapper kept for compatibility. See scripts/build.js.
set -euo pipefail
exec node "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/build.js" "$@"
