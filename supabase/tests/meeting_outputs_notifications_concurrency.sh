#!/usr/bin/env bash
# Inside disposable local PostgreSQL: bash meeting_outputs_notifications_concurrency.sh IDLE_TEMPLATE
set -euo pipefail
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS
export PGHOST=/var/run/postgresql PGUSER=supabase_admin PGDATABASE=template1
base=${1:?Supply an idle migrated local database}
[[ $base =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ ]]
sql=(psql -XwqAt -v ON_ERROR_STOP=1)
[[ $("${sql[@]}" -d "$base" -c "select inet_client_addr() is null and exists(select from pg_trigger
  where tgrelid='private.meeting_output_copies'::regclass and tgname='deliver_meeting_output_notifications' and tgenabled='D')") == t ]]
db="meeting_notify_race_${RANDOM}_$$"
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
createdb -T "$base" -O postgres "$db"
trap 'dropdb "$db"; rm -r "$tmp"' EXIT
meeting=$("${sql[@]}" -d "$db" <<'SQL'
begin;
insert into public.departments(id,name,slug) values(md5('notify-race-dept')::uuid,'Race','notify-race');
insert into auth.users(id,email,aud,role,created_at,updated_at)
select md5('notify-race-'||n)::uuid,'notify-race-'||n||'@example.invalid','authenticated','authenticated',now(),now() from generate_series(1,3) n;
set local request.jwt.claim.role='service_role';
update public.profiles set role=case when n=1 then 'department_supervisor' else 'management' end::public.app_role,
 department_id=case when n=1 then md5('notify-race-dept')::uuid end,is_active=true
from generate_series(1,3) n where id=md5('notify-race-'||n)::uuid;
alter table private.meeting_output_copies enable trigger deliver_meeting_output_notifications;
set local role authenticated;
select md5('notify-race-1')::uuid as actor \gset
set local request.jwt.claim.sub=:'actor';
select public.create_meeting_output('2044-12-31','2026-12-01',gen_random_uuid())->>'meeting_id' as meeting \gset
select public.save_meeting_output_working(:'meeting',0,'2026-12-01',jsonb_build_array(jsonb_build_object('title','same key','client_id',gen_random_uuid())),gen_random_uuid()) as receipt \gset
select :'meeting';
commit;
SQL
)
for operation in submit approve; do
  if [[ $operation == submit ]]; then
    actor=1
    call="public.submit_meeting_output('$meeting',1,md5('notify-submit')::uuid)"
  else
    actor=2
    call="public.review_meeting_output('$meeting',1,'approve',null,md5('notify-approve')::uuid)"
  fi
  cat > "$tmp/race.sql" <<SQL
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub',md5('notify-race-$actor')::uuid::text,true);
select $call;
select pg_sleep(0.04);
commit;
SQL
  pgbench --no-vacuum -c 8 -j 4 -t 1 -f "$tmp/race.sql" "$db"
done
actual=$("${sql[@]}" -d "$db" -v mid="$meeting" <<'SQL'
select (select count(*)=2 and count(distinct recipient_id)=2 from public.notifications
        where meeting_id=:'mid' and submission_no=1 and notification_type='meeting_output_submitted')
   and (select count(*)=1 from public.notifications where meeting_id=:'mid' and notification_type='meeting_output_approved'
        and submission_no=1 and recipient_id=md5('notify-race-1')::uuid)
   and (select count(*)=2 from private.meeting_output_request_receipts where output_id=:'mid' and operation in ('submit','approve'))
   and (select review_state='approved' and submission_no=1 from private.meeting_outputs where id=:'mid');
SQL
)
[[ $actual == t ]]
echo 'Concurrent retries committed two transition receipts and three intended deliveries.'
