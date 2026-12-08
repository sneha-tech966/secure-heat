#!/usr/bin/env bash
set -uo pipefail
mkdir -p /out; rc=0
echo "=== 1/3 TypeScript check (errors are reported but do not stop the tests)"
npx tsc --noEmit > /out/typecheck-frontend.txt 2>&1; tc=$?
if [ $tc -eq 0 ]; then echo "type check: clean"; else
  echo "type check: $(grep -c 'error TS' /out/typecheck-frontend.txt) error(s)  (full list: .test-out/typecheck-frontend.txt)"; head -n 40 /out/typecheck-frontend.txt; fi
cp package-lock.json /out/package-lock-frontend.json 2>/dev/null || true
echo "=== 2/3 unit and component tests (Vitest + Testing Library)"
timeout 420 npx vitest run --reporter=verbose > /out/frontend-tests.txt 2>&1; vc=$?
if [ $vc -eq 124 ]; then echo "TIMED OUT after 7 minutes (a test is hanging). Last output:"; rc=1; elif [ $vc -ne 0 ]; then rc=1; fi
grep -E "Test Files|Tests |FAIL|✗|×" /out/frontend-tests.txt | head -40; tail -n 5 /out/frontend-tests.txt
echo "=== 3/3 production build"
timeout 300 npx vite build > /out/frontend-build.txt 2>&1 || { rc=1; tail -n 20 /out/frontend-build.txt; }
if [ $rc -eq 0 ]; then echo "ALL FRONTEND CHECKS PASSED"; else echo "SOME FRONTEND CHECKS FAILED: see .test-out/"; fi
exit $rc
