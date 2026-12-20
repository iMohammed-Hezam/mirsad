#!/usr/bin/env bash
# Run in a disposable local server, against a combined planning + meeting names template.
set -euo pipefail
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS
export PGHOST=/var/run/postgresql PGUSER=supabase_admin PGDATABASE=template1
base=${1:?Supply an idle pre-notification template}
[[ $base =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ ]]
dir=$(cd "$(dirname "$0")" && pwd)
sql=(psql -XwqAt -v ON_ERROR_STOP=1)
[[ $("${sql[@]}" -d "$base" -c "select inet_client_addr() is null and to_regclass('private.meeting_name_ordinals') is not null
 and to_regclass('public.weekly_plan_revisions') is not null and not exists(select from pg_attribute
 where attrelid='public.notifications'::regclass and attname='meeting_id')") == t ]]
db="meeting_notify_upgrade_${RANDOM}_$$"
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
createdb -O postgres -T "$base" "$db"
trap 'dropdb "$db"; rm -r "$tmp"' EXIT
run=("${sql[@]}" -U postgres -d "$db")
"${run[@]}" -v fixture="$dir/fixtures/weekly_publication.sql" <<'SQL'
begin;
\i :fixture
select pg_temp.pending_plan('2044-12-31',1) as rev \gset
select pg_temp.actor(5);
set local role authenticated;
select public.approve_weekly_plan(:'rev',3,gen_random_uuid());
commit;
SQL
snapshot="select count(*),md5(string_agg((to_jsonb(n)-'meeting_id'-'submission_no')::text,'/' order by id))
 from public.notifications n"
before=$("${run[@]}" -c "$snapshot")
[[ $("${run[@]}" -c 'select count(goal_id)>0 and count(task_id)>0 and count(weekly_revision_id)>0 from public.notifications') == t ]]
"${run[@]}" -f "$dir/../migrations/202612190007_meeting_notification_types.sql"
# This combination was accepted by the old constraint. The new migration must
# reject it without changing historical records, policies or application objects.
bad=$("${run[@]}" -c "insert into public.notifications(notification_type,recipient_id,task_id,title,message)
 select 'goal_rejected',recipient_id,task_id,'mismatch','legacy fixture' from public.notifications
 where task_id is not null limit 1 returning id")
before_bad=$("${run[@]}" -c "$snapshot")
migration="$dir/../migrations/202612190008_meeting_notifications.sql"
if "${run[@]}" -f "$migration" > "$tmp/denied" 2>&1; then exit 1; fi
grep -q 'Existing notification type/entity mismatch' "$tmp/denied"
[[ $("${run[@]}" -c "$snapshot") == "$before_bad" ]]
[[ $("${run[@]}" -c "select not exists(select from pg_attribute where attrelid='public.notifications'::regclass and attname='meeting_id')
 and to_regprocedure('private.meeting_inbox_deliver()') is null") == t ]]
"${run[@]}" -c "delete from public.notifications where id='$bad'::uuid"
"${run[@]}" -f "$migration"
[[ $("${run[@]}" -c "$snapshot") == "$before" ]]
[[ $("${run[@]}" -c "select count(meeting_id)=0 and count(submission_no)=0 from public.notifications") == t ]]
echo 'Populated goal, task and weekly notification histories retained; mismatched legacy data failed atomically.'
