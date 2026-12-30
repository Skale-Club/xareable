-- Claims are server-only. A lost response must never cause another paid provider call.
create table public.generation_jobs (
  idem uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  post_id uuid not null default gen_random_uuid(),
  kind text not null check (kind in ('generate','carousel','enhance')),
  state text not null default 'running' check (state in ('running','ready','settled','review')),
  created_at timestamptz not null default now(),
  result jsonb
);
alter table public.generation_jobs enable row level security;
revoke all on public.generation_jobs from public,anon,authenticated;
grant select,insert,update on public.generation_jobs to service_role;
create index generation_jobs_unfinished on public.generation_jobs(state,created_at) where state <> 'settled';

-- The result is checkpointed before this call. On error all of the following writes roll back together.
create function public.finish_generation(p_key uuid, p_user uuid)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  job public.generation_jobs%rowtype;
  saved public.posts%rowtype;
  usage public.usage_events%rowtype;
  image jsonb;
  amount bigint;
  markup numeric;
  affiliate uuid;
  exempt boolean;
begin
  select * into strict job from public.generation_jobs where idem=p_key and user_id=p_user for update;
  if job.state='settled' then
    select * into strict saved from public.posts where id=job.post_id and user_id=p_user;
    return to_jsonb(saved);
  end if;
  if job.state<>'ready' or job.result is null then raise exception 'Generation result unavailable'; end if;
  if job.kind = 'generate' then
    image := job.result->'post';
    insert into public.posts(id,user_id,image_url,thumbnail_url,content_type,idempotency_key,caption,ai_prompt_used,
      base_image_url,typography_meta,generation_params,status,expires_at)
    values(job.post_id,p_user,image->>'image_url',image->>'thumbnail_url',image->>'content_type',p_key::text,
      image->>'caption',image->>'ai_prompt_used',image->>'base_image_url',nullif(image->'typography_meta','null'::jsonb),
      image->'generation_params','completed',(image->>'expires_at')::timestamptz) returning * into saved;
  else
    select * into strict saved from public.posts where id=job.post_id and user_id=p_user and idempotency_key=p_key::text;
  end if;

  select * into usage from jsonb_populate_record(null::public.usage_events,job.result->'usage');
  insert into public.usage_events(user_id,post_id,event_type,text_input_tokens,text_output_tokens,image_input_tokens,
    image_output_tokens,text_model,image_model,cost_usd_micros,charged_amount_micros,metadata)
  values(p_user,job.post_id,'generate',usage.text_input_tokens,usage.text_output_tokens,usage.image_input_tokens,
    usage.image_output_tokens,usage.text_model,usage.image_model,usage.cost_usd_micros,usage.charged_amount_micros,usage.metadata)
  returning * into usage;
  if (job.result->>'debit')::boolean then
    select referred_by_affiliate_id, is_admin or is_affiliate into strict affiliate, exempt from public.profiles where id=p_user;
    amount := usage.cost_usd_micros;
    markup := case when amount>0 then round(usage.charged_amount_micros::numeric/amount,2) else 1 end;
    perform public.process_usage_deduction_tx(p_user,usage.id,amount,markup,job.result->>'model',coalesce(exempt,false),affiliate);
  end if;
  update public.generation_jobs set state='settled', result=null where idem=p_key;
  return to_jsonb(saved);
end $$;
revoke all on function public.finish_generation(uuid,uuid) from public,anon,authenticated;
grant execute on function public.finish_generation(uuid,uuid) to service_role;
notify pgrst, 'reload schema';
