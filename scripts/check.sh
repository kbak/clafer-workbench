#!/usr/bin/env bash
set -euo pipefail
: "${CLAFER_TOOLCHAIN_ROOT:?Prepare the pinned external toolchain before running checks}"
npm ci --ignore-scripts
npm test
