#!/usr/bin/env bash
# Run inside a disposable local Supabase PostgreSQL instance. Clone only the
# migrated schemas. No source data, settings or fixture rows are modified.
set -euo pipefail
export PGHOST=${PGHOST:-/var/run/postgresql}
source_db=${PGDATABASE:-postgres}
[[ $PGHOST == /* && $source_db =~ ^[a-zA-Z0-9_]+$ ]] || exit 2
export PGUSER=supabase_admin
scratch=$(mktemp -d)
clone="munjaz_publication_${RANDOM}_$$"
tests=$(cd "$(dirname "$0")" && pwd)
first_pid=''
second_pid=''
createdb --template=template0 "$clone"
cleanup() {
  if [[ -n $second_pid ]]; then kill "$second_pid" 2>/dev/null || true; fi
  if [[ -n $first_pid ]]; then kill "$first_pid" 2>/dev/null || true; fi
  dropdb --force "$clone"
  rm -rf "$scratch"
}
trap cleanup EXIT
sql=(psql -XwqAt -v ON_ERROR_STOP=1 -d "$clone")
"${sql[@]}" -c 'drop schema public; create schema extensions; create extension pgcrypto with schema extensions;'
pg_dump -Fc --schema-only -n public -n auth -n private "$source_db" | pg_restore --exit-on-error -d "$clone"
"${sql[@]}" -v fixture="$tests/fixtures/weekly_publication.sql" >"$scratch/setup" <<'SQL'
begin;
insert into public.system_settings default values;
\i :fixture
select pg_temp.pending_plan(d::date,1) from unnest(array[
  '2026-02-07','2026-02-14','2026-02-21','2026-02-28','2026-03-07','2026-03-14','2026-03-21','2026-03-28','2026-04-11']) d;
select pg_temp.actor(3);
select id as draft from public.create_weekly_plan(pg_temp.wid(1),'2026-04-04') \gset
select public.save_weekly_plan_draft(:'draft',1,'[]',jsonb_build_array(jsonb_build_object(
  'title','Concurrent submissions','assignee_id',pg_temp.wid(4),'schedule','daily')));
commit;
SQL
supervisor=$("${sql[@]}" -c "select id from public.profiles where role='department_supervisor' and email='weekly-publication-3@example.invalid'")
manager=$("${sql[@]}" -c "select id from public.profiles where email='weekly-publication-5@example.invalid'")
other=$("${sql[@]}" -c "select id from public.profiles where email='weekly-publication-6@example.invalid'")
department=$("${sql[@]}" -c "select department_id from public.profiles where id='$supervisor'")

wait_for() {
  for ((i=0;i<120;i++)); do
    if [[ $("${sql[@]}" -c "$1") == t ]]; then return; fi
    sleep 0.05
  done
  cat "$scratch"/{first,second}.log >&2
  return 1
}
race() {
  local week=$1 left=$2 right=$3 expected_error=$4 expected=$5 rev
  rev=$("${sql[@]}" -c "select r.id from public.weekly_plan_revisions r join public.weekly_plans p on p.id=r.plan_id where p.week_start='$week'")
  local a="approve-a-$$" b="approve-b-$$"
  local approval="select public.approve_weekly_plan('$rev',3,gen_random_uuid());"
  local send_back="select public.return_weekly_plan('$rev',3,'Revise schedule');"
  local manual="insert into public.goals(title,goal_type,year,quarter,month,week_number,department_id,owner_id,start_date,end_date)
    values ('Independent manual goal','weekly',2026,1,extract(month from date '$week'),public.operational_week_number(date '$week'),
    '$department','$supervisor',date '$week',date '$week'+6);
    select public.submit_goal_for_approval(id) from public.goals where department_id='$department'
      and start_date=date '$week' and title='Independent manual goal' and approval_status='draft';"
  write_action() {
    local operation=$1 reviewer=$2 action
    case "$operation" in
      submit) action="select public.submit_weekly_plan('$rev',2);"; reviewer=$supervisor ;;
      approve) action=$approval ;;
      return) action=$send_back ;;
      manual) action=$manual; reviewer=$supervisor ;;
    esac
    printf '%s\n' 'begin;' "set local statement_timeout='20s';" 'set local session authorization authenticator;' \
      'set local role authenticated;' "set local request.jwt.claim.role='authenticated';" \
      "set local request.jwt.claim.sub='$reviewer';" "$action"
  }
  mkfifo "$scratch/input"
  exec 3<>"$scratch/input"
  PGAPPNAME="$a" "${sql[@]}" <"$scratch/input" 3>&- >"$scratch/first.log" 2>&1 &
  first_pid=$!
  write_action "$left" "$manager" >&3
  printf "select 'winner_ready';\n" >&3
  wait_for "select exists(select 1 from pg_stat_activity where application_name='$a' and state='idle in transaction' and query like '%winner_ready%')"
  { echo '\set VERBOSITY verbose'; write_action "$right" "$other"; echo 'commit;'; } >"$scratch/attempt"
  PGAPPNAME="$b" "${sql[@]}" -f "$scratch/attempt" 3>&- >"$scratch/second.log" 2>&1 &
  second_pid=$!
  wait_for "select exists(select 1 from pg_stat_activity a join pg_stat_activity b on b.pid=any(pg_blocking_pids(a.pid))
    where a.application_name='$b' and b.application_name='$a')"
  printf 'commit;\n\\q\n' >&3
  wait "$first_pid"
  first_pid=''
  if wait "$second_pid"; then echo 'Expected competing operation to fail' >&2; return 1; fi
  second_pid=''
  if ! grep -q "$expected_error:" "$scratch/second.log"; then cat "$scratch/second.log" >&2; return 1; fi
  exec 3>&-
  rm "$scratch/input"
  local persisted
  persisted=$("${sql[@]}" -c "select coalesce(r.decision,'pending'),
    (select count(*) from private.weekly_publications where revision_id=r.id),
    (select count(*) from public.goals where start_date=p.week_start),
    (select count(*) from public.tasks where planned_date between p.week_start and p.week_start+6),
    (select count(*) from public.weekly_plan_goal_links l join public.weekly_plan_objectives o on o.id=l.objective_id where o.revision_id=r.id)
    from public.weekly_plan_revisions r join public.weekly_plans p on p.id=r.plan_id where r.id='$rev'")
  [[ $persisted == "$expected" ]] || { echo "Unexpected persisted rows: $persisted" >&2; return 1; }
  echo "ok - $left vs $right ($week), waited on lock, $expected_error, persisted $persisted"
}
race 2026-02-07 approve approve PT409 'approved|1|1|9|1'
race 2026-02-14 return approve PT409 'returned|0|0|0|0'
race 2026-02-21 approve return PT409 'approved|1|1|9|1'
race 2026-03-28 return return PT409 'returned|0|0|0|0'
race 2026-04-04 submit submit PT409 'pending|0|0|0|0'
race 2026-04-11 return submit PT409 'returned|0|0|0|0'
# This is the real app insert shape (approval_status omitted). With goal
# approval disabled, even this auto-approved manual insert must take the quota lock.
"${sql[@]}" -c 'update public.system_settings set goal_approval_enabled=false,goal_limit_per_period=1 where singleton'
race 2026-02-28 manual approve 23514 'pending|0|1|0|0'
race 2026-03-07 approve manual 23514 'approved|1|1|9|1'

# With ordinary approval enabled, a manual draft consumes capacity when the
# supervisor submits it. Exercise the same race at that transition.
"${sql[@]}" -c 'update public.system_settings set goal_approval_enabled=true where singleton'
race 2026-03-14 manual approve 23514 'pending|0|1|0|0'
race 2026-03-21 approve manual 23514 'approved|1|1|9|1'
