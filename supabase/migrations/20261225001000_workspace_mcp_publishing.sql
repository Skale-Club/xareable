-- Publishing is a separate grant. Every existing connection stays without it.
alter table public.mcp_codes add column can_publish boolean not null default false;
alter table public.mcp_connections add column can_publish boolean not null default false;

-- The added return columns and the defaulted argument keep the calls made by
-- the previous server release working during a rolling deployment.
drop function public.mcp_connection_actor(text, text);
create function public.mcp_connection_actor(p_hash text, p_resource text)
returns table (workspace_id uuid, user_id uuid, name text, slug text, role text, can_write boolean, can_publish boolean)
language sql stable security definer set search_path = '' as $$
  select c.workspace_id, c.user_id, w.name, w.slug, m.role,
    c.can_write and m.role in ('owner', 'manager', 'creator'),
    c.can_publish and m.role in ('owner', 'manager', 'creator')
  from public.mcp_connections c
  join public.workspace_members m using (workspace_id, user_id)
  join public.workspaces w on w.id = c.workspace_id
  join auth.users u on u.id = c.user_id
  where c.access_hash = p_hash and c.resource = p_resource and c.access_expires_at > now() and c.expires_at > now()
    and w.kind = 'company' and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now());
$$;

drop function public.mcp_decide_authorization(uuid, uuid, uuid, boolean, text);
create function public.mcp_decide_authorization(
  p_request uuid, p_user uuid, p_workspace uuid, p_write boolean, p_code_hash text, p_publish boolean default false
)
returns boolean language plpgsql set search_path = '' as $$
declare pending public.mcp_authorizations%rowtype;
begin
  if p_workspace is not null then
    perform 1 from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
      where m.workspace_id = p_workspace and m.user_id = p_user and w.kind = 'company'
        and (not (p_write or p_publish) or m.role in ('owner', 'manager', 'creator')) for share of m;
    if not found then return false; end if;
  end if;

  delete from public.mcp_authorizations where id = p_request and expires_at > now() returning * into pending;
  if not found then return false; end if;
  if p_workspace is not null then
    insert into public.mcp_codes (hash, client_id, redirect_uri, resource, challenge, scope, user_id, workspace_id, can_write, can_publish)
    values (p_code_hash, pending.client_id, pending.redirect_uri, pending.resource, pending.challenge,
      pending.scope, p_user, p_workspace, p_write, p_publish);
  end if;
  return true;
end;
$$;

create or replace function public.mcp_exchange_token(p_client text, p_resource text, p_credential_hash text,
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
    insert into public.mcp_connections (client_id, label, resource, scope, user_id, workspace_id, can_write, can_publish,
      access_hash, refresh_hash, access_expires_at, expires_at)
    select c.id, c.name, approved_code.resource, approved_code.scope, approved_code.user_id, approved_code.workspace_id,
      approved_code.can_write, approved_code.can_publish, p_access_hash, p_refresh_hash,
      now() + interval '1 hour', now() + interval '90 days'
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

drop function public.mcp_list_posts_v2(text, text, timestamptz, uuid);
create function public.mcp_list_posts_v2(p_hash text, p_resource text, p_before timestamptz, p_before_id uuid)
returns table (id uuid, caption text, format text, image_url text, image_urls text[], video_url text,
  created_at timestamptz, publication_status text)
language sql stable set search_path = '' as $$
  select post.id, post.caption, post.format, post.image_url, post.image_urls, post.video_url, post.created_at, publication.status
  from public.mcp_connection_actor(p_hash, p_resource) actor
  join public.workspace_posts post on post.workspace_id = actor.workspace_id
  left join public.workspace_post_publications publication on publication.workspace_id = post.workspace_id and publication.post_id = post.id
  where post.trashed_at is null and (p_before is null or (post.created_at, post.id) < (p_before, p_before_id))
  order by post.created_at desc, post.id desc limit 13;
$$;

-- A null p_format keeps the stored format on an update and means feed on a create.
create function public.mcp_save_draft_v3(
  p_hash text, p_resource text, p_id uuid, p_action text, p_caption text, p_image_url text,
  p_image_urls text[], p_set_image_urls boolean, p_format text, p_video_url text, p_set_video_url boolean
)
returns jsonb language plpgsql set search_path = '' as $$
declare actor record;
declare saved public.workspace_posts%rowtype;
declare new_urls text[] := case when p_set_image_urls then p_image_urls else null end;
declare new_video text := case when p_set_video_url then p_video_url else null end;
declare new_format text := coalesce(p_format, 'feed');
begin
  -- Hold the grant and membership through the write, as in the first RPC.
  select a.* into actor from public.mcp_connection_actor(p_hash, p_resource) a
    join public.mcp_connections c on c.access_hash = p_hash and c.resource = p_resource
    join public.workspace_members m on m.user_id = a.user_id and m.workspace_id = a.workspace_id
    where a.can_write and m.role in ('owner', 'manager', 'creator') for share of c, m;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;

  if p_action = 'create' then
    insert into public.workspace_posts (id, workspace_id, created_by, caption, image_url, image_urls, format, video_url)
      values (p_id, actor.workspace_id, actor.user_id, p_caption, p_image_url, new_urls, new_format, new_video)
      on conflict (id) do nothing returning * into saved;
    if not found then
      select * into saved from public.workspace_posts where id = p_id and workspace_id = actor.workspace_id
        and created_by = actor.user_id and trashed_at is null and caption = p_caption and format = new_format
        and image_url is not distinct from p_image_url and image_urls is not distinct from new_urls
        and video_url is not distinct from new_video;
      if not found then return jsonb_build_object('error', 'conflict'); end if;
    end if;
  elsif p_action = 'update' then
    update public.workspace_posts set caption = p_caption, image_url = p_image_url,
      image_urls = case when p_set_image_urls then new_urls else image_urls end,
      format = coalesce(p_format, format),
      video_url = case when p_set_video_url then new_video else video_url end
      where id = p_id and workspace_id = actor.workspace_id and trashed_at is null returning * into saved;
    if not found then return jsonb_build_object('error', 'not_found'); end if;
  else
    return jsonb_build_object('error', 'invalid_action');
  end if;
  return jsonb_build_object('id', saved.id, 'caption', saved.caption, 'format', saved.format, 'image_url', saved.image_url,
    'image_urls', saved.image_urls, 'video_url', saved.video_url, 'created_at', saved.created_at);
end;
$$;

-- Hold the publishing grant through the reservation, so a key revoked a moment
-- earlier can never start a publication.
create function public.reserve_workspace_mcp_publication(
  p_workspace_id uuid, p_actor_id uuid, p_post_id uuid, p_profile_id text, p_hash text, p_resource text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.mcp_connection_actor(p_hash, p_resource) a
    join public.mcp_connections c on c.access_hash = p_hash and c.resource = p_resource
    where a.can_publish and a.workspace_id = p_workspace_id and a.user_id = p_actor_id for share of c;
  if not found then return null; end if;
  return public.reserve_workspace_publication(p_workspace_id, p_actor_id, p_post_id, p_profile_id);
end;
$$;

revoke all on function public.mcp_connection_actor(text, text),
  public.mcp_decide_authorization(uuid, uuid, uuid, boolean, text, boolean),
  public.mcp_list_posts_v2(text, text, timestamptz, uuid),
  public.mcp_save_draft_v3(text, text, uuid, text, text, text, text[], boolean, text, text, boolean),
  public.reserve_workspace_mcp_publication(uuid, uuid, uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.mcp_connection_actor(text, text),
  public.mcp_decide_authorization(uuid, uuid, uuid, boolean, text, boolean),
  public.mcp_list_posts_v2(text, text, timestamptz, uuid),
  public.mcp_save_draft_v3(text, text, uuid, text, text, text, text[], boolean, text, text, boolean),
  public.reserve_workspace_mcp_publication(uuid, uuid, uuid, text, text, text)
  to service_role;
