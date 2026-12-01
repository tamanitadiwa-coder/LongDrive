#!/bin/sh
# Runs every LongDrive test suite. Serve the parent folder on :8000 first (see tests/README.md).
cd "$(dirname "$0")/.." || exit 1
fail=0
node tests/sim_test.mjs | tail -1 || fail=1
for t in test_longdrive test_ghost test_gamepad test_vehicles test_integration test_opening; do
  echo "== $t"
  python3 tests/$t.py | grep -E "^FAIL|passed|^PASS every" || fail=1
done
exit $fail
