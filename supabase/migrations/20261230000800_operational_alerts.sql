-- The dashboard reads counts and timestamps only. Never return provider IDs,
-- user IDs, payloads, object keys, connection settings or raw run errors.
alter table public.post_storage_cleanup add column created_at timestamptz not null default now();
alter table public.generation_jobs add column state_changed_at timestamptz not null default now();

create function public.timestamp_generation_state_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.state_changed_at := now();
  return new;
end;
$$;

create trigger timestamp_generation_state_change before update of state on public.generation_jobs
for each row when (old.state is distinct from new.state)
execute function public.timestamp_generation_state_change();
revoke all on function public.timestamp_generation_state_change() from public, anon, authenticated;

create function public.operational_alert_snapshot(p_billing_enabled boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  with backlog(kind, waiting_since) as (
    select 'workspace_receipts', created_at from public.workspace_post_publications
      where status in ('unknown','submitted','sending') and created_at < now() - interval '30 minutes'
    union all
    select 'generation_jobs', state_changed_at from public.generation_jobs
      where state = 'review' or (state = 'ready' and state_changed_at < now() - interval '10 minutes')
    union all
    select 'legacy_cleanup', created_at from public.version_cleanup_log where cleaned_at is null
    union all
    select 'legacy_cleanup', created_at from public.post_storage_cleanup
      where completed_at is null and last_error = 'storage location or ownership unverified'
    union all
    select 'storage_cleanup', created_at from public.post_storage_cleanup
      where completed_at is null and created_at < now() - interval '1 hour'
        and coalesce(last_error, '') not in ('object is referenced','storage location or ownership unverified')
    union all
    select 'payments', received_at from public.stripe_webhook_events
      where p_billing_enabled and processed_at is null and received_at < now() - interval '30 minutes'
        and event_type in ('invoice.paid','checkout.session.completed','payment_intent.succeeded')
    union all
    select 'overage_attempts', created_at from public.overage_attempts
      where p_billing_enabled and settled_at is null and created_at < now() - interval '1 hour'
  ), counts as (
    select kind, count(*) as count, min(waiting_since) as oldest from backlog group by kind
  ), latest_cron as (
    select distinct on (job_name) job_name, started_at, status, result
    from public.cron_runs where status <> 'skipped'
    order by job_name, started_at desc, id desc
  )
  select jsonb_build_object(
    'checkedAt', now(),
    'backlog', coalesce((select jsonb_object_agg(kind, jsonb_build_object('count', count, 'oldest', oldest)) from counts), '{}'::jsonb),
    'cron', coalesce((select jsonb_object_agg(job_name, jsonb_build_object(
      'status', status, 'startedAt', started_at, 'failed',
      case when jsonb_typeof(result->'failed') = 'number' then result->'failed' else '0'::jsonb end
    )) from latest_cron), '{}'::jsonb),
    'recovery', coalesce((select jsonb_object_agg(kind, jsonb_build_object(
      'succeededAt', succeeded_at, 'durationSeconds', duration_seconds
    )) from public.recovery_checks), '{}'::jsonb),
    'overageCadenceDays', coalesce((
      select case setting_value->>'value' when '1' then 1 when '30' then 30 else 7 end
      from public.billing_settings where setting_key = 'overage_billing_cadence_days'
    ), 7)
  );
$$;

revoke all on function public.operational_alert_snapshot(boolean) from public, anon, authenticated;
grant execute on function public.operational_alert_snapshot(boolean) to service_role;
notify pgrst, 'reload schema';
