#!/usr/bin/env bash
# In a disposable local Supabase with migrations through 2.C applied as postgres:
# PGDATABASE=postgres bash supabase/tests/weekly_plan_publication_upgrade.sh
# An optional argument selects an archived pre-fix 2.D migration for comparison.
set -euo pipefail
unset PGHOSTADDR PGSERVICE PGSERVICEFILE
export PGHOST=${PGHOST:-/var/run/postgresql}
export PGUSER=supabase_admin
baseline=${PGDATABASE:-postgres}
[[ $PGHOST == /* && $PGHOST != *,* && $baseline =~ ^[a-zA-Z0-9_]+$ ]] || exit 2
tests=$(cd "$(dirname "$0")" && pwd)
migration=${1:-"$tests/../migrations/202612190001_weekly_plan_publication.sql"}
psql_cmd=(psql -XwqAt -v ON_ERROR_STOP=1)
ready=$("${psql_cmd[@]}" -d "$baseline" -c "select to_regprocedure('public.submit_weekly_plan(uuid,bigint)') is not null
  and to_regclass('private.weekly_publications') is null")
[[ $ready == t ]] || { echo 'Expected a local pre-2.D schema' >&2; exit 2; }
scratch=$(mktemp -d)
clone=''
cleanup() {
  if [[ -n $clone ]]; then dropdb --if-exists --force "$clone"; fi
  rm -rf "$scratch"
}
trap cleanup EXIT
pg_dump -Fc --schema-only -n auth -n public -n private -f "$scratch/baseline" "$baseline"

check_tap() {
  local file=$1
  "${psql_cmd[@]}" -d "$clone" -v migration_role="$migration_role" -f "$file" > "$scratch/tap"
  awk '/^not ok/ {print; diagnostic=1; failed=1}
       /^#/ && diagnostic {print}
       /^ok [0-9]+/ {diagnostic=0; if ($2 != ++passed || tolower($0) ~ /# (skip|todo)/) failed=1}
       /^1\.\.[0-9]+$/ {plan=substr($0,4)}
       END {if (!plan || passed != plan || failed) exit 1; print passed " passed"}' "$scratch/tap"
}

for migration_role in postgres supabase_admin; do
  next_db="weekly_upgrade_${RANDOM}_$$"
  createdb --owner=postgres -T template0 "$next_db"
  clone=$next_db
  "${psql_cmd[@]}" -d "$clone" <<'SQL'
drop schema public;
create schema extensions authorization postgres;
grant usage on schema extensions to anon, authenticated, service_role;
create extension pgcrypto with schema extensions;
SQL
  pg_restore --exit-on-error -d "$clone" "$scratch/baseline"
  "${psql_cmd[@]}" -d "$clone" <<'SQL'
insert into public.system_settings default values;
insert into private.runtime_environment default values;
create publication supabase_realtime for table public.notifications;
SQL
  echo "Phase 2.D migration owner: $migration_role"
  "${psql_cmd[@]}" -U "$migration_role" -d "$clone" -f "$migration"
  check_tap "$tests/fixtures/weekly_publication_upgrade.sql"
  # Verify the original upgrade above, then exercise the current RPC contracts
  # under the same migration owner, including the mixed-owner configuration.
  migrations="$tests/../migrations"
  "${psql_cmd[@]}" -U "$migration_role" -d "$clone" -f "$migrations/202612190002_weekly_plan_notifications.sql"
  # Foundation is interleaved with weekly releases. Install it in version
  # order using the baseline owner; the weekly installer remains under test.
  "${psql_cmd[@]}" -U postgres -d "$clone" -f "$migrations/202612190003_meeting_outputs_foundation.sql"
  "${psql_cmd[@]}" -U "$migration_role" -d "$clone" -f "$migrations/202612190004_weekly_plan_version_conflict.sql"

  # These contracts existed at the weekly PT409 revision. New suites must not
  # accidentally run here just because they are present in today's checkout.
  for suite in atomic_task_creation cross_department_subtask_parent_lock deletion_audit_contract \
      notifications_realtime operational_week_parity task_assignment_notifications \
      task_collaboration_generated_column weekly_plan_foundation weekly_plan_publication weekly_plan_workflow; do
    echo "Weekly revision: ${suite}_test.sql"
    check_tap "$tests/${suite}_test.sql"
  done
  PGDATABASE="$clone" bash "$tests/weekly_plan_publication_concurrency.sh"
  PGDATABASE="$clone" bash "$tests/weekly_plan_concurrent_saves.sh"

  # Discover the complete current suite only after installing its schema.
  # This also exercises all Meeting Outputs suites on both upgrade paths.
  for followup in "$migrations"/*.sql; do
    version=${followup##*/}
    [[ ${version%%_*} > 202612190004 ]] || continue
    "${psql_cmd[@]}" -U postgres -d "$clone" -f "$followup"
  done
  for suite in "$tests"/*_test.sql; do
    echo "Final revision: ${suite##*/}"
    check_tap "$suite"
  done
  dropdb "$clone"
  clone=''
done
