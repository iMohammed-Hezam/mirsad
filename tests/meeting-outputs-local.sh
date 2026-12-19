#!/usr/bin/env bash
# Run from the UI worktree root. All DB writes target a fresh local CLI project.
set -euo pipefail
umask 077
contract=02fd9d39e423b20228a60b4ba208bffc67b81d10
cli="$PWD/node_modules/.bin/supabase"
tmpdir=$(mktemp -d "${TMPDIR:-/tmp}/meeting-b1.XXXXXXXX")
project="meeting-b1-$(basename "$tmpdir" | cut -d. -f2 | tr '[:upper:]' '[:lower:]')"
db="supabase_db_$project"
cleanup() {
  if [[ -f "$tmpdir/supabase/config.toml" ]] && grep -Fqx "project_id = \"$project\"" "$tmpdir/supabase/config.toml"; then
    "$cli" stop --workdir "$tmpdir" --no-backup >/dev/null 2>&1 || true
  fi
  rm -rf -- "$tmpdir"
}
trap cleanup EXIT
git archive "$contract" supabase | tar -x -C "$tmpdir"
python3 - "$tmpdir/supabase/config.toml" "$project" <<'PY'
from pathlib import Path
import sys
path = Path(sys.argv[1])
config = path.read_text().replace('project_id = "supabase"', f'project_id = "{sys.argv[2]}"').replace('5432', '5924')
before, seed = config.split('[db.seed]', 1)
path.write_text(before + '[db.seed]' + seed.replace('enabled = true', 'enabled = false', 1))
PY
# The CLI SQL splitter cannot parse BEGIN ATOMIC. psql executes these exact Git blobs intact.
mkdir "$tmpdir/whole"
mv "$tmpdir"/supabase/migrations/*meeting_output*.sql "$tmpdir/whole/"
"$cli" start --workdir "$tmpdir" --exclude analytics,edge-runtime,functions,imgproxy,inbucket,meta,realtime,storage,studio,vector >"$tmpdir/start.log" 2>&1
psql_local() { docker exec -i "$db" psql -Xq -v ON_ERROR_STOP=1 -U postgres -d postgres; }
for file in "$tmpdir"/whole/*.sql; do psql_local <"$file"; done
psql_local <<<"NOTIFY pgrst, 'reload schema';"
for suite in foundation workflow names; do
  psql_local <"$tmpdir/supabase/tests/meeting_outputs_${suite}_test.sql" >"$tmpdir/$suite.tap"
  if grep -Eq '^[[:space:]]*not ok' "$tmpdir/$suite.tap"; then exit 1; fi
  grep -E '^[[:space:]]*1\.\.[0-9]+' "$tmpdir/$suite.tap"
done
"$cli" status --workdir "$tmpdir" -o env >"$tmpdir/local.env" 2>/dev/null
python3 - "$tmpdir/local.env" "$db" <<'PY'
from pathlib import Path
import os, subprocess, sys
public_key = next(line.partition('=')[2].strip('"') for line in Path(sys.argv[1]).read_text().splitlines() if line.startswith('ANON_KEY='))
env = dict(os.environ, MEETING_LOCAL_PUBLIC_KEY=public_key, MEETING_DISPOSABLE_DB=sys.argv[2])
sys.exit(subprocess.call(['node_modules/.bin/tsx','--test','tests/meeting-outputs.integration.ts'], env=env))
PY
