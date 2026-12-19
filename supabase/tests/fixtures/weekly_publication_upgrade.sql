-- Executed by weekly_plan_publication_upgrade.sh against each freshly migrated clone.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir weekly_publication.sql

select is(p.proowner::regrole::text, 'postgres', 'Retained owner of ' || p.oid::regprocedure)
from pg_proc p where p.oid in ('public.record_goal_approval_transition()'::regprocedure,
  'public.create_task_assignment_notifications(uuid)'::regprocedure, 'public.validate_task_assignee_scope()'::regprocedure)
order by p.proname;
select ok(p.prosecdef and p.proconfig @> array['search_path=""'], 'Locked definer ' || p.oid::regprocedure)
from pg_proc p where p.oid in ('public.record_goal_approval_transition()'::regprocedure,
  'public.create_task_assignment_notifications(uuid)'::regprocedure, 'public.validate_task_assignee_scope()'::regprocedure,
  'public.approve_weekly_plan(uuid,bigint,uuid)'::regprocedure, 'private.is_publishing_weekly_goal(uuid)'::regprocedure)
order by p.proname;
create temporary view helpers as select * from pg_proc where oid in
  ('private.is_publishing_weekly_goal(uuid)'::regprocedure, 'private.notify_created_task_assignees(uuid[])'::regprocedure);
select is(proowner::regrole::text, :'migration_role', 'New helper owner ' || proname) from helpers order by proname;
select ok(not prosecdef, 'Notification helper still uses invoker privileges') from helpers where proname='notify_created_task_assignees';
select ok(not exists(select 1 from helpers h cross join lateral aclexplode(coalesce(h.proacl,acldefault('f',h.proowner))) a
  where a.grantee=0 and a.privilege_type='EXECUTE'), 'Neither helper grants PUBLIC execute');
select ok(not has_schema_privilege(r.oid,'private','usage')
  and not exists(select 1 from helpers h where has_function_privilege(r.oid,h.oid,'execute'))
  and not has_any_column_privilege(r.oid,'private.weekly_publications','select'),
  'No private schema usage, helper execution or receipt read for ' || r.rolname)
from pg_roles r where rolname in ('anon','authenticated','service_role','authenticator') order by rolname;
set local role anon;
select throws_ok($$select private.is_publishing_weekly_goal(null)$$,'42501',null,'Anonymous direct call denied');
reset role;
set local role authenticated;
select throws_ok($$select private.notify_created_task_assignees(array[]::uuid[])$$,'42501',null,'Authenticated direct call denied');
reset role;
set local role service_role;
select throws_ok($$select private.is_publishing_weekly_goal(null)$$,'42501',null,'Service API direct call denied');
reset role;
select ok(has_schema_privilege(p.proowner,'private','usage') and has_function_privilege(p.proowner,e.helper,'execute'),
  e.caller || ' can invoke ' || e.helper)
from (values ('public.record_goal_approval_transition()'::regprocedure,'private.is_publishing_weekly_goal(uuid)'::regprocedure),
  ('public.create_task_assignment_notifications(uuid)'::regprocedure,'private.notify_created_task_assignees(uuid[])'::regprocedure),
  ('public.validate_task_assignee_scope()'::regprocedure,'private.weekly_plan_eligible_assignee(uuid,uuid,uuid)'::regprocedure),
  ('public.approve_weekly_plan(uuid,bigint,uuid)'::regprocedure,'private.weekly_plan_eligible_assignee(uuid,uuid,uuid)'::regprocedure),
  ('public.approve_weekly_plan(uuid,bigint,uuid)'::regprocedure,'private.weekly_plan_contains_date(date,date)'::regprocedure),
  ('public.approve_weekly_plan(uuid,bigint,uuid)'::regprocedure,'private.notify_created_task_assignees(uuid[])'::regprocedure),
  ('public.approve_weekly_plan(uuid,bigint,uuid)'::regprocedure,'private.is_publishing_weekly_goal(uuid)'::regprocedure)
) e(caller,helper) join pg_proc p on p.oid=e.caller order by p.proname,e.helper::text;
select ok(has_column_privilege(proowner,'private.weekly_publications','revision_id','select')
  and has_column_privilege(proowner,'private.weekly_publications','reviewer_id','select'),
  'Assignment trigger can read its two receipt fields')
from pg_proc where oid='public.validate_task_assignee_scope()'::regprocedure;

create temporary table upgrade_revisions as
  select pg_temp.pending_plan('2026-03-07',1) mixed, pg_temp.pending_plan('2026-03-14',0) routine;
grant select on upgrade_revisions to authenticated;
create function pg_temp.manual_goal(n integer, starts date) returns void language sql as $$
  insert into public.goals(id,title,goal_type,year,quarter,month,week_number,department_id,owner_id,start_date,end_date)
  values(pg_temp.wid(n),'Upgrade manual goal','weekly',2026,1,3,public.operational_week_number(starts),
    pg_temp.wid(1),pg_temp.wid(3),starts,starts+6)
$$;

update public.system_settings set goal_approval_enabled=false,goal_limit_per_period=1 where singleton;
set local session authorization authenticator;
set local role authenticated;
select pg_temp.actor(3);
select lives_ok($$select pg_temp.manual_goal(80,'2026-03-21')$$,'Manual auto-approved insert still works');
select throws_ok($$select pg_temp.manual_goal(81,'2026-03-21')$$,'23514',null,'Second auto-approved insert hits quota');
select is((select count(*) from public.goals where start_date='2026-03-21' and approval_status='approved'),1::bigint,
  'Exactly one auto-approved goal persisted');
reset role;
reset session authorization;
update public.system_settings set goal_approval_enabled=true where singleton;
set local session authorization authenticator;
set local role authenticated;
select pg_temp.actor(3);
select pg_temp.manual_goal(82,'2026-03-28');
select lives_ok($$select public.submit_goal_for_approval(pg_temp.wid(82))$$,'Manual submission under original definer');
select is((select approval_status::text from public.goals where id=pg_temp.wid(82)),'pending','Manual goal is pending');
select lives_ok($$select public.create_task_with_assignees('Upgrade assigned task','',pg_temp.wid(1),null,null,
  '2026-03-28','2026-03-28','medium','not_started','employee',array[pg_temp.wid(4)],false,null)$$,'Normal task RPC succeeds');
select pg_temp.actor(5);
select lives_ok($$select public.approve_weekly_plan(mixed,3,gen_random_uuid()) from upgrade_revisions$$,'Mixed weekly publication');
select lives_ok($$select public.approve_weekly_plan(routine,3,gen_random_uuid()) from upgrade_revisions$$,'Routine-only publication');
reset role;
reset session authorization;
select is((select count(*) from public.tasks t join public.task_assignees a on a.task_id=t.id
  join public.notifications n on n.task_id=t.id and n.recipient_id=a.profile_id
  where t.title='Upgrade assigned task' and a.profile_id=pg_temp.wid(4) and n.actor_id=pg_temp.wid(3)
    and n.notification_type='task_assigned'),1::bigint,'One manual task, assignment and notification for its employee');
select is((select count(*) from public.weekly_plan_task_links l join public.weekly_plan_items i on i.id=l.item_id
  where i.revision_id=(select routine from upgrade_revisions) and l.task_id is not null),7::bigint,
  'Routine-only publication persisted seven tasks independently of objective approval');
select results_eq($$select g.goal_count,g.task_count,count(t.task_id) from private.weekly_publications g
  join public.weekly_plan_items i on i.revision_id=g.revision_id join public.weekly_plan_task_links t on t.item_id=i.id
  group by g.revision_id,g.goal_count,g.task_count order by g.goal_count$$,
  $$values (0,7,7::bigint),(1,9,9::bigint)$$,'Receipt counts match real routine and mixed publication mappings');
select * from finish();
rollback;
