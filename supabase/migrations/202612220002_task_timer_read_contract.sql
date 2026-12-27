begin;

-- Each STABLE invoker reads the caller's visible intervals in the calling
-- statement's snapshot. No database session is retained between HTTP requests.
create function public.read_task_timer_summary(p_task_id uuid)
returns jsonb
language plpgsql stable security invoker
set search_path = pg_catalog
set timezone = 'UTC'
set datestyle = 'ISO, YMD'
set row_security = on
as $$
declare
  observed_at timestamptz := date_trunc('milliseconds', statement_timestamp());
  result jsonb;
begin
  if p_task_id is null then
    raise exception 'task ID is required' using errcode = '22023';
  end if;

  with intervals as (
    select 'entry' as kind, id, profile_id, started_at, stopped_at as finished_at, duration_seconds
    from public.task_time_entries where task_id = p_task_id
    union all
    select 'pause', id, profile_id, started_at, ended_at, duration_seconds
    from public.task_time_pauses where task_id = p_task_id
  ), owners as (
    select profile_id,
      count(*) filter (where kind = 'entry') as entry_count,
      count(*) filter (where kind = 'pause') as pause_count,
      min(started_at) filter (where kind = 'entry') as first_entry_at,
      max(coalesce(finished_at, started_at)) as last_interval_at,
      coalesce(sum(seconds) filter (where kind = 'entry'), 0) as work_seconds,
      coalesce(sum(seconds) filter (where kind = 'pause'), 0) as pause_seconds,
      coalesce(jsonb_agg(jsonb_build_object('id', id, 'started_at', started_at) order by id)
        filter (where kind = 'entry' and finished_at is null), '[]') as active_entries,
      coalesce(jsonb_agg(jsonb_build_object('id', id, 'started_at', started_at) order by id)
        filter (where kind = 'pause' and finished_at is null), '[]') as active_pauses
    from (
      select intervals.*, case when finished_at is not null then greatest(0, duration_seconds)
        else greatest(0, floor(extract(epoch from
          (observed_at - date_trunc('milliseconds', started_at)))))::bigint end as seconds
      from intervals
    ) timed
    group by profile_id
  )
  select jsonb_build_object('task_id', p_task_id, 'subject_id', auth.uid(), 'as_of', observed_at,
    'entry_count', coalesce(sum(entry_count), 0), 'pause_count', coalesce(sum(pause_count), 0),
    'work_seconds', coalesce(sum(work_seconds), 0), 'pause_seconds', coalesce(sum(pause_seconds), 0),
    'owners', coalesce(jsonb_agg(to_jsonb(owners) order by profile_id), '[]'))
  into result from owners;
  return result;
end
$$;

-- Page mode hashes exactly the returned rows. Verify mode recomputes the
-- ordered page proofs and summary together once, at publication time.
create function public.read_task_timer_history(p_task_id uuid, p_kind text, p_after_id uuid default null)
returns jsonb
language plpgsql stable security invoker
set search_path = pg_catalog
set timezone = 'UTC'
set datestyle = 'ISO, YMD'
set row_security = on
as $$
declare
  page_size constant integer := 1000;
  row_limit integer;
  result jsonb;
begin
  if p_task_id is null or p_kind is null or p_kind not in ('entries', 'pauses', 'verify')
      or (p_kind = 'verify' and p_after_id is not null) then
    raise exception 'invalid timer history request' using errcode = '22023';
  end if;
  if p_kind <> 'verify' then
    row_limit := page_size;
  end if;

  with entry_rows as (
    select id, task_id, profile_id, started_at, stopped_at, duration_seconds, created_at
    from public.task_time_entries
    where p_kind in ('entries', 'verify') and task_id = p_task_id
      and (p_after_id is null or id > p_after_id)
    order by id limit row_limit
  ), pause_rows as (
    select id, task_id, profile_id, started_at, ended_at, duration_seconds, created_at
    from public.task_time_pauses
    where p_kind in ('pauses', 'verify') and task_id = p_task_id
      and (p_after_id is null or id > p_after_id)
    order by id limit row_limit
  ), numbered as (
    select kind, id, payload, (row_number() over (partition by kind order by id) - 1) / page_size as page_no
    from (
      select 'entries' as kind, e.id, to_jsonb(e) as payload from entry_rows e
      union all
      select 'pauses', p.id, to_jsonb(p) from pause_rows p
    ) visible
  ), pages as (
    select kind, page_no, jsonb_agg(payload order by id) as items
    from numbered group by kind, page_no
  ), proofs as (
    select kind, page_no, items, encode(sha256(convert_to(items::text, 'UTF8')), 'hex') as proof
    from pages
  )
  select case when p_kind = 'verify' then
    jsonb_build_object('summary', public.read_task_timer_summary(p_task_id),
      'entries', coalesce(jsonb_agg(proof order by page_no) filter (where kind = 'entries'), '[]'),
      'pauses', coalesce(jsonb_agg(proof order by page_no) filter (where kind = 'pauses'), '[]'))
  else
    jsonb_build_object('task_id', p_task_id, 'subject_id', auth.uid(), 'kind', p_kind,
      'rows', coalesce((jsonb_agg(items) filter (where p_kind <> 'verify'))->0, '[]'), 'proof', (jsonb_agg(proof) filter (where p_kind <> 'verify'))->0)
  end into result from proofs;
  return result;
end
$$;

revoke all on function public.read_task_timer_summary(uuid) from public, anon, service_role, authenticated;
revoke all on function public.read_task_timer_history(uuid, text, uuid) from public, anon, service_role, authenticated;
grant execute on function public.read_task_timer_summary(uuid) to authenticated;
grant execute on function public.read_task_timer_history(uuid, text, uuid) to authenticated;

commit;
