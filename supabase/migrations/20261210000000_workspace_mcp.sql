create table public.mcp_clients (
  id text primary key,
  name text not null,
  redirect_uris text[] not null,
  auth_method text not null check (auth_method in ('none', 'client_secret_basic', 'client_secret_post')),
  secret_hash text,
  check ((auth_method = 'none') = (secret_hash is null)),
  created_at timestamptz not null default now()
);

-- Pin the first-party metadata IDs and their redirect rules. Public client IDs
-- are identifiers, not proof of identity. PKCE protects each authorization.
insert into public.mcp_clients (id, name, redirect_uris, auth_method) values
  ('https://claude.ai/oauth/mcp-oauth-client-metadata', 'Claude', array['https://claude.ai/api/mcp/auth_callback'], 'none'),
  ('https://claude.ai/oauth/claude-code-client-metadata', 'Claude Code', array['http://localhost/callback', 'http://127.0.0.1/callback'], 'none'),
  ('https://chatgpt.com/oauth/codex/client.json', 'Codex', array['http://127.0.0.1/callback', 'http://localhost/callback'], 'none');

create table public.mcp_authorizations (
  id uuid primary key default gen_random_uuid(),
  client_id text not null references public.mcp_clients(id) on delete cascade,
  redirect_uri text not null,
  resource text not null,
  state text,
  challenge text not null,
  scope text not null,
  expires_at timestamptz not null default (now() + interval '15 minutes')
);

create table public.mcp_codes (
  hash text primary key,
  client_id text not null references public.mcp_clients(id) on delete cascade,
  redirect_uri text not null,
  resource text not null,
  challenge text not null,
  scope text not null,
  user_id uuid not null,
  workspace_id uuid not null,
  can_write boolean not null,
  expires_at timestamptz not null default (now() + interval '2 minutes'),
  foreign key (workspace_id, user_id) references public.workspace_members(workspace_id, user_id) on delete cascade
);

create table public.mcp_connections (
  id uuid primary key default gen_random_uuid(),
  client_id text references public.mcp_clients(id) on delete cascade,
  label text not null,
  resource text not null,
  scope text not null,
  user_id uuid not null,
  workspace_id uuid not null,
  can_write boolean not null,
  access_hash text not null unique,
  refresh_hash text unique,
  created_at timestamptz not null default now(),
  access_expires_at timestamptz not null,
  expires_at timestamptz not null,
  foreign key (workspace_id, user_id) references public.workspace_members(workspace_id, user_id) on delete cascade
);

create index mcp_connections_member_idx on public.mcp_connections (workspace_id, user_id);
create index mcp_codes_member_idx on public.mcp_codes (workspace_id, user_id);
create index mcp_authorizations_expiry_idx on public.mcp_authorizations (expires_at);
create index mcp_codes_expiry_idx on public.mcp_codes (expires_at);
create index mcp_connections_expiry_idx on public.mcp_connections (expires_at);

create table public.mcp_spent_refresh_tokens (
  hash text primary key,
  connection_id uuid not null references public.mcp_connections(id) on delete cascade
);
create index mcp_spent_refresh_tokens_connection_idx on public.mcp_spent_refresh_tokens (connection_id);

alter table public.mcp_clients enable row level security;
alter table public.mcp_authorizations enable row level security;
alter table public.mcp_codes enable row level security;
alter table public.mcp_connections enable row level security;
alter table public.mcp_spent_refresh_tokens enable row level security;
revoke all on public.mcp_clients, public.mcp_authorizations, public.mcp_codes, public.mcp_connections, public.mcp_spent_refresh_tokens from public, anon, authenticated;
grant select, insert, update, delete on public.mcp_clients, public.mcp_authorizations, public.mcp_codes, public.mcp_connections, public.mcp_spent_refresh_tokens to service_role;

create function public.mcp_decide_authorization(p_request uuid, p_user uuid, p_workspace uuid, p_write boolean, p_code_hash text)
returns boolean language plpgsql set search_path = '' as $$
declare pending public.mcp_authorizations%rowtype;
begin
  if p_workspace is not null then
    perform 1 from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
      where m.workspace_id = p_workspace and m.user_id = p_user and w.kind = 'company'
        and (not p_write or m.role in ('owner', 'manager', 'creator')) for share of m;
    if not found then return false; end if;
  end if;

  delete from public.mcp_authorizations where id = p_request and expires_at > now() returning * into pending;
  if not found then return false; end if;
  if p_workspace is not null then
    insert into public.mcp_codes (hash, client_id, redirect_uri, resource, challenge, scope, user_id, workspace_id, can_write)
    values (p_code_hash, pending.client_id, pending.redirect_uri, pending.resource, pending.challenge,
      pending.scope, p_user, p_workspace, p_write);
  end if;
  return true;
end;
$$;

-- Both exchanges consume their credential atomically. Concurrent retries cannot
-- issue another connection or overwrite a newly rotated refresh token.
create function public.mcp_exchange_token(p_client text, p_resource text, p_credential_hash text,
  p_redirect text, p_challenge text, p_access_hash text, p_refresh_hash text)
returns text language plpgsql set search_path = '' as $$
declare approved_code public.mcp_codes%rowtype;
declare granted_scope text;
declare rotated_id uuid;
begin
  if p_challenge is not null then
    delete from public.mcp_codes where hash = p_credential_hash and client_id = p_client
      and resource = p_resource and redirect_uri = p_redirect and challenge = p_challenge and expires_at > now()
      returning * into approved_code;
    if not found then return null; end if;
    insert into public.mcp_connections (client_id, label, resource, scope, user_id, workspace_id, can_write,
      access_hash, refresh_hash, access_expires_at, expires_at)
    select c.id, c.name, approved_code.resource, approved_code.scope, approved_code.user_id, approved_code.workspace_id,
      approved_code.can_write, p_access_hash, p_refresh_hash, now() + interval '1 hour', now() + interval '90 days'
      from public.mcp_clients c where c.id = p_client;
    return approved_code.scope;
  end if;

  update public.mcp_connections set access_hash = p_access_hash, refresh_hash = p_refresh_hash,
    access_expires_at = least(expires_at, now() + interval '1 hour')
    where client_id = p_client and resource = p_resource and refresh_hash = p_credential_hash
      and expires_at > now() + interval '1 hour'
    returning id, scope into rotated_id, granted_scope;
  if found then
    insert into public.mcp_spent_refresh_tokens (hash, connection_id) values (p_credential_hash, rotated_id);
  else
    delete from public.mcp_connections c using public.mcp_spent_refresh_tokens s
      where c.id = s.connection_id and s.hash = p_credential_hash and c.client_id = p_client and c.resource = p_resource;
  end if;
  return granted_scope;
end;
$$;

create function public.mcp_connection_actor(p_hash text, p_resource text)
returns table (workspace_id uuid, user_id uuid, name text, slug text, role text, can_write boolean)
language sql stable security definer set search_path = '' as $$
  select c.workspace_id, c.user_id, w.name, w.slug, m.role, c.can_write and m.role in ('owner', 'manager', 'creator')
  from public.mcp_connections c
  join public.workspace_members m using (workspace_id, user_id)
  join public.workspaces w on w.id = c.workspace_id
  join auth.users u on u.id = c.user_id
  where c.access_hash = p_hash and c.resource = p_resource and c.access_expires_at > now() and c.expires_at > now()
    and w.kind = 'company' and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now());
$$;

create function public.mcp_list_posts(p_hash text, p_resource text, p_before timestamptz, p_before_id uuid)
returns table (id uuid, caption text, image_url text, created_at timestamptz, publication_status text)
language sql stable set search_path = '' as $$
  select post.id, post.caption, post.image_url, post.created_at, publication.status
  from public.mcp_connection_actor(p_hash, p_resource) actor
  join public.workspace_posts post on post.workspace_id = actor.workspace_id
  left join public.workspace_post_publications publication on publication.workspace_id = post.workspace_id and publication.post_id = post.id
  where post.trashed_at is null and (p_before is null or (post.created_at, post.id) < (p_before, p_before_id))
  order by post.created_at desc, post.id desc limit 13;
$$;

create function public.mcp_save_draft(p_hash text, p_resource text, p_id uuid, p_action text, p_caption text, p_image_url text)
returns jsonb language plpgsql set search_path = '' as $$
declare actor record;
declare saved public.workspace_posts%rowtype;
begin
  -- Hold both the grant and membership through the write so a role change or
  -- a revocation can never slip between the check and the mutation.
  select a.* into actor from public.mcp_connection_actor(p_hash, p_resource) a
    join public.mcp_connections c on c.access_hash = p_hash and c.resource = p_resource
    join public.workspace_members m on m.user_id = a.user_id and m.workspace_id = a.workspace_id
    where a.can_write and m.role in ('owner', 'manager', 'creator') for share of c, m;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;

  if p_action = 'create' then
    insert into public.workspace_posts (id, workspace_id, created_by, caption, image_url)
      values (p_id, actor.workspace_id, actor.user_id, p_caption, p_image_url)
      on conflict (id) do nothing returning * into saved;
    if not found then
      select * into saved from public.workspace_posts where id = p_id and workspace_id = actor.workspace_id
        and created_by = actor.user_id and trashed_at is null and caption = p_caption and image_url is not distinct from p_image_url;
      if not found then return jsonb_build_object('error', 'conflict'); end if;
    end if;
  elsif p_action = 'update' then
    update public.workspace_posts set caption = p_caption, image_url = p_image_url
      where id = p_id and workspace_id = actor.workspace_id and trashed_at is null returning * into saved;
    if not found then return jsonb_build_object('error', 'not_found'); end if;
  else
    return jsonb_build_object('error', 'invalid_action');
  end if;
  return jsonb_build_object('id', saved.id, 'caption', saved.caption, 'image_url', saved.image_url, 'created_at', saved.created_at);
end;
$$;

revoke all on function public.mcp_decide_authorization(uuid, uuid, uuid, boolean, text),
  public.mcp_exchange_token(text, text, text, text, text, text, text), public.mcp_connection_actor(text, text),
  public.mcp_list_posts(text, text, timestamptz, uuid), public.mcp_save_draft(text, text, uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.mcp_decide_authorization(uuid, uuid, uuid, boolean, text),
  public.mcp_exchange_token(text, text, text, text, text, text, text), public.mcp_connection_actor(text, text),
  public.mcp_list_posts(text, text, timestamptz, uuid), public.mcp_save_draft(text, text, uuid, text, text, text)
  to service_role;
