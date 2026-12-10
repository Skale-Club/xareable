alter table public.workspace_posts add column image_urls text[];

create function public.workspace_carousel_urls_valid(p_urls text[])
returns boolean
language sql
immutable
strict
set search_path = ''
as $$
  select array_ndims(p_urls) = 1
    and array_lower(p_urls, 1) = 1
    and cardinality(p_urls) between 2 and 10
    and (
      select count(distinct url) = cardinality(p_urls)
      from unnest(p_urls) as slide(url)
      where char_length(url) <= 2048 and url ~ '^https://[^[:space:]/?#]+[^[:space:]]*$'
    );
$$;

revoke all on function public.workspace_carousel_urls_valid(text[]) from public, anon;
grant execute on function public.workspace_carousel_urls_valid(text[]) to authenticated, service_role;

alter table public.workspace_posts add constraint workspace_posts_carousel_media_check
  check (image_urls is null or (
    image_url is not null and image_url = image_urls[1] and public.workspace_carousel_urls_valid(image_urls)
  ));

grant insert (image_urls), update (image_urls) on public.workspace_posts to authenticated;

create or replace function public.reserve_workspace_publication(
  p_workspace_id uuid, p_actor_id uuid, p_post_id uuid, p_profile_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  draft public.workspace_posts;
  publication public.workspace_post_publications;
begin
  perform 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = p_actor_id and role in ('owner','manager','creator')
    for share;
  if not found then return null; end if;

  perform 1 from public.workspace_zernio_settings where workspace_id = p_workspace_id and profile_id = p_profile_id for share;
  if not found then return null; end if;

  select * into draft from public.workspace_posts
    where id = p_post_id and workspace_id = p_workspace_id and trashed_at is null
    for update;
  if not found or draft.image_url is null then return null; end if;

  select * into publication from public.workspace_post_publications
    where post_id = draft.id and workspace_id = p_workspace_id;
  if found then
    return jsonb_build_object('reserved', false, 'status', publication.status);
  end if;

  insert into public.workspace_post_publications(post_id, workspace_id, profile_id)
  values (draft.id, p_workspace_id, p_profile_id) returning * into publication;
  return jsonb_build_object(
    'reserved', true, 'id', publication.id, 'caption', draft.caption,
    'image_url', draft.image_url, 'image_urls', draft.image_urls
  );
end;
$$;

create or replace function public.guard_workspace_published_draft()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.caption, new.image_url, new.image_urls) is distinct from (old.caption, old.image_url, old.image_urls)
    and exists (select 1 from public.workspace_post_publications where post_id = old.id) then
    raise exception using errcode = '23514', message = 'Publication has already started.';
  end if;
  return new;
end;
$$;

create or replace trigger workspace_published_draft_immutable
before update of caption, image_url, image_urls on public.workspace_posts
for each row execute function public.guard_workspace_published_draft();

create or replace function public.guard_workspace_approved_post()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (new.caption, new.image_url, new.image_urls) is distinct from (old.caption, old.image_url, old.image_urls) and exists (
    select 1 from public.workspace_autopilot_items item
    join public.workspace_autopilot_tracks track on track.id = item.track_id and track.workspace_id = item.workspace_id
    where item.post_id = old.id and item.workspace_id = old.workspace_id
    and item.revision = track.revision and track.is_active and item.status in ('approved', 'publishing')
  ) then
    raise exception using errcode = '23514', message = 'Reject or pause this scheduled post before editing it.';
  end if;
  return new;
end;
$$;

create or replace trigger workspace_approved_post_immutable
before update of caption, image_url, image_urls on public.workspace_posts
for each row execute function public.guard_workspace_approved_post();
