#!/usr/bin/env bash
# Run against the migrated, disposable local pgTAP database. Two authenticated
# writers at different isolation levels contend with the first writer’s row lock.
set -euo pipefail
socket=${PGHOST:-/var/run/postgresql}
database=${PGDATABASE:-postgres}
[[ $socket == /* && $database =~ ^[a-zA-Z0-9_]+$ ]] || exit 2
psql=(psql -XwqAt -h "$socket" -d "$database" -v ON_ERROR_STOP=1)
scratch=$(mktemp -d)
read -r dept actor < <("${psql[@]}" -F ' ' -c 'select gen_random_uuid(),gen_random_uuid()')
first="weekly-first-$dept"
second="weekly-second-$dept"
writer_pid=
reader_pid=
serial_pid=
cleanup() {
  if [[ -n $serial_pid ]]; then kill "$serial_pid" 2>/dev/null || true; fi
  if [[ -n $reader_pid ]]; then kill "$reader_pid" 2>/dev/null || true; fi
  if [[ -n $writer_pid ]]; then kill "$writer_pid" 2>/dev/null || true; fi
  "${psql[@]}" -v dept="$dept" -v actor="$actor" <<'SQL'
begin;
delete from public.weekly_plan_items where revision_id in
  (select r.id from public.weekly_plan_revisions r join public.weekly_plans p on p.id=r.plan_id where p.department_id=:'dept');
delete from public.weekly_plan_revisions where plan_id in (select id from public.weekly_plans where department_id=:'dept');
delete from public.weekly_plans where department_id=:'dept';
delete from public.weekly_plan_supervisors where department_id=:'dept';
delete from public.profile_departments where profile_id=:'actor';
delete from public.profiles where id=:'actor';
delete from auth.users where id=:'actor';
delete from public.departments where id=:'dept';
commit;
SQL
  rm -rf "$scratch"
}
trap cleanup EXIT

revision=$("${psql[@]}" -v dept="$dept" -v actor="$actor" <<'SQL'
begin;
insert into public.departments(id,name,slug) values (:'dept','Concurrency fixture','cw-'||left(:'dept',8));
insert into auth.users(id,email,aud,role,created_at,updated_at)
values (:'actor',:'actor'||'@example.invalid','authenticated','authenticated',now(),now());
set local request.jwt.claim.role = 'service_role';
update public.profiles set role='department_supervisor',department_id=:'dept',is_active=true where id=:'actor';
set local role authenticated;
set local request.jwt.claim.role = 'authenticated';
set local request.jwt.claim.sub = :'actor';
select id from public.create_weekly_plan(:'dept','2026-01-03');
commit;
SQL
)
session=("${psql[@]}" -v actor="$actor" -v rev="$revision")
mkfifo "$scratch/first.in"
exec 3<>"$scratch/first.in"
PGAPPNAME="$first" "${session[@]}" <"$scratch/first.in" 3>&- >"$scratch/first.log" 2>&1 &
writer_pid=$!
cat >&3 <<'SQL'
begin;
set local role authenticated;
set local request.jwt.claim.role = 'authenticated';
set local request.jwt.claim.sub = :'actor';
select version from public.save_weekly_plan_draft(:'rev',1,'[]','[{"title":"First writer","schedule":"daily"}]');
SQL

wait_for() {
  local condition=$1
  for ((attempt=0; attempt<100; attempt++)); do
    if [[ $("${psql[@]}" -c "$condition") == t ]]; then return; fi
    sleep 0.05
  done
  echo 'Concurrent database sessions did not reach the expected lock state' >&2
  return 1
}
wait_for "select exists(select 1 from pg_stat_activity where application_name='$first' and state='idle in transaction' and query like '%save_weekly_plan_draft%')"
PGAPPNAME="$second" "${session[@]}" 3>&- >"$scratch/second.log" 2>&1 <<'SQL' &
\set VERBOSITY verbose
begin;
set local statement_timeout='20s';
set local role authenticated;
set local request.jwt.claim.role = 'authenticated';
set local request.jwt.claim.sub = :'actor';
select version from public.save_weekly_plan_draft(:'rev',1,'[]','[{"title":"Second writer","schedule":"daily"}]');
commit;
SQL
reader_pid=$!
wait_for "select exists(select 1 from pg_stat_activity a join pg_stat_activity b on b.pid=any(pg_blocking_pids(a.pid)) where a.application_name='$second' and b.application_name='$first')"
# This writer takes a repeatable-read snapshot before the winner commits.
# PostgreSQL itself must still report a serialization failure.
PGAPPNAME="$second-rr" "${session[@]}" 3>&- >"$scratch/serialization.log" 2>&1 <<'SQL' &
\set VERBOSITY verbose
begin isolation level repeatable read;
set local statement_timeout='20s';
set local role authenticated;
set local request.jwt.claim.role = 'authenticated';
set local request.jwt.claim.sub = :'actor';
select version from public.save_weekly_plan_draft(:'rev',1,'[]','[]');
commit;
SQL
serial_pid=$!
wait_for "select exists(select 1 from pg_stat_activity where application_name='$second-rr' and wait_event_type='Lock')"
printf 'commit;\n\\q\n' >&3
wait "$writer_pid"
writer_pid=
if wait "$reader_pid"; then echo 'Stale concurrent save succeeded' >&2; exit 1; fi
reader_pid=
if ! grep -Eq 'PT409:[[:space:]]+WEEKLY_PLAN_VERSION_CONFLICT' "$scratch/second.log"; then
  cat "$scratch/second.log" >&2
  exit 1
fi
if wait "$serial_pid"; then echo 'Repeatable-read writer unexpectedly committed' >&2; exit 1; fi
serial_pid=
grep -Eq '40001:[[:space:]]+could not serialize access' "$scratch/serialization.log"
echo 'ok - PostgreSQL repeatable-read conflict retains its native SQLSTATE 40001'
persisted=$("${psql[@]}" -v rev="$revision" <<'SQL'
select r.version,count(i.id),min(i.title) from public.weekly_plan_revisions r
left join public.weekly_plan_items i on i.revision_id=r.id where r.id=:'rev' group by r.version;
SQL
)
[[ $persisted == '2|1|First writer' ]]
echo 'ok - overlapping saves serialize; one commits, stale writer gets PT409, committed content is intact'
