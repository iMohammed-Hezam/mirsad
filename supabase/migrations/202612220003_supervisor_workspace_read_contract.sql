begin;

-- One STABLE statement snapshot covers eligibility, all roots and replacement rows.
-- The caller must independently validate the same token with Auth before publication.
create function public.read_supervisor_workspace(p_reference jsonb default null)
returns jsonb
language plpgsql stable security invoker
set search_path = pg_catalog
set row_security = on
set timezone = 'UTC'
set datestyle = 'ISO, YMD'
as $function$
declare
  subject_id uuid := auth.uid();
  signed_claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  session_id text := signed_claims->>'session_id';
  primary_department uuid;
  context jsonb;
  previous jsonb := p_reference->'collections';
  roots jsonb := '{}';
  replacements jsonb := '{}';
  collection record;
  source_sql text;
  hash_sql text;
  rows_sql text;
  digest text;
  visible_rows jsonb;
begin
  if subject_id is null or nullif(session_id, '') is null
     or (signed_claims->>'sub') is distinct from subject_id::text
     or (signed_claims->>'role') is distinct from 'authenticated'
     or not coalesce(public.is_active_user()
       and public.current_profile_role() = 'department_supervisor'
       and not public.has_active_support_access(subject_id), false) then
    return jsonb_build_object('status', 'ineligible');
  end if;

  select p.department_id into primary_department
  from public.profiles p join public.departments d on d.id = p.department_id
  where p.id = subject_id and p.is_active;

  if primary_department is null then
    return jsonb_build_object('status', 'ineligible');
  end if;

  select jsonb_build_object(
    'version', 1, 'scope', 'supervisor_legacy', 'subject', subject_id,
    'session', session_id, 'department', primary_department, 'date', public.app_current_date(),
    'memberships', coalesce(jsonb_agg(pd.department_id order by pd.department_id), '[]'::jsonb)
  ) into context
  from public.profile_departments pd where pd.profile_id = subject_id;

  if p_reference is not null then
    if jsonb_typeof(p_reference) is distinct from 'object'
       or p_reference->'context' is distinct from context
       or jsonb_typeof(previous) is distinct from 'object' then
      return jsonb_build_object('status', 'reset_required');
    end if;
    if (p_reference - 'context' - 'collections') <> '{}'::jsonb
       or (select count(*) from jsonb_object_keys(previous)) <> 18
       or exists (select from jsonb_each(previous) x
                  where jsonb_typeof(x.value) <> 'string'
                     or (x.value #>> '{}') !~ '^[0-9a-f]{64}$') then
      return jsonb_build_object('status', 'reset_required');
    end if;
  end if;

  -- Only server-owned SQL fragments enter format(). The projection pins the v1
  -- wire fields even if a future migration adds columns. Sorting for presentation
  -- follows Legacy with PK tie-breakers; hashes have their own canonical PK order.
  for collection in
    select * from (values
      ('departments', 'id', 'display_order, id',
       'id, name, slug, is_active, display_order, created_at, updated_at, description, color, ' ||
        'supervision_mode'),
      ('profiles', 'id', 'full_name, id',
       'id, full_name, email, username, role, department_id, is_active, last_login_at, created_at, ' ||
        'updated_at, job_title, avatar_url, task_timer_enabled, cross_department_routing_override, ' ||
        'direct_routing_department_ids'),
      ('profile_departments', 'id', 'created_at, id',
       'id, profile_id, department_id, created_at'),
      ('goals', 'id', 'created_at, id',
       'id, title, description, goal_type, year, quarter, month, week_number, department_id, owner_id, ' ||
        'parent_goal_id, start_date, end_date, status, archived_at, created_by, created_at, updated_at, ' ||
        'deleted_at, approval_status, submitted_at, submitted_by, approved_at, approved_by, approval_note'),
      ('goal_approvers', 'id', 'created_at, id',
       'id, profile_id, created_by, created_at'),
      ('goal_approval_events', 'id', 'created_at, id',
       'id, goal_id, event_type, actor_id, note, created_at'),
      ('tasks', 'id', 'created_at, id',
       'id, title, notes, department_id, goal_id, planned_date, due_date, priority, status, completed_at, ' ||
        'completion_delay_days, archived_at, created_by, created_at, updated_at, deleted_at, ' ||
        'estimated_minutes, timer_enabled, parent_task_id, requesting_department_id, executing_department_id, ' ||
        'responsible_supervisor_id, execution_mode, progress, detail_task_count, completed_detail_task_count, ' ||
        'approval_status, submitted_at, reviewed_at, reviewed_by, approval_note, ' ||
        'requested_executing_department_id, routing_status, routing_submitted_at, routing_reviewed_at, ' ||
        'routing_reviewed_by, routing_note, is_shared'),
      ('task_assignees', 'id', 'created_at, id',
       'id, task_id, profile_id, created_at'),
      ('task_time_entries', 'id', 'created_at, id',
       'id, task_id, profile_id, started_at, stopped_at, duration_seconds, created_at'),
      ('task_time_pauses', 'id', 'created_at, id',
       'id, task_id, profile_id, started_at, ended_at, duration_seconds, created_at'),
      ('task_non_completion_reports', 'id', 'created_at, id',
       'id, task_id, profile_id, reason, created_at, resolved_at'),
      ('task_approval_events', 'id', 'created_at, id',
       'id, task_id, event_type, actor_id, note, created_at'),
      ('task_routing_events', 'id', 'created_at, id',
       'id, task_id, event_type, actor_id, requested_department_id, resolved_department_id, note, created_at'),
      ('task_messages', 'id', 'created_at, id',
       'id, task_id, author_id, body, created_at'),
      ('task_message_mentions', 'message_id, profile_id', 'created_at, message_id, profile_id',
       'message_id, profile_id, created_at'),
      ('task_thread_reads', 'task_id, profile_id', 'last_read_at, task_id, profile_id',
       'task_id, profile_id, last_read_at'),
      ('support_access_sessions', 'id', 'started_at, id',
       'id, super_admin_id, reason, started_at, expires_at, ended_at, ended_by, created_at'),
      ('system_settings', 'id', 'id',
       'id, singleton, system_name, company_name, timezone, locale, week_starts_on, goal_limit_per_period, ' ||
        'date_format, auto_archive_enabled, archive_after_days, slack_enabled, slack_notification_events, ' ||
        'created_at, updated_at, version, supervisor_assignee_visibility, task_timer_enabled, ' ||
        'goal_approval_enabled, goal_approver_mode, cross_department_routing_mode, seasons_enabled')
    ) as contract(name, primary_key, presentation_order, projection)
  loop
    if p_reference is not null and not previous ? collection.name then
      return jsonb_build_object('status', 'reset_required');
    end if;
    source_sql := format(' from (select %s from public.%I%s) as r',
      collection.projection, collection.name,
      case when collection.name = 'system_settings' then ' where singleton' else '' end);
    hash_sql := format(
      'encode(sha256(coalesce(string_agg(sha256(record_send(r)), %L::bytea order by %s), %L::bytea)), %L)',
      '', collection.primary_key, '', 'hex');
    rows_sql := format('coalesce(jsonb_agg(to_jsonb(r) order by %s), %L::jsonb)',
      collection.presentation_order, '[]');

    if p_reference is null then
      execute 'select ' || hash_sql || ', ' || rows_sql || source_sql into digest, visible_rows;
    else
      execute 'select ' || hash_sql || source_sql into digest;
      if digest <> (previous->>collection.name) then
        execute 'select ' || rows_sql || source_sql into visible_rows;
      else
        visible_rows := null;
      end if;
    end if;

    roots := roots || jsonb_build_object(collection.name, digest);
    if visible_rows is not null then
      replacements := replacements || jsonb_build_object(collection.name, visible_rows);
    end if;
  end loop;

  return jsonb_build_object(
    'status', case when p_reference is null then 'full' else 'verified' end,
    'reference', jsonb_build_object('context', context, 'collections', roots),
    'data', replacements);
end;
$function$;

revoke all on function public.read_supervisor_workspace(jsonb) from public, anon, service_role;
grant execute on function public.read_supervisor_workspace(jsonb) to authenticated;

commit;
