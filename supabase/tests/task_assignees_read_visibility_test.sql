begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

create function pg_temp.aid(label text) returns uuid language sql immutable
as $$ select md5('assignment-policy-test:' || label)::uuid $$;

insert into public.departments(id,name,slug)
values (pg_temp.aid('dept'),'Assignment policy department','assignment-policy-test');
insert into auth.users(id,email,aud,role,created_at,updated_at)
select pg_temp.aid(actor), 'assignment-policy-' || actor || '@example.invalid',
       'authenticated','authenticated',now(),now()
from unnest(array['supervisor','creator','teammate']) as actors(actor);

set local request.jwt.claim.role = 'service_role';
update public.profiles
set role = case when id = pg_temp.aid('supervisor') then 'department_supervisor'::public.app_role
                else 'employee'::public.app_role end,
    department_id = pg_temp.aid('dept'), is_active = true
where id in (pg_temp.aid('supervisor'),pg_temp.aid('creator'),pg_temp.aid('teammate'));

insert into public.tasks(id,title,department_id,created_by,planned_date,due_date)
values (pg_temp.aid('task'),'Creator visibility test',pg_temp.aid('dept'),
        pg_temp.aid('creator'),current_date,current_date);

set local role authenticated;
set local request.jwt.claim.role = 'authenticated';
select set_config('request.jwt.claim.sub', pg_temp.aid('supervisor')::text, true);
select ok(row_security_active('public.task_assignees') and row_security_active('public.tasks'),
  'assignment writes and parent reads exercise RLS');

with inserted as (
  insert into public.task_assignees(id,task_id,profile_id)
  values (pg_temp.aid('peer-link'),pg_temp.aid('task'),pg_temp.aid('teammate')) returning id
)
select is((select id from inserted), pg_temp.aid('peer-link'), 'supervisor inserts and reads back the assignment');

set local plan_cache_mode = force_generic_plan;
prepare list_members(uuid) as select profile_id from public.task_assignees where task_id=$1 order by profile_id;
prepare edit_link(uuid) as update public.task_assignees set profile_id=profile_id where id=$1 returning id;

select results_eq($$execute edit_link(pg_temp.aid('peer-link'))$$, $$select pg_temp.aid('peer-link')$$,
  'supervisor updates a visible assignment and receives its ID');
select set_config('request.jwt.claim.sub', pg_temp.aid('creator')::text, true);
select is((select id from public.tasks where id=pg_temp.aid('task')), pg_temp.aid('task'),
  'employee can read the task they created');
select is_empty($$execute list_members(pg_temp.aid('task'))$$, 'creator alone cannot read any assignments');
select is_empty($$execute edit_link(pg_temp.aid('peer-link'))$$, 'creator alone cannot update a hidden assignment');
select is_empty($$delete from public.task_assignees where id=pg_temp.aid('peer-link') returning id$$,
  'creator alone cannot delete a hidden assignment');

select set_config('request.jwt.claim.sub', pg_temp.aid('supervisor')::text, true);
insert into public.task_assignees(id,task_id,profile_id)
values (pg_temp.aid('own-link'),pg_temp.aid('task'),pg_temp.aid('creator'));
select set_config('request.jwt.claim.sub', pg_temp.aid('creator')::text, true);
select results_eq($$execute list_members(pg_temp.aid('task'))$$,
  $$select id from (values (pg_temp.aid('creator')), (pg_temp.aid('teammate'))) as members(id) order by id$$,
  'newly assigned employee sees both their own and their teammate''s assignment on the reused plan');
select is_empty($$execute edit_link(pg_temp.aid('peer-link'))$$, 'visibility of a teammate does not grant write access');

select set_config('request.jwt.claim.sub', pg_temp.aid('supervisor')::text, true);
with removed as (delete from public.task_assignees where id=pg_temp.aid('own-link') returning profile_id)
select is((select profile_id from removed),pg_temp.aid('creator'), 'supervisor deletes and reads back the revoked assignment');

select set_config('request.jwt.claim.sub', pg_temp.aid('creator')::text, true);
select is_empty($$execute list_members(pg_temp.aid('task'))$$, 'removing personal assignment immediately hides teammates');
select set_config('request.jwt.claim.sub', pg_temp.aid('teammate')::text, true);
select results_eq($$execute list_members(pg_temp.aid('task'))$$, $$select pg_temp.aid('teammate')$$,
  'same session returns only the remaining authorized row after subject switch');

deallocate list_members;
deallocate edit_link;
select * from finish();
rollback;
