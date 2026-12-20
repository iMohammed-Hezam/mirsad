#!/usr/bin/env bash
# Run inside the isolated PostgreSQL container with an idle, migrated template.
set -euo pipefail
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS
export PGHOST=/var/run/postgresql PGUSER=supabase_admin PGDATABASE=template1
base=${1:?Supply an isolated local template with Phase 2.B installed}
[[ $base =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ ]]
psql_cmd=(psql -XwqAt -v ON_ERROR_STOP=1)
[[ $("${psql_cmd[@]}" -d "$base" -c "select inet_client_addr() is null and to_regclass('private.meeting_name_ordinals') is null and to_regprocedure('public.submit_meeting_output(uuid,bigint,uuid)') is not null") == t ]]
db="meeting_names_upgrade_${RANDOM}_$$"
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
createdb -O postgres -T "$base" "$db"
trap 'dropdb "$db"; rm -f "$tmp"' EXIT
dir=$(cd "$(dirname "$0")" && pwd)
"${psql_cmd[@]}" -d "$db" -v naming="$dir/../migrations/202612190006_meeting_output_names.sql" > "$tmp" <<'SQL'
begin;
create extension if not exists pgtap with schema extensions;
insert into public.departments(name,slug) values('Upgrade','meeting-name-upgrade') returning id as dep \gset
insert into auth.users(id,email,aud,role,created_at,updated_at)
  values(gen_random_uuid(),'upgrade-names@example.invalid','authenticated','authenticated',now(),now()) returning id as author \gset
insert into auth.users(id,email,aud,role,created_at,updated_at)
  values(gen_random_uuid(),'upgrade-review@example.invalid','authenticated','authenticated',now(),now()) returning id as manager \gset
set local request.jwt.claim.role='service_role';
update public.profiles set role='department_supervisor',department_id=:'dep',is_active=true where id=:'author';
update public.profiles set role='management',is_active=true where id=:'manager';
set local role authenticated;
set local request.jwt.claim.sub=:'author';
create temp table old_meetings(label text primary key,id uuid,request uuid,receipt jsonb);
insert into old_meetings(label,request) select label,gen_random_uuid() from unnest(array['draft','pending','returned','approved']) label;
update old_meetings set receipt=public.create_meeting_output('2044-12-31','2026-01-01',request);
update old_meetings set id=(receipt->>'meeting_id')::uuid;
select public.save_meeting_output_working(id,0,'2026-01-01',jsonb_build_array(jsonb_build_object('client_id',gen_random_uuid(),'title',label)),gen_random_uuid()) from old_meetings;
select public.submit_meeting_output(id,1,gen_random_uuid()) from old_meetings where label<>'draft';
set local request.jwt.claim.sub=:'manager';
select public.review_meeting_output(id,1,'return','revise',gen_random_uuid()) from old_meetings where label='returned';
select public.review_meeting_output(id,1,'approve',null,gen_random_uuid()) from old_meetings where label='approved';
set local request.jwt.claim.sub=:'author';
select public.begin_meeting_output_edit(id,gen_random_uuid()) from old_meetings where label='returned';
reset role;
create temp table before_upgrade as
  select 'header' as entity,to_jsonb(h) as body from private.meeting_outputs h union all
  select 'copy',to_jsonb(c) from private.meeting_output_copies c union all
  select 'point',to_jsonb(p) from private.meeting_output_points p union all
  select 'receipt',to_jsonb(r) from private.meeting_output_request_receipts r;
commit;

\i :naming

begin;
select plan(6);
with after_upgrade as (
  select 'header' as entity,to_jsonb(h) as body from private.meeting_outputs h union all
  select 'copy',to_jsonb(c)-'meeting_name' from private.meeting_output_copies c union all
  select 'point',to_jsonb(p) from private.meeting_output_points p union all
  select 'receipt',to_jsonb(r) from private.meeting_output_request_receipts r
)
select ok(not exists((table before_upgrade except all table after_upgrade)
           union all (table after_upgrade except all table before_upgrade)),
  'All prior headers, slots, points, timestamps, versions and receipts are preserved');
select ok(not exists(select from private.meeting_output_copies where meeting_name is not null),'All old copies begin unnamed');
select is((select array_agg(o.public_ordinal order by h.created_at,h.id) from private.meeting_name_ordinals o
  join private.meeting_outputs h on o.meeting_id=h.id where h.department_id=:'dep'),array[1,2,3]::bigint[],
  'Deterministic backfill includes the three public meetings exactly once');
set local role authenticated;
set local request.jwt.claim.sub=:'author';
select ok((select bool_and(public.create_meeting_output_with_name('2044-12-31','2026-01-01',request,' ')=receipt) from old_meetings),
  'Pre-upgrade create receipts replay through the new RPC');
select is((select public.get_meeting_output(id)->>'public_ordinal' from old_meetings where label='draft'),null::text,'Old draft does not consume an ordinal');
select public.submit_meeting_output(id,1,gen_random_uuid()) from old_meetings where label='draft';
select is((select public.get_meeting_output(id)->>'display_name' from old_meetings where label='draft'),
  'مخرجات الاجتماع الرابع – الأسبوع 54','First new submission continues the seeded sequence');
select * from finish();
rollback;
SQL
awk '/^ok [0-9]+/ {if ($2 != ++n || tolower($0) ~ /# (skip|todo)/) bad=1; print}
     /^not ok/ {print; bad=1}
     /^1\.\.[0-9]+$/ {plan=substr($0,4)}
     END {if (!plan || n != plan || bad) exit 1}' "$tmp"
