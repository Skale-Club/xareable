create table public.workspace_generation_settings (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  platform_monthly_limit int not null default 0 check (platform_monthly_limit between 0 and 10000),
  own_key_enabled boolean not null default false,
  own_api_key_ciphertext text check (own_api_key_ciphertext like 'enc:v1:%')
);

create table public.workspace_generation_jobs (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  id uuid not null,
  actor_id uuid references auth.users(id) on delete set null,
  source text not null check (source in ('platform', 'own_key')),
  request_hash text not null,
  status text not null default 'running' check (status in ('running', 'succeeded', 'failed')),
  post_id uuid references public.workspace_posts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (workspace_id, id)
);

create index workspace_generation_jobs_quota_idx on public.workspace_generation_jobs(workspace_id, source, created_at desc);
alter table public.workspace_generation_settings enable row level security;
alter table public.workspace_generation_jobs enable row level security;
revoke all on public.workspace_generation_settings, public.workspace_generation_jobs from public, anon, authenticated;
grant select, insert, update on public.workspace_generation_settings to service_role;
grant select, update on public.workspace_generation_jobs to service_role;

create function public.save_workspace_generation_key(p_workspace_id uuid, p_actor_id uuid, p_key text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = p_actor_id and role in ('owner', 'manager') for share;
  if not found then return false; end if;
  update public.workspace_generation_settings set own_api_key_ciphertext = p_key
    where workspace_id = p_workspace_id and (own_key_enabled or p_key is null);
  return found;
end;
$$;

create function public.reserve_workspace_generation(
  p_workspace_id uuid, p_actor_id uuid, p_id uuid, p_source text, p_hash text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  settings public.workspace_generation_settings;
  job public.workspace_generation_jobs;
begin
  perform 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = p_actor_id and role in ('owner', 'manager', 'creator') for share;
  if not found then return jsonb_build_object('status', 'denied'); end if;

  select s.* into settings from public.workspace_generation_settings s
    join public.workspaces w on w.id = s.workspace_id and w.kind = 'company'
    where s.workspace_id = p_workspace_id for update of s;
  if not found then return jsonb_build_object('status', 'disabled'); end if;

  -- Recover abandoned claims without automatically repeating billable work.
  update public.workspace_generation_jobs set status = 'failed'
    where workspace_id = p_workspace_id and status = 'running' and created_at < now() - interval '5 minutes';
  select * into job from public.workspace_generation_jobs where workspace_id = p_workspace_id and id = p_id;
  if found then
    if job.actor_id is distinct from p_actor_id or job.request_hash <> p_hash then
      return jsonb_build_object('status', 'conflict');
    end if;
    return jsonb_build_object('status', job.status, 'post_id', job.post_id);
  end if;

  if p_source = 'platform' and settings.platform_monthly_limit > 0 then
    if (select count(*) from public.workspace_generation_jobs
      where workspace_id = p_workspace_id and source = 'platform'
      and created_at >= date_trunc('month', now(), 'UTC')) >= settings.platform_monthly_limit then
      return jsonb_build_object('status', 'limit');
    end if;
  elsif p_source <> 'own_key' or not settings.own_key_enabled or settings.own_api_key_ciphertext is null then
    return jsonb_build_object('status', 'disabled');
  end if;
  if exists (select 1 from public.workspace_generation_jobs where workspace_id = p_workspace_id and status = 'running') then
    return jsonb_build_object('status', 'busy');
  end if;
  insert into public.workspace_generation_jobs (workspace_id, id, actor_id, source, request_hash)
    values (p_workspace_id, p_id, p_actor_id, p_source, p_hash);
  return jsonb_build_object('status', 'reserved', 'ciphertext',
    case when p_source = 'own_key' then settings.own_api_key_ciphertext end);
end;
$$;

create function public.finish_workspace_generation(p_workspace_id uuid, p_id uuid, p_caption text, p_image_url text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  job public.workspace_generation_jobs;
  post public.workspace_posts;
begin
  select * into job from public.workspace_generation_jobs where workspace_id = p_workspace_id and id = p_id for update;
  if not found or job.status <> 'running' then return null; end if;
  if not exists (
    select 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = job.actor_id and role in ('owner', 'manager', 'creator')
  ) then return null; end if;
  insert into public.workspace_posts (workspace_id, created_by, caption, image_url)
    values (p_workspace_id, job.actor_id, p_caption, p_image_url) returning * into post;
  update public.workspace_generation_jobs set status = 'succeeded', post_id = post.id
    where workspace_id = p_workspace_id and id = p_id;
  return jsonb_build_object('id', post.id, 'caption', post.caption, 'image_url', post.image_url, 'created_at', post.created_at);
end;
$$;

revoke all on function public.save_workspace_generation_key(uuid, uuid, text),
  public.reserve_workspace_generation(uuid, uuid, uuid, text, text),
  public.finish_workspace_generation(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.save_workspace_generation_key(uuid, uuid, text),
  public.reserve_workspace_generation(uuid, uuid, uuid, text, text),
  public.finish_workspace_generation(uuid, uuid, text, text) to service_role;
