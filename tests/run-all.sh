#!/bin/sh
# Runs every LongDrive test suite. Serve the parent folder on :8000 first (see tests/README.md).
cd "$(dirname "$0")/.." || exit 1
fail=0
node tests/sim_test.mjs > tests/out/sim_test.log 2>&1 || fail=1; grep -E '^FAIL|passed' tests/out/sim_test.log; [ "$(grep -c '^FAIL' tests/out/sim_test.log)" = 0 ] || fail=1
node tests/storage_test.mjs > tests/out/storage_test.log 2>&1 || fail=1; grep -E '^FAIL|passed' tests/out/storage_test.log
node tests/backend_test.mjs > tests/out/backend_test.log 2>&1 || fail=1; grep -E '^FAIL|passed' tests/out/backend_test.log
LONGDRIVE_WORKER=dist node tests/backend_test.mjs > tests/out/backend_dist_test.log 2>&1 || fail=1; grep -E "^FAIL|passed" tests/out/backend_dist_test.log
node tests/leaderboard_test.mjs > tests/out/leaderboard_test.log 2>&1 || fail=1; grep -E "^FAIL|passed" tests/out/leaderboard_test.log
LONGDRIVE_WORKER=dist node tests/leaderboard_test.mjs > tests/out/leaderboard_dist_test.log 2>&1 || fail=1; grep -E "^FAIL|passed" tests/out/leaderboard_dist_test.log
[ -d backend/handles/node_modules ] && { node tests/live_test.mjs > tests/out/live_test.log 2>&1 || fail=1; grep -E "^FAIL|passed" tests/out/live_test.log; }
for t in test_longdrive test_ghost test_gamepad test_vehicles test_audio test_soundtrack test_garage test_integration test_opening test_identity test_saves test_launch test_stage4 test_polish test_touch_save test_cloud test_sync test_online test_leaderboard; do
  echo "== $t"
  python3 tests/$t.py > "tests/out/$t.log" 2>&1 || fail=1
  grep -E "^FAIL|passed|^PASS every|Traceback" "tests/out/$t.log"
done
[ $fail = 0 ] && echo 'ALL SUITES PASSED' || echo 'SOME SUITES FAILED'
exit $fail
