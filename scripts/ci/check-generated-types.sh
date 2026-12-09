#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$ROOT_DIR"

fingerprint() {
  find apps/web/src/types/generated packages/shared/src/types/generated -type f -name '*.ts' -print0 |
    xargs -0 shasum -a 256 | LC_ALL=C sort
}

before="$(fingerprint)"
./scripts/generate-types.sh
after="$(fingerprint)"

if [[ "$before" != "$after" ]]; then
  diff -u <(printf '%s\n' "$before") <(printf '%s\n' "$after") || true
  echo "ERROR: Generated types changed. Review the regenerated bindings and include them with the Rust contract change."
  exit 1
fi

echo "check-generated-types: OK"
