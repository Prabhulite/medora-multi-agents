#!/usr/bin/env bash
# Checks the AWS demo kit without a server:  bash deploy/demo/aws/test-demo-kit.sh
# - both scripts parse; the licence switch matches the compiled enforce.js text;
# - a demo end date is accepted or refused the way deploy.sh does it;
# - the default reset schedule is valid (only when systemd-analyze is available, i.e. on Linux).
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../../.." && pwd)"
fail() { echo "FAIL: $*"; exit 1; }

bash -n "$DIR/deploy.sh" || fail "deploy.sh does not parse"
bash -n "$DIR/reset-demo.sh" || fail "reset-demo.sh does not parse"

# deploy.sh flips this exact text in dist/licensing/enforce.js; tsc keeps the line as written in the source.
grep -q 'export const LICENSE_ENFORCED: boolean = false;\|export const LICENSE_ENFORCED = false;' "$ROOT/backend/src/licensing/enforce.ts" \
  || fail "enforce.ts no longer has the LICENSE_ENFORCED = false line deploy.sh switches"
TMP="$(mktemp)"; sed 's/: boolean = false/ = false/' "$ROOT/backend/src/licensing/enforce.ts" > "$TMP"
sed -i 's/LICENSE_ENFORCED = false/LICENSE_ENFORCED = true/' "$TMP"
grep -q 'LICENSE_ENFORCED = true' "$TMP" || fail "licence switch did not apply"; rm -f "$TMP"

# Same date rules as deploy.sh.
valid_end() { local d="$1"; [[ "$d" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] && [ "$(date -d "$d" +%F 2>/dev/null)" = "$d" ] && [ "$d" \> "$(date +%F)" ]; }
valid_end "$(date -d '+30 days' +%F)" || fail "a date 30 days ahead should be accepted"
valid_end "2020-01-01" && fail "a past date should be refused"
valid_end "2027-02-30" && fail "an impossible date should be refused"
valid_end "31-01-2027" && fail "a wrong format should be refused"

if command -v systemd-analyze >/dev/null; then
  systemd-analyze calendar 'Sun *-*-* 23:30:00 Asia/Kolkata' >/dev/null || fail "default reset schedule is not a valid systemd calendar"
fi
echo "Demo kit checks passed"
