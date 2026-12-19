#!/usr/bin/env bash
# Run inside a disposable, local PostgreSQL test instance. The template must be
# idle and contain the merged baseline migrations, but not the meeting feature.
# Usage: bash meeting_outputs_foundation_ownership.sh <baseline_database>
set -euo pipefail
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS
export PGHOST=/var/run/postgresql PGUSER=supabase_admin PGDATABASE=template1
tests=$(cd "$(dirname "$0")" && pwd)
migration="$tests/../migrations/202612190003_meeting_outputs_foundation.sql"
base=${1:?Supply an idle local baseline database}
[[ $base =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ ]]
psql_cmd=(psql -XwqAt -v ON_ERROR_STOP=1)
baseline_ready=$("${psql_cmd[@]}" -d "$base" -c "select inet_client_addr() is null
  and to_regclass('private.meeting_outputs') is null and to_regclass('public.tasks') is not null
  and to_regprocedure('public.operational_week_start(integer,integer)') is not null")
[[ $baseline_ready == t ]]
scratch=$(mktemp -d)
clone=''
cleanup() {
  if [[ -n $clone ]]; then dropdb "$clone"; fi
  rm -rf "$scratch"
}
trap cleanup EXIT

# Keep session A's create transaction open while session B commits another
# meeting for the same department, week, date and supervisor.
concurrent_creates() {
  local first=ca400000-0000-4000-8000-000000000001
  local second=ca400000-0000-4000-8000-000000000002
  local actor=ca400000-0000-4000-8000-000000000003
  local marker writer_pid
  "${run[@]}" -U "$executor" -v actor="$actor" <<'SQL'
insert into auth.users(id,email,aud,role,created_at,updated_at)
values(:'actor','concurrent-meeting@example.invalid','authenticated','authenticated',now(),now());
SQL
  cat > "$scratch/create_meeting.sql" <<'SQL'
begin;
set local lock_timeout='5s';
insert into private.meeting_outputs(id,department_id,week_start)
select :'meeting',id,'2026-01-01' from public.departments where slug='meeting-upgrade-control';
insert into private.meeting_output_copies(output_id,kind,owner_id,meeting_date)
values(:'meeting','working',:'actor','2026-03-03');
insert into private.meeting_output_points(output_id,copy_kind,title) values(:'meeting','working',:'meeting');
insert into private.meeting_output_request_receipts(actor_id,request_id,operation,output_id,request_digest,result_meta)
values(:'actor',gen_random_uuid(),'create',:'meeting',repeat('c',64),'{}');
set constraints all immediate;
SQL
  mkfifo "$scratch/session_in" "$scratch/session_out"
  "${run[@]}" -U "$executor" -v meeting="$first" -v actor="$actor" < "$scratch/session_in" > "$scratch/session_out" &
  writer_pid=$!
  exec 8>"$scratch/session_in" 9<"$scratch/session_out"
  printf '%s\n' "\\i $scratch/create_meeting.sql" '\echo READY' >&8
  if ! read -r -t 15 marker <&9 || [[ $marker != READY ]] ||
     ! "${run[@]}" -U "$executor" -v meeting="$second" -v actor="$actor" -f "$scratch/create_meeting.sql" -c 'commit'; then
    if kill -0 "$writer_pid" 2>/dev/null; then
      printf '%s\n' 'rollback;' '\q' >&8
    fi
    exec 8>&- 9<&-
    wait "$writer_pid" || true
    return 1
  fi
  printf '%s\n' 'commit;' '\q' >&8
  exec 8>&- 9<&-
  wait "$writer_pid"
  [[ $("${run[@]}" -U "$executor" -c "select count(*)=2 from private.meeting_outputs h
    join private.meeting_output_copies c on c.output_id=h.id and c.kind='working'
    join private.meeting_output_points p on p.output_id=h.id and p.copy_kind=c.kind
    join private.meeting_output_request_receipts r on r.output_id=h.id and r.operation='create'
    where h.id in ('$first','$second') and h.review_state='unsubmitted' and p.position=1 and p.title=h.id::text") == t ]]
  echo 'Concurrent same-week same-date creates committed with independent points and receipts'
}

for schema_owner in postgres supabase_admin; do
  for executor in postgres supabase_admin; do
    candidate="meeting_upgrade_${RANDOM}_$$"
    createdb -O postgres -T "$base" "$candidate"
    clone=$candidate
    run=("${psql_cmd[@]}" -d "$clone")
    # Ownership variance is a fixture on the clone only. Preserve a pre-upgrade
    # business row to check that installing the new objects leaves it intact.
    "${run[@]}" -v owner="$schema_owner" <<'SQL'
alter schema private owner to :"owner";
insert into public.departments(name,slug) values ('Existing department','meeting-upgrade-control');
SQL
    old_create=$("${run[@]}" -v role="$executor" -c "select has_schema_privilege('$executor','private','CREATE')")
    if [[ $old_create != t ]]; then
      if "${run[@]}" -U "$executor" -f "$migration" > "$scratch/denied" 2>&1; then
        echo 'Unexpected creation without schema CREATE' >&2; exit 1
      fi
      grep -q 'Meeting Outputs requires a trusted migration owner' "$scratch/denied"
      [[ $("${run[@]}" -c "select to_regclass('private.meeting_outputs') is null") == t ]]
      # The trusted owner authorizes DDL on THIS clone for the duration of
      # installation only. USAGE is a separate runtime prerequisite.
      "${run[@]}" -U "$schema_owner" -c "grant usage, create on schema private to $executor"
    fi
    "${run[@]}" -U "$executor" -f "$migration"
    if [[ $old_create != t ]]; then
      "${run[@]}" -U "$schema_owner" -c "revoke create on schema private from $executor"
    fi
    catalog=$("${run[@]}" -c "select
      (select nspowner::regrole::text='$schema_owner' from pg_namespace where nspname='private')
      and (select count(*)=4 and bool_and(relowner::regrole::text='$executor' and relrowsecurity)
           from pg_class where relnamespace='private'::regnamespace and relkind='r' and relname like 'meeting_output%')
      and (select count(*)>0 and bool_and(proowner::regrole::text='$executor' and not prosecdef
               and proconfig @> array['search_path=\"\"'])
           from pg_proc where pronamespace='private'::regnamespace and proname like 'meeting_output%')
      and exists (select 1 from public.departments where slug='meeting-upgrade-control')
      and has_schema_privilege('$executor','private','usage')
      and has_column_privilege('$executor','public.departments','id','references')
      and has_column_privilege('$executor','public.profiles','id','references')
      and has_function_privilege('$executor','public.operational_week_start(integer,integer)','execute')")
    [[ $catalog == t ]]
    "${run[@]}" -U "$executor" -f "$tests/meeting_outputs_foundation_test.sql" > "$scratch/results"
    awk '/^ok [0-9]+/ {if ($2 != ++n || tolower($0) ~ /# (skip|todo)/) bad=1}
         /^not ok/ {print; bad=1}
         /^1\.\.[0-9]+$/ {plan=substr($0,4)}
         END {if (!plan || n != plan || bad) exit 1; print n " TAP assertions passed"}' "$scratch/results"
    echo "private owner=$schema_owner; installer/runtime=$executor; original CREATE=$old_create; catalog and upgrade passed"
    if [[ $schema_owner == postgres && $executor == postgres ]]; then concurrent_creates; fi
    dropdb "$clone"
    clone=''
  done
done
