-- Keep the original RPC signatures available during rolling deployments.
create function public.mcp_list_posts_v2(p_hash text, p_resource text, p_before timestamptz, p_before_id uuid)
returns table (id uuid, caption text, image_url text, image_urls text[], created_at timestamptz, publication_status text)
language sql stable set search_path = '' as $$
  select post.id, post.caption, post.image_url, post.image_urls, post.created_at, publication.status
  from public.mcp_connection_actor(p_hash, p_resource) actor
  join public.workspace_posts post on post.workspace_id = actor.workspace_id
  left join public.workspace_post_publications publication on publication.workspace_id = post.workspace_id and publication.post_id = post.id
  where post.trashed_at is null and (p_before is null or (post.created_at, post.id) < (p_before, p_before_id))
  order by post.created_at desc, post.id desc limit 13;
$$;

create function public.mcp_save_draft_v2(
  p_hash text, p_resource text, p_id uuid, p_action text, p_caption text, p_image_url text,
  p_image_urls text[], p_set_image_urls boolean
)
returns jsonb language plpgsql set search_path = '' as $$
declare actor record;
declare saved public.workspace_posts%rowtype;
declare new_urls text[] := case when p_set_image_urls then p_image_urls else null end;
begin
  -- Hold the grant and membership through the write, as in the first RPC.
  select a.* into actor from public.mcp_connection_actor(p_hash, p_resource) a
    join public.mcp_connections c on c.access_hash = p_hash and c.resource = p_resource
    join public.workspace_members m on m.user_id = a.user_id and m.workspace_id = a.workspace_id
    where a.can_write and m.role in ('owner', 'manager', 'creator') for share of c, m;
  if not found then return jsonb_build_object('error', 'forbidden'); end if;

  if p_action = 'create' then
    insert into public.workspace_posts (id, workspace_id, created_by, caption, image_url, image_urls)
      values (p_id, actor.workspace_id, actor.user_id, p_caption, p_image_url, new_urls)
      on conflict (id) do nothing returning * into saved;
    if not found then
      select * into saved from public.workspace_posts where id = p_id and workspace_id = actor.workspace_id
        and created_by = actor.user_id and trashed_at is null and caption = p_caption
        and image_url is not distinct from p_image_url and image_urls is not distinct from new_urls;
      if not found then return jsonb_build_object('error', 'conflict'); end if;
    end if;
  elsif p_action = 'update' then
    update public.workspace_posts set caption = p_caption, image_url = p_image_url,
      image_urls = case when p_set_image_urls then new_urls else image_urls end
      where id = p_id and workspace_id = actor.workspace_id and trashed_at is null returning * into saved;
    if not found then return jsonb_build_object('error', 'not_found'); end if;
  else
    return jsonb_build_object('error', 'invalid_action');
  end if;
  return jsonb_build_object('id', saved.id, 'caption', saved.caption, 'image_url', saved.image_url,
    'image_urls', saved.image_urls, 'created_at', saved.created_at);
end;
$$;

revoke all on function public.mcp_list_posts_v2(text, text, timestamptz, uuid),
  public.mcp_save_draft_v2(text, text, uuid, text, text, text, text[], boolean)
  from public, anon, authenticated;
grant execute on function public.mcp_list_posts_v2(text, text, timestamptz, uuid),
  public.mcp_save_draft_v2(text, text, uuid, text, text, text, text[], boolean)
  to service_role;
