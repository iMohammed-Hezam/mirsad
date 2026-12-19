begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir fixtures/weekly_publication.sql

create temporary table sample(name text primary key, rev uuid unique, request uuid default gen_random_uuid(), receipt jsonb);
grant select, update(receipt) on sample to authenticated;
insert into sample(name,rev) values
 ('full',pg_temp.pending_plan('2026-01-03',1,1,96)),
 ('partial',pg_temp.pending_plan('2026-01-01',1)),
 ('w54',pg_temp.pending_plan('2044-12-31',1)),
 ('routine',pg_temp.pending_plan('2026-01-10',0)),
 ('fault',pg_temp.pending_plan('2026-01-17',1,1,96)),
 ('limits',pg_temp.pending_plan('2026-01-24',2)),
 ('large',pg_temp.pending_plan('2026-01-31',5,25,96));
create function pg_temp.publish(k text, v bigint default 3) returns jsonb language sql as $$
  select public.approve_weekly_plan(rev,v,request) from pg_temp.sample where name=k
$$;

-- Use the same session_user as PostgREST. The goal approval trigger handles
-- authenticated requests differently from a database administrator's session.
select rolsuper as can_set_session_user from pg_roles where rolname=session_user \gset
\if :can_set_session_user
set local session authorization authenticator;
\endif
set local role authenticated;
select pg_temp.actor(3);
select throws_ok($$select pg_temp.publish('full')$$,'42501',null,'Preparing supervisor cannot approve');
select pg_temp.actor(4);
select throws_ok($$select pg_temp.publish('full')$$,'42501',null,'Employee cannot publish');
select pg_temp.actor(5);
select throws_ok($$select pg_temp.publish('full',2)$$,'PT409','WEEKLY_PLAN_VERSION_CONFLICT','Stale version rejected');
select throws_ok($$select public.approve_weekly_plan(rev,3,null) from pg_temp.sample where name='full'$$,'22023',null,'Request ID required');
explain (analyze,costs off,timing off) update pg_temp.sample set receipt=pg_temp.publish(name) where name='full';
select is(pg_temp.publish('full'),(select receipt from pg_temp.sample where name='full'),'Lost response retry returns original receipt');
select throws_ok($$select pg_temp.publish('full',4)$$,'23505',null,'Reused request cannot change expected version');
select throws_ok($$select public.approve_weekly_plan(a.rev,3,b.request) from pg_temp.sample a,pg_temp.sample b
  where a.name='partial' and b.name='full'$$,'23505',null,'Reused request cannot target a second revision');
select throws_ok($$select public.approve_weekly_plan(rev,3,gen_random_uuid()) from pg_temp.sample where name='full'$$,'PT409','WEEKLY_PLAN_VERSION_CONFLICT','New request with an old version cannot republish');
select pg_temp.actor(6);
select throws_ok($$select pg_temp.publish('full')$$,'23505',null,'Another reviewer cannot replay the original receipt');
reset role;
\if :can_set_session_user
reset session authorization;
\endif

create temporary view published_tasks as select s.name,i.schedule,i.assignee_id,i.objective_id,l.execution_date,t.*
  from sample s join public.weekly_plan_items i on i.revision_id=s.rev
  join public.weekly_plan_task_links l on l.item_id=i.id join public.tasks t on t.id=l.task_id;
create temporary view published_goals as select s.name,g.* from sample s
  join public.weekly_plan_objectives o on o.revision_id=s.rev join public.weekly_plan_goal_links l on l.objective_id=o.id
  join public.goals g on g.id=l.goal_id;
select is((select count(*) from published_goals where name='full'),1::bigint,'One real goal persisted');
select is((select count(*) from published_tasks where name='full'),11::bigint,'Two objective tasks plus daily and two-day routines persist exactly eleven tasks');
select is((select count(*) from published_tasks where name='full' and goal_id=(select id from published_goals where name='full')),2::bigint,'Two linked tasks use the published goal');
select is((select count(*) from published_tasks where name='full' and goal_id is null),9::bigint,'Nine routine occurrences are independent');
select results_eq($$select planned_date from published_tasks where name='full' and schedule='weekdays' order by 1$$,
  $$values (date '2026-01-03'),(date '2026-01-09')$$,'Selected dates are Saturday and Friday');
select results_eq($$select planned_date from published_tasks where name='full' and schedule='daily' order by 1$$,
  $$select date '2026-01-03'+n from generate_series(0,6)n$$,'Daily includes Friday');
select ok((select bool_and(planned_date=due_date and execution_date=due_date and department_id=pg_temp.wid(1)
  and executing_department_id=department_id and requesting_department_id=department_id and responsible_supervisor_id=pg_temp.wid(3)
  and created_by=responsible_supervisor_id and reviewed_by=pg_temp.wid(5) and approval_status='approved' and routing_status='not_required')
  from published_tasks where name='full'),'Local routing, actual reviewer, responsible supervisor and due dates preserved');
select is((select count(*) from published_tasks t join public.task_assignees a on a.task_id=t.id and a.profile_id=t.assignee_id
  where name='full'),11::bigint,'All authoritative assignments persisted');
select ok(exists(select 1 from published_tasks where name='full' and execution_mode='self' and assignee_id=responsible_supervisor_id),
  'Supervisor self-execution has its original responsible supervisor');
select is((select count(*) from published_tasks t join public.task_activity_events e on e.task_id=t.id
  and e.actor_id=pg_temp.wid(5) and e.subject_profile_id=t.assignee_id and e.event_type='assigned' where t.name='full'),11::bigint,
  'Assignment activity records the real management actor');
select is((select count(*) from published_tasks t join public.notifications n on n.task_id=t.id and n.notification_type='task_assigned'
  and n.recipient_id=t.assignee_id and n.actor_id=pg_temp.wid(5) where t.name='full'),11::bigint,'Exactly one transactional notification per assignee, including self-execution');
select ok((select approved_by=pg_temp.wid(5) and submitted_by=pg_temp.wid(3) and created_by=submitted_by and owner_id=pg_temp.wid(9)
  and approval_status='approved' from published_goals where name='full'),'Operational goal preserves owner, submitter and approver');
select results_eq($$select e.event_type::text,e.actor_id from published_goals g join public.goal_approval_events e on e.goal_id=g.id
  where g.name='full' order by e.event_type::text$$,$$values ('approved',pg_temp.wid(5)),('submitted',pg_temp.wid(3))$$,'Goal audit includes both authoritative actors');
-- The upgrade harness also runs this file against the historical 2.D schema.
select exists(select 1 from pg_attribute where attrelid='public.notifications'::regclass
  and attname='weekly_revision_id' and not attisdropped) as has_plan_notices \gset
\if :has_plan_notices
select results_eq($$select recipient_id from published_goals g join public.notifications n on n.goal_id=g.id
  where name='full' and n.notification_type='goal_approved'$$,$$select pg_temp.wid(3)$$,
  'Approval reaches the supervisor once and excludes the employee owner without goal access');
select results_eq($$select recipient_id from public.notifications where weekly_revision_id=(select rev from sample where name='full')
  and notification_type='weekly_plan_submitted' order by 1$$,$$select pg_temp.wid(n) from (values(5),(6)) p(n) order by 1$$,
  'Submission reaches exactly the two active independent managers');
select results_eq($$select recipient_id from public.notifications where weekly_revision_id=(select rev from sample where name='full')
  and notification_type='weekly_plan_approved'$$,$$select pg_temp.wid(3)$$,
  'Approval and receipt retries leave exactly one plan notification to its responsible supervisor');
savepoint recipient_settings;
update public.system_settings set goal_approver_mode='specific_users' where singleton;
insert into public.goal_approvers(profile_id,created_by) values(pg_temp.wid(5),pg_temp.wid(5));
insert into sample(name,rev) values ('limited_review',pg_temp.pending_plan('2026-04-04',1)),
  ('routine_review',pg_temp.pending_plan('2026-04-11',0));
select results_eq($$select recipient_id from public.notifications where weekly_revision_id=(select rev from sample where name='limited_review')$$,
  $$select pg_temp.wid(5)$$,'An objective plan notifies only a management goal approver');
select results_eq($$select recipient_id from public.notifications where weekly_revision_id=(select rev from sample where name='routine_review') order by 1$$,
  $$select pg_temp.wid(n) from (values(5),(6)) p(n) order by 1$$,'Routine-only review does not require goal approval privileges');
select pg_temp.actor(5);
select pg_temp.publish('routine_review');
select results_eq($$select recipient_id from public.notifications where weekly_revision_id=(select rev from sample where name='routine_review')
  and notification_type='weekly_plan_approved'$$,$$select pg_temp.wid(3)$$,'Routine-only approval notifies the supervisor without any goal');
select public.return_weekly_plan((select rev from sample where name='limited_review'),3,'Correct the date');
select results_eq($$select recipient_id, position('Correct the date' in message)>0 from public.notifications
  where weekly_revision_id=(select rev from sample where name='limited_review') and notification_type='weekly_plan_returned'$$,
  $$select pg_temp.wid(3),true$$,'Exactly the designated supervisor receives the return reason');
select throws_ok($$select public.return_weekly_plan((select rev from sample where name='limited_review'),3,'Correct the date')$$,
  'PT409','WEEKLY_PLAN_VERSION_CONFLICT','A repeated return cannot send another reason');
select pg_temp.actor(3);
insert into sample(name,rev) select 'limited_retry',id from public.revise_returned_weekly_plan(
  (select rev from sample where name='limited_review'),4);
select public.submit_weekly_plan((select rev from sample where name='limited_retry'),1);
select throws_ok($$select public.submit_weekly_plan((select rev from sample where name='limited_retry'),1)$$,
  'PT409','WEEKLY_PLAN_VERSION_CONFLICT','A repeated resubmission cannot send another notification');
select results_eq($$select recipient_id from public.notifications where weekly_revision_id=(select rev from sample where name='limited_retry')
  and notification_type='weekly_plan_resubmitted'$$,$$select pg_temp.wid(5)$$,'The resubmission notifies exactly one eligible reviewer');
select throws_ok($$select public.submit_weekly_plan((select rev from sample where name='routine_review'),2)$$,
  'PT409','WEEKLY_PLAN_VERSION_CONFLICT','An initial submission retry cannot notify management again');
select pg_temp.actor(8);
set local role authenticated;
select is((select count(*) from public.notifications where weekly_revision_id in (select rev from sample)),0::bigint,
  'Supervisor of another department cannot read the plan notifications');
reset role;
insert into public.goal_approvers(profile_id,created_by) values(pg_temp.wid(9),pg_temp.wid(5));
select pg_temp.actor(5);
select pg_temp.publish('limited_retry',2);
select pg_temp.actor(9);
set local role authenticated;
select is((select count(*) from public.notifications n join public.goals g on g.id=n.goal_id
  where n.notification_type='goal_approved' and g.start_date='2026-04-04' and g.owner_id=auth.uid()),1::bigint,
  'An explicitly authorized employee owner can read both their approval notification and its goal');
reset role;
delete from public.goal_approvers where profile_id=pg_temp.wid(9);
set local role authenticated;
select is((select count(*) from public.notifications where notification_type='goal_approved'),0::bigint,
  'Losing goal access also hides the old approval link from the recipient inbox');
reset role;
rollback to recipient_settings;
\else
select is((select count(*) from published_goals g join public.notifications n on n.goal_id=g.id and n.notification_type='goal_approved'
  where name='full' and n.recipient_id in (pg_temp.wid(3),pg_temp.wid(9))),2::bigint,'Goal approval notifications reach author and owner');
\endif
select is((select count(*) from published_goals g join public.notifications n on n.goal_id=g.id
  where g.name='full' and n.notification_type='goal_approval_submitted'),0::bigint,'Unified approval leaves no obsolete pending-review notification');
select ok((select bool_and(e.created_at = case when e.event_type='submitted' then g.submitted_at else g.approved_at end)
  from published_goals g join public.goal_approval_events e on e.goal_id=g.id where name='full'),
  'Goal audit timestamps match the authoritative submission and decision, even within a long transaction');
select ok((select r.version=4 and r.decision='approved' and r.reviewed_by=pg_temp.wid(5)
  from sample s join public.weekly_plan_revisions r on r.id=s.rev where name='full'),'Frozen revision stores the completed review');

select pg_temp.actor(5);
update public.system_settings set goal_approver_mode='specific_users' where singleton;
select throws_ok($$select pg_temp.publish('partial')$$,'42501',null,'Named-only goal approval honored');
select lives_ok($$select pg_temp.publish('routine')$$,'Routine-only plan does not require goal approval authority');
select is((select count(*) from published_goals where name='routine'),0::bigint,'Routine-only creates zero goals');
insert into public.goal_approvers(profile_id,created_by) values(pg_temp.wid(5),pg_temp.wid(5));
select public.operational_week_end(2026,1)=date '2026-01-02' as calendar_integrated \gset
\if :calendar_integrated
select lives_ok($$select pg_temp.publish('partial')$$,'Named management approver can publish a partial week');
select is((select end_date from published_goals where name='partial'),date '2026-01-02','Published W01 goal ends on first Friday');
select results_eq($$select planned_date from published_tasks where name='partial' and schedule='daily' order by 1$$,
  $$values (date '2026-01-01'),(date '2026-01-02')$$,'Only two daily occurrences in partial W01');
\else
select throws_ok($$select pg_temp.publish('partial')$$,'23514','Operational week calendar parity required','Uncorrected first week fails closed');
\endif
delete from public.goal_approvers where profile_id=pg_temp.wid(5);
update public.system_settings set goal_approval_enabled=false where singleton;
\if :calendar_integrated
select lives_ok($$select pg_temp.publish('w54')$$,'Valid W54 publishes with standalone goal approval disabled');
select ok((select week_number=54 and start_date=date '2044-12-31' and end_date=start_date and approval_status='approved'
  from published_goals where name='w54'),'Real weekly goal accepts W54');
select is((select count(*) from published_tasks where name='w54' and planned_date=date '2044-12-31'),3::bigint,'One routine and two linked tasks in one-day W54');
\else
select throws_ok($$select pg_temp.publish('w54')$$,'23514',null,'Baseline goal constraint blocks W54 without leaking publication effects');
select ok(not exists(select 1 from private.weekly_publications pub join sample s on s.rev=pub.revision_id where name='w54'),'Missing calendar dependency leaves no receipt');
\endif
select throws_ok($$select public.operational_week_start(2026,54)$$,'P0001',null,'Invalid W54 rejected by operational calendar');

update public.system_settings set goal_limit_per_period=1 where singleton;
select throws_ok($$select pg_temp.publish('limits')$$,'23514',null,'Existing period quota applies to auto-approved goals too');
select is((select count(*) from published_goals where name='limits'),0::bigint,'Quota rolls back all objectives');
update public.system_settings set goal_limit_per_period=15,goal_approval_enabled=true,goal_approver_mode='management' where singleton;

delete from public.profile_departments where profile_id=pg_temp.wid(7) and department_id=pg_temp.wid(1);
select throws_ok($$select pg_temp.publish('fault')$$,'23514',null,'Lost employee membership blocks publication');
insert into public.profile_departments(profile_id,department_id) values(pg_temp.wid(7),pg_temp.wid(1));
select set_config('request.jwt.claim.role','service_role',true);
update public.profiles set is_active=false where id=pg_temp.wid(4);
select pg_temp.actor(5);
select throws_ok($$select pg_temp.publish('fault')$$,'23514',null,'Disabled assignee cannot receive any occurrence');
select set_config('request.jwt.claim.role','service_role',true);
update public.profiles set is_active=true where id=pg_temp.wid(4);
update public.profiles set is_active=false where id=pg_temp.wid(5);
select pg_temp.actor(5);
select throws_ok($$select pg_temp.publish('full')$$,'42501',null,'Disabled reviewer cannot retrieve a previously successful receipt');
select set_config('request.jwt.claim.role','service_role',true);
update public.profiles set is_active=true where id=pg_temp.wid(5);
update public.profiles set is_active=false where id=pg_temp.wid(9);
select pg_temp.actor(5);
select throws_ok($$select pg_temp.publish('fault')$$,'23514',null,'Disabled goal owner blocks publication');
select set_config('request.jwt.claim.role','service_role',true);
update public.profiles set is_active=true where id=pg_temp.wid(9);
update public.profiles set role='management' where id=pg_temp.wid(3);
select pg_temp.actor(3);
select throws_ok($$select pg_temp.publish('fault')$$,'42501',null,'Promoted plan author cannot self-approve');
select pg_temp.actor(5);
select throws_ok($$select pg_temp.publish('fault')$$,'23514',null,'Responsible supervisor must remain eligible');
select set_config('request.jwt.claim.role','service_role',true);
update public.profiles set role='department_supervisor' where id=pg_temp.wid(3);
update public.departments set is_active=false where id=pg_temp.wid(1);
select pg_temp.actor(5);
select throws_ok($$select pg_temp.publish('fault')$$,'42501',null,'Disabled department blocked');
update public.departments set is_active=true where id=pg_temp.wid(1);

create function pg_temp.effects() returns bigint[] language sql as $$
  select array[(select count(*) from public.goals),(select count(*) from public.tasks),(select count(*) from public.task_assignees),
    (select count(*) from public.notifications),(select count(*) from public.task_activity_events),(select count(*) from public.goal_approval_events),
    (select count(*) from public.weekly_plan_task_links),(select count(*) from public.weekly_plan_goal_links),(select count(*) from private.weekly_publications)]
$$;
create temporary table before_effects as select pg_temp.effects() counts;
create function pg_temp.fail_third_task() returns trigger language plpgsql as $$
begin
  if new.department_id=pg_temp.wid(1) and new.planned_date between date '2026-01-17' and date '2026-01-23'
     and (select count(*) from public.tasks where department_id=new.department_id
       and planned_date between date '2026-01-17' and date '2026-01-23')=2 then
    raise exception 'Injected third task failure';
  end if;
  return new;
end;
$$;
create trigger test_fail_third_task before insert on public.tasks for each row execute function pg_temp.fail_third_task();
select throws_ok($$select pg_temp.publish('fault')$$,'P0001','Injected third task failure','Two real tasks exist before the third insert fails');
select is(pg_temp.effects(),(select counts from before_effects),'No partial task, goal, mapping, audit, receipt or notification survives');
drop trigger test_fail_third_task on public.tasks;

-- Fail deliberately inside the assignment-notification stage after both the
-- task rows and all assignments/activity have been written in this transaction.
create function pg_temp.fail_publication() returns trigger language plpgsql as $$
begin
  if new.notification_type='task_assigned' then
    if (select count(*) from pg_temp.published_tasks where name='fault')<>11 then raise exception 'fixture not reached'; end if;
    raise exception 'Injected notification failure';
  end if;
  return new;
end;
$$;
create trigger test_fail_weekly_notification before insert on public.notifications for each row execute function pg_temp.fail_publication();
select throws_ok($$select pg_temp.publish('fault')$$,'P0001','Injected notification failure','Failure occurs after all eleven tasks were created');
select is(pg_temp.effects(),(select counts from before_effects),'All nine affected stores return to their exact previous row counts');
select ok((select r.decision is null and r.version=3 from public.weekly_plan_revisions r join sample s on s.rev=r.id where name='fault'),
  'Failed approval leaves submitted version pending');
drop trigger test_fail_weekly_notification on public.notifications;
select lives_ok($$select pg_temp.publish('fault')$$,'Same request succeeds after rollback');

-- EXPLAIN ANALYZE measures the RPC, including triggers, and executes it once.
explain (analyze, costs off, timing off) select pg_temp.publish('large');
select is((select count(*) from published_tasks where name='large'),187::bigint,'Large measurement published ten linked and 177 routine tasks');
select is((select count(*) from published_goals where name='large'),5::bigint,'Large measurement persisted five goals');
-- Existing manual workflow on the final schema, including both notification
-- stages. It still makes a separate supervisor submission and management decision.
select pg_temp.actor(3);
set local role authenticated;
insert into public.goals(id,title,goal_type,year,month,quarter,week_number,department_id,owner_id,start_date,end_date)
  values(pg_temp.wid(80),'Standalone goal','weekly',2026,3,1,public.operational_week_number(date '2026-03-14'),
    pg_temp.wid(1),pg_temp.wid(3),'2026-03-14','2026-03-20');
select lives_ok($$select public.submit_goal_for_approval(pg_temp.wid(80))$$,'Standalone supervisor submission still works');
select pg_temp.actor(5);
select is((select count(*) from public.notifications where goal_id=pg_temp.wid(80)
  and recipient_id=auth.uid() and notification_type='goal_approval_submitted'),1::bigint,'Normal manual submission still notifies management');
select lives_ok($$select public.review_goal_approval(pg_temp.wid(80),'approved','')$$,'Standalone management goal approval still works');
reset role;
select is((select count(*) from public.goal_approval_events where goal_id=pg_temp.wid(80)),2::bigint,'Manual goal retains submitted and approved events');
select results_eq($$select total_tasks,completed_tasks,progress_percentage from public.get_goal_progress((select id from published_goals where name='full'))$$,
  $$select 2::bigint,0::bigint,0::numeric$$,'Operational goal progress excludes all nine routine occurrences');
update public.tasks set status='completed',completed_at=clock_timestamp() where id=(select id from published_tasks where name='full' and title='Linked supervisor');
select results_eq($$select total_tasks,completed_tasks,progress_percentage from public.get_goal_progress((select id from published_goals where name='full'))$$,
  $$select 2::bigint,1::bigint,50::numeric$$,'Existing automatic progress reflects one completed objective task');
select ok(exists(select 1 from published_tasks where name='full' and execution_mode='self' and status='completed'
  and created_by=pg_temp.wid(3) and reviewed_by=pg_temp.wid(5)),
  'Supervisor contribution report counts self-executed work under its author');
-- The authorized hard-delete contract runs only against fixtures in this
-- rollback-only local transaction. Publication history must survive it.
select set_config('request.jwt.claim.role','service_role',true);
update public.profiles set role='super_admin',department_id=null where id=pg_temp.wid(8);
insert into public.support_access_sessions(super_admin_id,reason,started_at,expires_at)
  values(pg_temp.wid(8),'Local publication cleanup test',now()-interval '1 minute',now()+interval '30 minutes');
update private.runtime_environment set environment_name='staging',demo_cleanup_enabled=true where singleton;
set local role service_role;
select lives_ok($$select public.service_clear_staging_demo_activity(pg_temp.wid(8),'clear','Local fixture cleanup')$$,
  'Authorized audited physical cleanup still works with published plans');
reset role;
select is((select count(*) from public.weekly_plan_task_links l join public.weekly_plan_items i on i.id=l.item_id
  join sample s on s.rev=i.revision_id join public.deletion_audit_logs a on a.entity_id=l.published_task_id and a.entity_type='task'
  where s.name='full' and l.task_id is null and a.delete_mode='hard'),11::bigint,'All eleven historical task IDs still resolve to the hard-deletion audit');
select is((select count(*) from public.weekly_plan_goal_links l join public.weekly_plan_objectives o on o.id=l.objective_id
  join sample s on s.rev=o.revision_id join public.deletion_audit_logs a on a.entity_id=l.published_goal_id and a.entity_type='goal'
  where s.name='full' and l.goal_id is null and a.delete_mode='hard'),1::bigint,'Historical goal ID survives authorized hard deletion');
select pg_temp.actor(5);
set local role authenticated;
select is(pg_temp.publish('full'),(select receipt from pg_temp.sample where name='full'),'Replay after cleanup returns original receipt without republishing');
reset role;
select is((select count(*) from public.tasks),0::bigint,'Retry after cleanup creates no replacement tasks');
select * from finish();
rollback;
