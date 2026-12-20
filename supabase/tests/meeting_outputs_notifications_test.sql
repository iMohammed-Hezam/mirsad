begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
create function pg_temp.uid(n int) returns uuid language sql immutable as $$
  select md5('meeting notification test '||n)::uuid
$$;
create function pg_temp.actor(n int) returns void language sql as $$
  select set_config('request.jwt.claim.sub',pg_temp.uid(n)::text,true)
$$;
create function pg_temp.err(command text) returns text language plpgsql as $$
begin execute command; return 'SUCCESS';
exception when others then return sqlstate||' '||sqlerrm;
end $$;
insert into public.departments(id,name,slug) select pg_temp.uid(i),'Notify '||i,'notify-test-'||i from generate_series(1,2) i;
insert into auth.users(id,email,aud,role,created_at,updated_at)
select pg_temp.uid(i),'notify-'||i||'@example.invalid','authenticated','authenticated',now(),now() from generate_series(11,17) i;
set local request.jwt.claim.role='service_role';
update public.profiles p set role=x.role::public.app_role, department_id=pg_temp.uid(x.dept),is_active=x.active
from (values (11,'department_supervisor',1,true),(12,'department_supervisor',2,true),(13,'management',null,true),
 (14,'management',null,true),(15,'management',null,false),(16,'employee',1,true),(17,'super_admin',null,true)) x(i,role,dept,active)
where p.id=pg_temp.uid(x.i);
insert into public.profile_departments(profile_id,department_id) values(pg_temp.uid(12),pg_temp.uid(1)) on conflict do nothing;
set local request.jwt.claim.role='authenticated';
-- Controlled failure on the second reviewer's insert, after candidate fanout.
create function pg_temp.inject_failure() returns trigger language plpgsql as $$
begin
  if current_setting('test.notify_fail',true)='yes' and new.recipient_id=pg_temp.uid(14) then
    raise exception 'TEST_NOTIFICATION_FAILURE';
  end if;
  return new;
end $$;
create trigger test_notify before insert on public.notifications for each row execute function pg_temp.inject_failure();
select is((select tgenabled::text from pg_trigger where tgrelid='private.meeting_output_copies'::regclass
  and tgname='deliver_meeting_output_notifications'),'D','Delivery ships disabled');
set local role authenticated;
select pg_temp.actor(11);
create temp table sample(k text primary key,id uuid,receipt jsonb);
create function pg_temp.draft(label text) returns uuid language plpgsql as $$
declare mid uuid;
begin
 mid := (public.create_meeting_output_with_name('2044-12-31','2026-04-03',gen_random_uuid(),'خاص '||label)->>'meeting_id')::uuid;
 insert into sample values(label,mid,null);
 perform public.save_meeting_output_working(mid,0,'2026-04-03',
   jsonb_build_array(jsonb_build_object('client_id',gen_random_uuid(),'title','نقطة خاصة')),gen_random_uuid());
 return mid;
end $$;
create function pg_temp.mid(label text) returns uuid language sql stable as $$select id from sample where k=label$$;
select pg_temp.draft('inactive');
select public.submit_meeting_output(pg_temp.mid('inactive'),1,gen_random_uuid());
select pg_temp.actor(13);
select public.review_meeting_output(pg_temp.mid('inactive'),1,'approve',null,gen_random_uuid());
reset role;
select is((select count(*) from public.notifications where meeting_id=pg_temp.mid('inactive')),0::bigint,'Disabled workflow sends no events');
alter table private.meeting_output_copies enable trigger deliver_meeting_output_notifications;
set local role authenticated;
select pg_temp.actor(11);
select pg_temp.draft('primary'),pg_temp.draft('sibling');
reset role;
select is((select count(*) from public.notifications where meeting_id is not null),0::bigint,'Creating and saving private drafts does not publish');
set local role authenticated;
select pg_temp.actor(11);
set local test.notify_fail='yes';
select is(pg_temp.err($q$select public.submit_meeting_output(pg_temp.mid('primary'),1,pg_temp.uid(101))$q$),'P0001 TEST_NOTIFICATION_FAILURE','Delivery failure propagates to caller');
set local test.notify_fail='no';
select ok((public.get_meeting_output(pg_temp.mid('primary'))->>'edit_version')='1'
  and public.get_meeting_output(pg_temp.mid('primary'))->>'public_ordinal' is null,'Failed delivery rolls back version and ordinal');
reset role;
select ok(not exists(select from private.meeting_output_request_receipts where request_id=pg_temp.uid(101))
 and not exists(select from public.notifications where meeting_id is not null),'Failure rolls back receipts and deliveries');
set local role authenticated;
select pg_temp.actor(11);
update sample set receipt=public.submit_meeting_output(id,1,pg_temp.uid(101)) where k='primary';
select is(public.submit_meeting_output(pg_temp.mid('primary'),1,pg_temp.uid(101)),(select receipt from sample where k='primary'),'Submit replay returns identical receipt');
select public.submit_meeting_output(pg_temp.mid('sibling'),1,gen_random_uuid());
reset role;
select is((select array_agg(recipient_id order by recipient_id) from public.notifications where meeting_id=pg_temp.mid('primary')),
  (select array_agg(pg_temp.uid(n) order by pg_temp.uid(n)) from unnest(array[13,14]) n),'Only the two active management reviewers receive one event each');
select is((select count(*) from public.notifications where meeting_id=pg_temp.mid('sibling') and submission_no=1),2::bigint,'Independent same-week meeting delivers independently');
set local request.jwt.claim.role='service_role';
update public.profiles set is_active=false where id=pg_temp.uid(11);
set local request.jwt.claim.role='authenticated';
set local role authenticated;
select pg_temp.actor(13);
select is(pg_temp.err($q$select public.review_meeting_output(pg_temp.mid('primary'),1,'return','ملاحظة خاصة',pg_temp.uid(102))$q$),
 'PT409 MEETING_NOTIFICATION_NO_RECIPIENT','Inactive submitting supervisor rolls back mandatory return');
select is(public.get_meeting_output(pg_temp.mid('primary'))->>'review_state','pending','Failed return retains pending submission');
reset role;
set local request.jwt.claim.role='service_role';
update public.profiles set is_active=true where id=pg_temp.uid(11);
set local request.jwt.claim.role='authenticated';
set local role authenticated;
select pg_temp.actor(13);
update sample set receipt=public.review_meeting_output(id,1,'return','ملاحظة خاصة',pg_temp.uid(102)) where k='primary';
select is(public.review_meeting_output(pg_temp.mid('primary'),1,'return','ملاحظة خاصة',pg_temp.uid(102)),
 (select receipt from sample where k='primary'),'Return retry preserves response');
select pg_temp.actor(12);
select is((select count(*) from public.notifications where meeting_id=pg_temp.mid('primary')),0::bigint,'Additional membership cannot read notifications');
select pg_temp.actor(11);
select is((select count(*) from public.notifications where meeting_id=pg_temp.mid('primary') and notification_type='meeting_output_returned'
 and submission_no=1),1::bigint,'Author sees own return exactly once');
select is(public.get_meeting_output(pg_temp.mid('primary'))->>'return_note','ملاحظة خاصة','Authorized current detail supplies the return note');
select public.begin_meeting_output_edit(pg_temp.mid('primary'),gen_random_uuid());
select public.save_meeting_output_working_with_name(pg_temp.mid('primary'),3,'2026-04-03',
 jsonb_build_array(jsonb_build_object('point_id',public.get_meeting_output(pg_temp.mid('primary'))#>>'{points,0,point_id}','title','عنوان سري')),gen_random_uuid(),'تعديل خاص');
reset role;
select ok(not exists(select from public.notifications where meeting_id=pg_temp.mid('primary')
 and (title||message) ~ 'خاص|سري') and (select count(*)=3 from public.notifications where meeting_id=pg_temp.mid('primary')),
 'Working edits and management note stay out of inbox content');
set local request.jwt.claim.role='service_role';
update public.profiles set is_active=false where id in(pg_temp.uid(13),pg_temp.uid(14));
set local request.jwt.claim.role='authenticated';
set local role authenticated;
select pg_temp.actor(11);
select is(pg_temp.err($q$select public.submit_meeting_output(pg_temp.mid('primary'),4,pg_temp.uid(103))$q$),
 'PT409 MEETING_NOTIFICATION_NO_RECIPIENT','Missing all reviewers blocks resubmit atomically');
reset role;
set local request.jwt.claim.role='service_role';
update public.profiles set is_active=true where id in(pg_temp.uid(13),pg_temp.uid(14));
set local request.jwt.claim.role='authenticated';
set local role authenticated;
select pg_temp.actor(11);
select public.submit_meeting_output(pg_temp.mid('primary'),4,pg_temp.uid(103));
select pg_temp.actor(13);
select public.review_meeting_output(pg_temp.mid('primary'),2,'return','إعادة ثانية',gen_random_uuid());
select pg_temp.actor(11);
select public.begin_meeting_output_edit(pg_temp.mid('primary'),gen_random_uuid());
select public.submit_meeting_output(pg_temp.mid('primary'),6,gen_random_uuid());
select pg_temp.actor(13);
select public.review_meeting_output(pg_temp.mid('primary'),3,'approve',null,gen_random_uuid());
select pg_temp.actor(11);
select is(public.get_approved_meeting_output(pg_temp.mid('primary'))->>'display_name','تعديل خاص','Approval remains final and retrieves reviewed name');
select is((select array_agg(submission_no order by submission_no) from public.notifications where meeting_id=pg_temp.mid('primary')),
 array[1,2,3]::bigint[],'Supervisor inbox contains two returns and final approval only');
update public.notifications set read_at=now() where meeting_id=pg_temp.mid('primary') and submission_no=3;
select ok((select read_at is not null from public.notifications where meeting_id=pg_temp.mid('primary') and submission_no=3),'Authorized recipient can mark approved delivery read');
reset role;
select is((select array_agg(submission_no order by submission_no) from public.notifications where meeting_id=pg_temp.mid('primary')
 and notification_type='meeting_output_resubmitted'),array[2,2,3,3]::bigint[],'Resubmissions fan out once per reviewer and number');
set local request.jwt.claim.role='service_role';
update public.profiles set department_id=pg_temp.uid(2) where id=pg_temp.uid(11);
set local request.jwt.claim.role='authenticated';
set local role authenticated;
select pg_temp.actor(11);
select is((select count(*) from public.notifications where meeting_id=pg_temp.mid('primary')),0::bigint,'Primary department transfer hides historical events');
with changed as (update public.notifications set read_at=now() where meeting_id=pg_temp.mid('primary') returning id)
 select is(count(*),0::bigint,'Revoked recipient cannot mark an old delivery read') from changed;
reset role;
select ok(not exists(select from public.notifications where recipient_id=pg_temp.uid(11) and notification_type='meeting_output_returned' and read_at is not null),
 'Hidden returns retain original unread state');
select ok(exists(select from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='notifications'),
 'Realtime keeps the existing RLS-protected inbox publication');
-- Assert the shared contract rejects malformed tuples before any FK lookup.
create function pg_temp.invalid(event public.app_notification_type, goal uuid,task uuid,weekly uuid,meeting uuid,num bigint,msg uuid) returns text
language plpgsql as $$
declare failed text;
begin
 insert into public.notifications(notification_type,recipient_id,title,message,goal_id,task_id,weekly_revision_id,meeting_id,submission_no,task_message_id)
 values(event,pg_temp.uid(13),'Test','Test',goal,task,weekly,meeting,num,msg);
 if not found then return 'SUPPRESSED'; end if;
 return 'SUCCESS';
exception when others then get stacked diagnostics failed=constraint_name; return failed;
end $$;
select is(pg_temp.invalid(event::public.app_notification_type,
 case when g then pg_temp.uid(99) end,case when t then pg_temp.uid(99) end,case when w then pg_temp.uid(99) end,
 case when m then pg_temp.mid('primary') end,num,case when msg then pg_temp.uid(99) end),
 'notifications_single_entity_check',label)
from (values
 ('Missing entity','meeting_output_approved',false,false,false,false,1,false),
 ('Two entities','meeting_output_returned',false,true,false,true,1,false),
 ('Goal event on meeting','goal_approval_submitted',false,false,false,true,1,false),
 ('Task event on meeting','task_assigned',false,false,false,true,1,false),
 ('Weekly event on meeting','weekly_plan_returned',false,false,false,true,1,false),
 ('Meeting event on weekly revision','meeting_output_submitted',false,false,true,false,null,false),
 ('Meeting event on goal','meeting_output_submitted',true,false,false,false,null,false),
 ('Meeting event on task','meeting_output_submitted',false,true,false,false,null,false),
 ('Meeting with message FK','meeting_output_returned',false,false,false,true,1,true),
 ('Weekly with message FK','weekly_plan_returned',false,false,true,false,null,true),
 ('Legacy task cannot carry submission number','task_assigned',false,true,false,false,1,false),
 ('Submission number required','meeting_output_submitted',false,false,false,true,null,false),
 ('Submission number positive','meeting_output_submitted',false,false,false,true,0,false),
 ('Goal event requires goal FK','goal_approval_submitted',false,true,false,false,null,false),
 ('Task event requires task FK','task_assigned',true,false,false,false,null,false)
 ) f(label,event,g,t,w,m,num,msg);
select is(pg_temp.invalid('goal_approved',null,null,null,pg_temp.mid('primary'),1,null),
 'SUPPRESSED','Existing goal trigger still suppresses delivery without an eligible goal');
select is(pg_temp.invalid('meeting_output_submitted',null,null,null,pg_temp.mid('primary'),1,null),
 'notifications_meeting_event_recipient_idx','Unique key rejects duplicate even from a privileged producer');
set local request.jwt.claim.role='service_role';
update public.profiles set role='hr' where id=pg_temp.uid(13);
set local request.jwt.claim.role='authenticated';
set local role authenticated;
select pg_temp.actor(13);
select is((select count(*) from public.notifications where meeting_id is not null),0::bigint,'Management demotion hides historical reviewer inbox');
with changed as (update public.notifications set read_at=now() where meeting_id is not null returning id)
 select is(count(*),0::bigint,'Demoted manager cannot mark historical rows read') from changed;
select ok(not has_table_privilege('authenticated','public.notifications','INSERT')
 and not has_column_privilege('authenticated','public.notifications','submission_no','UPDATE')
 and not has_column_privilege('authenticated','public.notifications','meeting_id','UPDATE'),
 'Inbox clients cannot manufacture or retarget deliveries');
reset role;
select ok((select bool_and(p.proowner=c.relowner and p.proconfig @> array['search_path=""']
 and not has_function_privilege('anon',p.oid,'EXECUTE')
 and has_function_privilege('authenticated',p.oid,'EXECUTE')=(p.proname='meeting_inbox_visible'))
 from pg_proc p cross join pg_class c where p.pronamespace='private'::regnamespace
 and p.proname like 'meeting_inbox_%' and c.oid='private.meeting_outputs'::regclass),
 'Private helpers use the trusted meeting owner, pinned path and restricted ACLs');


select * from finish();
rollback;
