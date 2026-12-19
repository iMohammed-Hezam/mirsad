begin;
set local search_path=pg_catalog;

-- Keep shared objects under their existing owners. Private helpers are installed
-- under the same trusted role as the meeting RPCs, even with a different installer.
select set_config('meeting_install.executor',current_user,true);
do $$
declare
  owner_name name := (select relowner::regrole::text from pg_class where oid='private.meeting_outputs'::regclass);
begin
  if current_user not in ('postgres','supabase_admin') or owner_name not in ('postgres','supabase_admin')
     or not pg_has_role(current_user,owner_name,'SET')
     or not has_schema_privilege(owner_name,'private','USAGE')
     or not has_schema_privilege(owner_name,'private','CREATE')
     or exists(select from pg_roles where rolname in ('anon','authenticated','authenticator','service_role')
               and pg_has_role(oid,owner_name,'MEMBER')) then
    raise exception using errcode='42501',message='Meeting notification installer requires a trusted meeting owner';
  end if;
end $$;

lock table public.notifications in access exclusive mode;
-- The previous constraint tied weekly events to revisions but did not pair
-- goal/task types with their FK. Never rewrite incompatible historical rows.
do $$
begin
  if exists(select from public.notifications where
       (goal_id is not null and split_part(notification_type::text,'_',1)<>'goal')
    or (task_id is not null and split_part(notification_type::text,'_',1)<>'task')) then
    raise exception using errcode='23514',message='Existing notification type/entity mismatch; reconcile separately';
  end if;
end $$;
alter table public.notifications
  add column meeting_id uuid references private.meeting_outputs(id) on delete restrict,
  add column submission_no bigint,
  drop constraint notifications_single_entity_check,
  add constraint notifications_single_entity_check check (
    num_nonnulls(goal_id,task_id,weekly_revision_id,meeting_id)=1
    and (meeting_id is null)=(submission_no is null)
    and (submission_no is null or submission_no>0)
    and ((weekly_revision_id is null and meeting_id is null) or task_message_id is null)
    and case
      when goal_id is not null then split_part(notification_type::text,'_',1)='goal'
      when task_id is not null then split_part(notification_type::text,'_',1)='task'
      when weekly_revision_id is not null then notification_type in
        ('weekly_plan_submitted','weekly_plan_resubmitted','weekly_plan_returned','weekly_plan_approved')
      else notification_type in
        ('meeting_output_submitted','meeting_output_resubmitted','meeting_output_returned','meeting_output_approved')
    end
  );
create unique index notifications_meeting_event_recipient_idx
  on public.notifications(meeting_id,submission_no,notification_type,recipient_id) where meeting_id is not null;

do $$
declare
  owner_name name := (select relowner::regrole::text from pg_class where oid='private.meeting_outputs'::regclass);
begin
  execute format('set local role %I',owner_name);
  if not has_schema_privilege(current_user,'private','CREATE')
     or not has_schema_privilege(current_user,'private','USAGE')
     or not has_schema_privilege(current_user,'public','USAGE')
     or not has_schema_privilege(current_user,'auth','USAGE')
     or not has_function_privilege(current_user,'auth.uid()','EXECUTE')
     or exists(select from unnest(array['meeting_id','submission_no','notification_type','actor_id','recipient_id','title','message']) col
               where not has_column_privilege(current_user,'public.notifications',col,'INSERT'))
     or row_security_active('public.notifications'::regclass)
     or exists(select from pg_class where oid='private.meeting_output_copies'::regclass and relowner<>current_user::regrole) then
    raise exception using errcode='42501',message='Meeting owner lacks notification installation or delivery privileges';
  end if;
end $$;

-- Mirror the existing primary-department, single-active-supervisor rule for a
-- recipient other than auth.uid() (the current caller on review is management).
create function private.meeting_inbox_supervisor(person uuid, department uuid) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select from public.profiles p join public.departments d on d.id=p.department_id
    where p.id=person and p.department_id=department and p.is_active and d.is_active and p.role='department_supervisor'
      and not exists(select from public.profiles other where other.department_id=p.department_id
                     and other.is_active and other.role='department_supervisor' and other.id<>p.id))
$$;

-- Evaluate current destination access, including the original audience role.
-- The inbox policy separately binds recipient_id to the requesting user.
create function private.meeting_inbox_visible(meeting uuid,event public.app_notification_type) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from private.meeting_outputs h
    where h.id=meeting and h.submission_no>0 and
    case when event in ('meeting_output_submitted','meeting_output_resubmitted')
         then private.meeting_output_is_management()
         when event in ('meeting_output_returned','meeting_output_approved')
         then h.department_id=private.meeting_output_supervisor_department()
           and exists(select from private.meeting_output_copies f where f.output_id=h.id
                      and f.kind in ('submitted','approved') and f.submitted_by=(select auth.uid()))
         else false end)
$$;

create function private.meeting_inbox_deliver() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  event public.app_notification_type;
  heading text;
  reviewer_event boolean := old.kind='working';
  department uuid;
  eligible_count bigint;
  delivered_count bigint;
begin
  if reviewer_event then
    if new.submission_no=1 then
      event := 'meeting_output_submitted'; heading := 'مخرجات اجتماع بانتظار المراجعة';
    else
      event := 'meeting_output_resubmitted'; heading := 'أُعيد إرسال مخرجات اجتماع للمراجعة';
    end if;
  elsif new.kind='approved' then
    event := 'meeting_output_approved'; heading := 'اعتُمدت مخرجات الاجتماع';
  else
    event := 'meeting_output_returned'; heading := 'أُعيدت مخرجات الاجتماع للتعديل';
  end if;
  select department_id into strict department from private.meeting_outputs where id=new.output_id;
  with eligible as materialized (
    select p.id from public.profiles p where reviewer_event and p.role='management' and p.is_active
    union all
    select new.submitted_by where not reviewer_event and private.meeting_inbox_supervisor(new.submitted_by,department)
  ), delivered as (
    insert into public.notifications(notification_type,recipient_id,actor_id,meeting_id,submission_no,title,message)
    select event,e.id,case when reviewer_event then new.submitted_by else new.reviewed_by end,
      new.output_id,new.submission_no,heading,'افتح تفاصيل الاجتماع لعرض النسخة المتاحة لك.'
    from eligible e
    returning 1
  )
  select (select count(*) from eligible),(select count(*) from delivered) into eligible_count,delivered_count;
  if eligible_count=0 then
    raise exception using errcode='PT409',message='MEETING_NOTIFICATION_NO_RECIPIENT';
  end if;
  if delivered_count<>eligible_count then
    raise exception using errcode='P0001',message='MEETING_NOTIFICATION_DELIVERY_FAILED';
  end if;
  return null;
end $$;

revoke all on function private.meeting_inbox_supervisor(uuid,uuid),
  private.meeting_inbox_visible(uuid,public.app_notification_type),private.meeting_inbox_deliver()
  from public,anon,authenticated,authenticator,service_role;
grant execute on function private.meeting_inbox_visible(uuid,public.app_notification_type) to authenticated;

create trigger deliver_meeting_output_notifications after update on private.meeting_output_copies
for each row when (
  (old.kind='working' and new.kind='submitted')
  or (old.kind='submitted' and old.reviewed_at is null and new.reviewed_at is not null)
) execute function private.meeting_inbox_deliver();
-- A future, separately approved release enables this one trigger only after
-- the client understands these events. No catch-up send for old transitions.
alter table private.meeting_output_copies disable trigger deliver_meeting_output_notifications;

do $$ begin execute format('set local role %I',current_setting('meeting_install.executor')); end $$;
-- Restrictive ALL applies to SELECT and both sides of UPDATE (mark-as-read).
-- Existing recipient and weekly/goal destination policies continue to apply.
create policy notifications_meeting_destination on public.notifications as restrictive
  for all to authenticated using (
    case when meeting_id is null then true
         when recipient_id=(select auth.uid()) then private.meeting_inbox_visible(meeting_id,notification_type)
         else false end
  );
commit;
