#!/usr/bin/env bash
# Runs inside the test container. Results are also written to /out (mounted as ./.test-out on the host).
set -uo pipefail
mkdir -p /out; rc=0

echo "=== 1/4 TypeScript check (type errors are reported here but do not stop the tests)"
npx tsc -p tsconfig.json --noEmit > /out/typecheck-backend.txt 2>&1; tc=$?
if [ $tc -eq 0 ]; then echo "type check: clean"; else
  echo "type check: $(grep -c 'error TS' /out/typecheck-backend.txt) error(s)  (full list: .test-out/typecheck-backend.txt)"; head -n 40 /out/typecheck-backend.txt; fi
cp package-lock.json /out/package-lock-backend.json 2>/dev/null || true

echo "=== 2/4 unit tests"
npx tsx --test tests/*.test.ts > /out/unit-tests.txt 2>&1 || rc=1
grep -E "^# (tests|pass|fail)" /out/unit-tests.txt

echo "=== 3/4 database migrations (applies the hand-written migration to an empty database)"
npx prisma migrate deploy || { echo "MIGRATION FAILED"; exit 1; }

echo "=== 4/4 HTTP API tests (real Express app + real PostgreSQL)"
npx tsx --test --test-concurrency=1 tests/api/*.test.ts > /out/api-tests.txt 2>&1 || rc=1
grep -E "^# (tests|pass|fail)" /out/api-tests.txt
grep -E "^\s*not ok" /out/api-tests.txt | head -40

if [ $rc -eq 0 ]; then echo "ALL BACKEND TESTS PASSED"; else echo "SOME TESTS FAILED: details in .test-out/unit-tests.txt and .test-out/api-tests.txt"; fi
exit $rc
