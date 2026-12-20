#!/usr/bin/env bash
# Run inside a disposable local PostgreSQL instance. Template is pre-Phase 2.A.
set -euo pipefail
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS
export PGHOST=/var/run/postgresql PGUSER=supabase_admin PGDATABASE=template1
base=${1:?Supply an idle migrated baseline before the meeting foundation}
[[ $base =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ ]]
dir=$(cd "$(dirname "$0")" && pwd)
sql=(psql -XwqAt -v ON_ERROR_STOP=1)
[[ $("${sql[@]}" -d "$base" -c "select inet_client_addr() is null and to_regclass('private.meeting_outputs') is null and to_regclass('public.tasks') is not null") == t ]]
tmp=$(mktemp -d)
clone=''
cleanup() {
  if [[ -n $clone ]]; then dropdb "$clone"; fi
  rm -r "$tmp"
}
trap cleanup EXIT
for schema_owner in postgres supabase_admin; do
  for owner in postgres supabase_admin; do
    next="meeting_rpc_upgrade_${RANDOM}_$$"
    createdb -O postgres -T "$base" "$next"
    clone=$next
    run=("${sql[@]}" -d "$clone")
    "${run[@]}" -c "alter schema private owner to $schema_owner"
    had_create=$("${run[@]}" -c "select has_schema_privilege('$owner','private','CREATE')")
    if [[ $had_create != t ]]; then "${run[@]}" -c "grant usage,create on schema private to $owner"; fi
    "${run[@]}" -U "$owner" -f "$dir/../migrations/202612190003_meeting_outputs_foundation.sql"
    # A real pre-upgrade draft, inserted with the committed 2.A storage contract.
    "${run[@]}" -U "$owner" <<'SQL'
begin;
insert into public.departments(id,name,slug)
values('bb000000-0000-4000-8000-000000000001','Upgrade fixture','workflow-upgrade');
insert into auth.users(id,email,aud,role,created_at,updated_at)
values('bb000000-0000-4000-8000-000000000011','workflow-upgrade@example.invalid','authenticated','authenticated',now(),now());
set local request.jwt.claim.role='service_role';
update public.profiles set role='department_supervisor',department_id='bb000000-0000-4000-8000-000000000001',is_active=true
where id='bb000000-0000-4000-8000-000000000011';
insert into private.meeting_outputs(id,department_id,week_start)
values('bb000000-0000-4000-8000-000000000021','bb000000-0000-4000-8000-000000000001','2026-01-01');
insert into private.meeting_output_copies(output_id,kind,owner_id,meeting_date)
values('bb000000-0000-4000-8000-000000000021','working','bb000000-0000-4000-8000-000000000011','2026-02-01');
insert into private.meeting_output_points(output_id,copy_kind,title)
values('bb000000-0000-4000-8000-000000000021','working','Existing body');
commit;
SQL
    workflow="$dir/../migrations/202612190005_meeting_outputs_workflow.sql"
    if [[ $had_create != t ]]; then
      "${run[@]}" -c "revoke create on schema private from $owner"
      if "${run[@]}" -U "$owner" -f "$workflow" > "$tmp/denied" 2>&1; then exit 1; fi
      grep -q 'Meeting workflow installation privileges missing' "$tmp/denied"
      [[ $("${run[@]}" -c "select to_regprocedure('public.get_meeting_output_context()') is null") == t ]]
      "${run[@]}" -c "grant create on schema private to $owner"
    fi
    # A privileged installer may assume the existing object owner. Verify
    # that its higher privileges never become those of a public RPC.
    "${run[@]}" -U supabase_admin -f "$workflow"
    if [[ $had_create != t ]]; then "${run[@]}" -c "revoke create on schema private from $owner"; fi
    [[ $("${run[@]}" -c "begin; set local role authenticated;
       set local request.jwt.claim.sub='bb000000-0000-4000-8000-000000000011';
       select public.get_meeting_output('bb000000-0000-4000-8000-000000000021')->'points'->0->>'title'; rollback") == 'Existing body' ]]
    "${run[@]}" -U "$owner" -f "$dir/meeting_outputs_workflow_test.sql" > "$tmp/tap"
    awk '/^ok [0-9]+/ {if ($2 != ++n || tolower($0) ~ /# (skip|todo)/) bad=1}
         /^not ok/ {print; bad=1}
         /^1\.\.[0-9]+$/ {plan=substr($0,4)}
         END {if (!plan || n != plan || bad) exit 1; print n " assertions passed"}' "$tmp/tap"
    echo "private schema=$schema_owner; foundation and RPC owner=$owner; installer=supabase_admin"
    dropdb "$clone"
    clone=''
  done
done
