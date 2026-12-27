#!/usr/bin/env bash
set -euo pipefail
# IntentBond executes this in a clean source snapshot. Install its locked dependencies there.
npm ci --ignore-scripts
npm test
