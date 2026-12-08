#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "Checking widget boundaries..."
if grep -rnE "window\.openai|from ['\"]postgres|from ['\"]stripe|\.\./src/" "$ROOT_DIR/widgets"; then
  echo "ERROR: Forbidden import or window.openai found in widgets/"
  exit 1
fi

echo "Checking for hardcoded secrets in src/..."
if grep -rnE "rk_test_[A-Za-z0-9]{10,}|sk_live_[A-Za-z0-9]{10,}|whsec_[A-Za-z0-9]{10,}|npg_[A-Za-z0-9]{10,}" "$ROOT_DIR/src"; then
  echo "ERROR: Potential hardcoded secret found in src/"
  exit 1
fi

echo "Checking Forced RLS in migrations..."
if ! grep -q "FORCE ROW LEVEL SECURITY" "$ROOT_DIR/db/migrations/001_inventory_schema.sql"; then
  echo "ERROR: FORCE ROW LEVEL SECURITY missing from 001_inventory_schema.sql"
  exit 1
fi

echo "Architecture boundary checks PASSED."
