#!/usr/bin/env bash
# Run inside the isolated PostgreSQL container with an idle, migrated template.
set -euo pipefail
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS
export PGHOST=/var/run/postgresql PGUSER=supabase_admin PGDATABASE=template1
base=${1:?Supply an isolated local template with Meeting Outputs naming installed}
[[ $base =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ ]]
psql_cmd=(psql -XwqAt -v ON_ERROR_STOP=1)
[[ $("${psql_cmd[@]}" -d "$base" -c "select inet_client_addr() is null and to_regclass('private.meeting_name_ordinals') is not null") == t ]]
db="meeting_names_race_${RANDOM}_$$"
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
createdb -O postgres -T "$base" "$db"
trap 'dropdb "$db"; rm -r "$tmp"' EXIT
"${psql_cmd[@]}" -d "$db" <<'SQL'
begin;
insert into public.departments(id,name,slug) values('b1000000-0000-4000-8000-000000000001','Concurrent names','names-race');
insert into auth.users(id,email,aud,role,created_at,updated_at)
values('b1000000-0000-4000-8000-000000000011','names-race@example.invalid','authenticated','authenticated',now(),now());
set local request.jwt.claim.role='service_role';
update public.profiles set role='department_supervisor',department_id='b1000000-0000-4000-8000-000000000001',is_active=true
where id='b1000000-0000-4000-8000-000000000011';
commit;
SQL
cat > "$tmp/race.sql" <<'SQL'
begin;
set local role authenticated;
set local request.jwt.claim.sub='b1000000-0000-4000-8000-000000000011';
select public.create_meeting_output_with_name('2044-12-31','2026-01-01',gen_random_uuid(),null)->>'meeting_id' as id \gset
select public.save_meeting_output_working(:id,0,'2026-01-01',jsonb_build_array(jsonb_build_object('client_id',gen_random_uuid(),'title','same date')),gen_random_uuid());
select public.submit_meeting_output(:id,1,gen_random_uuid());
-- Hold the counter row until commit while the other clients submit independent meetings.
select pg_sleep(0.05);
commit;
SQL
pgbench --no-vacuum -M extended -c 12 -j 4 -t 2 -f "$tmp/race.sql" "$db"
actual=$("${psql_cmd[@]}" -d "$db" <<'SQL'
select count(*)=24 and count(distinct h.id)=24 and count(distinct o.public_ordinal)=24
  and min(o.public_ordinal)=1 and max(o.public_ordinal)=24 and min(c.last_ordinal)=24
  and bool_and(h.review_state='pending' and h.submission_no=1)
from private.meeting_outputs h join private.meeting_name_ordinals o on o.meeting_id=h.id
join private.meeting_name_counters c on c.department_id=o.department_id and c.week_start=o.week_start
where h.department_id='b1000000-0000-4000-8000-000000000001';
SQL
)
[[ $actual == t ]]
echo '24 independent first submissions allocated distinct consecutive ordinals.'
