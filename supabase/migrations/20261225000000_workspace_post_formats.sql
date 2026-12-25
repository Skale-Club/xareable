-- Company posts gain a format. A feed post holds one image or a carousel, a
-- story one image or one video, and a reel one video with an optional cover in
-- image_url. Existing rows are feed posts.
alter table public.workspace_posts
  add column format text not null default 'feed' check (format in ('feed', 'story', 'reel')),
  add column video_url text check (video_url is null or (char_length(video_url) <= 2048 and video_url like 'https://%'));

alter table public.workspace_posts add constraint workspace_posts_format_media_check check (
  case format
    when 'feed' then video_url is null
    when 'story' then image_urls is null and (image_url is null or video_url is null)
    else image_urls is null
  end
);

grant insert (format, video_url), update (format, video_url) on public.workspace_posts to authenticated;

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
  if not found then return null; end if;
  if (case draft.format
    when 'feed' then draft.image_url is null
    when 'story' then draft.image_url is null and draft.video_url is null
    else draft.video_url is null
  end) then return null; end if;

  select * into publication from public.workspace_post_publications
    where post_id = draft.id and workspace_id = p_workspace_id;
  if found then
    return jsonb_build_object('reserved', false, 'status', publication.status);
  end if;

  insert into public.workspace_post_publications(post_id, workspace_id, profile_id)
  values (draft.id, p_workspace_id, p_profile_id) returning * into publication;
  return jsonb_build_object(
    'reserved', true, 'id', publication.id, 'caption', draft.caption, 'format', draft.format,
    'image_url', draft.image_url, 'image_urls', draft.image_urls, 'video_url', draft.video_url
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
  if (new.caption, new.image_url, new.image_urls, new.format, new.video_url)
      is distinct from (old.caption, old.image_url, old.image_urls, old.format, old.video_url)
    and exists (select 1 from public.workspace_post_publications where post_id = old.id) then
    raise exception using errcode = '23514', message = 'Publication has already started.';
  end if;
  return new;
end;
$$;

create or replace trigger workspace_published_draft_immutable
before update of caption, image_url, image_urls, format, video_url on public.workspace_posts
for each row execute function public.guard_workspace_published_draft();

create or replace function public.guard_workspace_approved_post()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (new.caption, new.image_url, new.image_urls, new.format, new.video_url)
      is distinct from (old.caption, old.image_url, old.image_urls, old.format, old.video_url) and exists (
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
before update of caption, image_url, image_urls, format, video_url on public.workspace_posts
for each row execute function public.guard_workspace_approved_post();
