-- Run on the disposable rehearsal database after the application migrations.
begin;
do $$
declare
  owner uuid := gen_random_uuid();
  workspace uuid := gen_random_uuid();
  post uuid := gen_random_uuid();
  snapshot jsonb;
begin
  if has_function_privilege('authenticated','public.operational_alert_snapshot(boolean)','EXECUTE')
    or has_function_privilege('anon','public.operational_alert_snapshot(boolean)','EXECUTE')
    or not has_function_privilege('service_role','public.operational_alert_snapshot(boolean)','EXECUTE')
    then raise exception 'operational alerts RPC privilege mismatch'; end if;

  insert into auth.users(id,email,email_confirmed_at)
    values (owner,'operational-fixture@example.invalid',now());
  insert into public.workspaces(id,kind,slug,name)
    values (workspace,'company','fixture-operations','Fixture Operations');
  insert into public.workspace_posts(id,workspace_id,caption)
    values (post,workspace,'Delayed receipt fixture');
  insert into public.workspace_post_publications(post_id,workspace_id,profile_id,status,created_at)
    values (post,workspace,'fake-provider','unknown',now() - interval '40 minutes');
  insert into public.generation_jobs(idem,user_id,kind,state,created_at,state_changed_at)
    values (gen_random_uuid(),owner,'generate','review',now(),now()),
           (gen_random_uuid(),owner,'generate','ready',now() - interval '1 hour',now() - interval '11 minutes'),
           (gen_random_uuid(),owner,'generate','ready',now() - interval '1 hour',now() - interval '9 minutes');
  insert into public.version_cleanup_log(version_id,image_url)
    values (gen_random_uuid(),'https://legacy.example.invalid/unverified.webp');
  insert into public.post_storage_cleanup(user_id,asset_url,last_error,created_at)
    values (owner,'https://storage.example.invalid/pending.webp','storage deletion failed',now() - interval '2 hours');
  insert into public.stripe_webhook_events(event_id,event_type,received_at,payload)
    values ('fixture-paid','invoice.paid',now() - interval '40 minutes','{"private":"sample"}');
  insert into public.overage_attempts(user_id,customer_id,amount_micros,created_at)
    values (owner,'fixture-customer',10000,now() - interval '2 hours');
  insert into public.cron_runs(job_name,trigger,status,started_at,finished_at,duration_ms,result,error_message)
    values ('autopost_sweep','node-cron','error',now() - interval '3 minutes',now(),120,'{"failed":1,"private":"sample"}','sample'),
           ('autopost_sweep','node-cron','skipped',now(),now(),0,null,null);
  insert into public.recovery_checks(kind,succeeded_at,duration_seconds) values ('backup',now(),42)
    on conflict(kind) do update set succeeded_at=excluded.succeeded_at,duration_seconds=excluded.duration_seconds;
  insert into public.billing_settings(setting_key,setting_value)
    values ('overage_billing_cadence_days','{"value":30}')
    on conflict(setting_key) do update set setting_value=excluded.setting_value;

  snapshot := public.operational_alert_snapshot(true);
  if coalesce((snapshot#>>'{backlog,workspace_receipts,count}')::int,0) = 0
    or coalesce((snapshot#>>'{backlog,generation_jobs,count}')::int,0) <> 2
    or coalesce((snapshot#>>'{backlog,legacy_cleanup,count}')::int,0) = 0
    or coalesce((snapshot#>>'{backlog,storage_cleanup,count}')::int,0) = 0
    or coalesce((snapshot#>>'{backlog,payments,count}')::int,0) = 0
    or coalesce((snapshot#>>'{backlog,overage_attempts,count}')::int,0) = 0
    or snapshot#>>'{cron,autopost_sweep,status}' is distinct from 'error'
    or snapshot#>>'{cron,autopost_sweep,failed}' is distinct from '1'
    or snapshot#>>'{recovery,backup,durationSeconds}' is distinct from '42'
    or snapshot->>'overageCadenceDays' is distinct from '30'
    or snapshot::text like '%"private"%'
    or snapshot::text like '%fixture-paid%'
    then raise exception 'operational aggregate missing or overexposed'; end if;
  snapshot := public.operational_alert_snapshot(false);
  if snapshot->'backlog' ? 'payments' or snapshot->'backlog' ? 'overage_attempts'
    then raise exception 'billing-off snapshot included payment backlogs'; end if;
end;
$$;
rollback;
