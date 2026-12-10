create table public.workspace_autopilot_tracks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  revision uuid not null default gen_random_uuid(),
  name text not null,
  cadence text not null check (cadence in ('daily', 'weekly')),
  timezone text not null,
  posting_times text[] not null,
  weekly_day smallint check (weekly_day between 0 and 6),
  approval_mode text not null check (approval_mode in ('manual', 'auto')),
  account_ids text[] not null,
  profile_id text not null,
  generation jsonb not null,
  is_active boolean not null default false,
  next_slot_at timestamptz,
  consecutive_failures int not null default 0,
  paused_reason text,
  created_at timestamptz not null default now(),
  unique (workspace_id, id)
);
create index workspace_autopilot_due_tracks on public.workspace_autopilot_tracks (next_slot_at) where is_active;

create table public.workspace_autopilot_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  track_id uuid not null,
  revision uuid not null,
  scheduled_for timestamptz not null,
  post_id uuid references public.workspace_posts(id) on delete set null,
  status text not null default 'queued' check (status in (
    'queued', 'generating', 'awaiting_approval', 'approved', 'publishing', 'submitted',
    'published', 'partial', 'failed', 'unknown', 'rejected'
  )),
  error_message text,
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, track_id) references public.workspace_autopilot_tracks(workspace_id, id) on delete cascade,
  unique (track_id, scheduled_for)
);
create index workspace_autopilot_due_items on public.workspace_autopilot_items (status, scheduled_for);
create index workspace_autopilot_company_items on public.workspace_autopilot_items (workspace_id, scheduled_for desc);

alter table public.workspace_autopilot_tracks enable row level security;
alter table public.workspace_autopilot_items enable row level security;
revoke all on public.workspace_autopilot_tracks, public.workspace_autopilot_items from public, anon, authenticated;
grant select, insert, update, delete on public.workspace_autopilot_tracks to service_role;
grant select, update on public.workspace_autopilot_items to service_role;

create function public.materialize_workspace_autopilot(
  p_workspace_id uuid, p_track_id uuid, p_revision uuid, p_slot timestamptz, p_next_slot timestamptz, p_skip boolean
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  update public.workspace_autopilot_tracks set next_slot_at = p_next_slot
    where workspace_id = p_workspace_id and id = p_track_id and is_active
    and revision = p_revision and next_slot_at = p_slot and (p_next_slot is null or p_next_slot > p_slot);
  if not found or p_skip then return false; end if;
  insert into public.workspace_autopilot_items (workspace_id, track_id, revision, scheduled_for)
    values (p_workspace_id, p_track_id, p_revision, p_slot) on conflict (track_id, scheduled_for) do nothing;
  return found;
end;
$$;

create function public.claim_workspace_autopilot_item(p_item_id uuid, p_phase text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  item public.workspace_autopilot_items;
  track public.workspace_autopilot_tracks;
  target text;
begin
  select * into item from public.workspace_autopilot_items where id = p_item_id for update;
  if not found then return null; end if;
  if p_phase = 'generation' and item.status = 'queued' then target := 'generating';
  elsif p_phase = 'publication' and item.status = 'approved' and item.scheduled_for <= now() then target := 'publishing';
  else return null; end if;

  select * into track from public.workspace_autopilot_tracks where id = item.track_id and workspace_id = item.workspace_id;
  if not found or not track.is_active or track.revision <> item.revision then
    update public.workspace_autopilot_items set status = 'rejected', error_message = 'The track changed or was paused.', updated_at = now()
      where id = item.id;
    return null;
  end if;
  if not exists (select 1 from public.workspace_members where workspace_id = item.workspace_id
    and user_id = track.actor_id and role in ('owner', 'manager')) then
    update public.workspace_autopilot_items set status = 'failed', error_message = 'The track requires a current workspace manager.', updated_at = now()
      where id = item.id;
    update public.workspace_autopilot_tracks set is_active = false, paused_reason = 'The track requires a current workspace manager.'
      where workspace_id = track.workspace_id and id = track.id and revision = track.revision;
    return null;
  end if;
  if item.scheduled_for < now() - interval '1 hour' then
    update public.workspace_autopilot_items set status = 'failed', error_message = 'The scheduled publication window has passed.', updated_at = now()
      where id = item.id;
    return null;
  end if;
  update public.workspace_autopilot_items set status = target, updated_at = now() where id = item.id;
  return jsonb_build_object('item', to_jsonb(item), 'track', to_jsonb(track));
end;
$$;

create function public.finish_workspace_autopilot_generation(p_item_id uuid, p_post_id uuid, p_error text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  item public.workspace_autopilot_items;
  track public.workspace_autopilot_tracks;
begin
  select * into item from public.workspace_autopilot_items where id = p_item_id and status = 'generating' for update;
  if not found then return false; end if;
  select * into track from public.workspace_autopilot_tracks where id = item.track_id and workspace_id = item.workspace_id for update;
  if not found then return false; end if;
  if p_post_id is not null then
    perform 1 from public.workspace_posts where workspace_id = item.workspace_id and id = p_post_id and trashed_at is null for share;
    if not found then return false; end if;
  end if;
  if not track.is_active or track.revision <> item.revision then
    update public.workspace_autopilot_items set status = 'rejected', post_id = p_post_id,
      error_message = 'The track changed or was paused.', updated_at = now() where id = item.id;
    return false;
  end if;
  if p_post_id is null then
    update public.workspace_autopilot_tracks set consecutive_failures = consecutive_failures + 1,
      is_active = consecutive_failures + 1 < 3,
      paused_reason = case when consecutive_failures + 1 >= 3 then 'Paused after three generation failures.' end
      where workspace_id = track.workspace_id and id = track.id;
    update public.workspace_autopilot_items set status = 'failed', error_message = p_error, updated_at = now() where id = item.id;
    return false;
  end if;
  update public.workspace_autopilot_tracks set consecutive_failures = 0 where workspace_id = track.workspace_id and id = track.id;
  update public.workspace_autopilot_items
    set status = case when track.approval_mode = 'auto' then 'approved' else 'awaiting_approval' end,
    post_id = p_post_id, updated_at = now() where id = item.id;
  return true;
end;
$$;

create function public.review_workspace_autopilot_item(p_workspace_id uuid, p_item_id uuid, p_actor_id uuid, p_approve boolean)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = p_actor_id and role in ('owner', 'manager', 'creator') for share;
  if not found then return false; end if;
  if p_approve then
    perform 1 from public.workspace_posts post
      join public.workspace_autopilot_items item on item.post_id = post.id and item.workspace_id = post.workspace_id
      where item.id = p_item_id and post.workspace_id = p_workspace_id and post.trashed_at is null
      for share of post;
    if not found then return false; end if;
  end if;
  update public.workspace_autopilot_items item
    set status = case when p_approve then 'approved' else 'rejected' end, updated_at = now()
    from public.workspace_autopilot_tracks track
    where item.workspace_id = p_workspace_id and item.id = p_item_id and track.workspace_id = item.workspace_id
    and track.id = item.track_id and track.revision = item.revision and track.is_active
    and (item.status = 'awaiting_approval' or (not p_approve and item.status = 'approved'))
    and (not p_approve or item.scheduled_for >= now() - interval '1 hour');
  return found;
end;
$$;

create function public.reserve_workspace_autopilot_publication(
  p_workspace_id uuid, p_actor_id uuid, p_post_id uuid, p_profile_id text, p_item_id uuid
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.workspace_autopilot_items item
    join public.workspace_autopilot_tracks track
      on track.workspace_id = item.workspace_id and track.id = item.track_id and track.revision = item.revision
    join public.workspace_members member
      on member.workspace_id = item.workspace_id and member.user_id = track.actor_id and member.role in ('owner', 'manager')
    where item.id = p_item_id and item.workspace_id = p_workspace_id and item.post_id = p_post_id
    and item.status = 'publishing' and track.actor_id = p_actor_id and track.is_active and track.profile_id = p_profile_id
    for share of item, track, member;
  if not found then return null; end if;
  return public.reserve_workspace_publication(p_workspace_id, p_actor_id, p_post_id, p_profile_id);
end;
$$;

create function public.guard_workspace_approved_post()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (new.caption, new.image_url) is distinct from (old.caption, old.image_url) and exists (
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

create index workspace_autopilot_approved_post on public.workspace_autopilot_items (workspace_id, post_id)
  where status in ('approved', 'publishing');
create trigger workspace_approved_post_immutable before update of caption, image_url on public.workspace_posts
  for each row execute function public.guard_workspace_approved_post();

revoke all on function public.materialize_workspace_autopilot(uuid, uuid, uuid, timestamptz, timestamptz, boolean),
  public.claim_workspace_autopilot_item(uuid, text), public.finish_workspace_autopilot_generation(uuid, uuid, text),
  public.review_workspace_autopilot_item(uuid, uuid, uuid, boolean),
  public.reserve_workspace_autopilot_publication(uuid, uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.materialize_workspace_autopilot(uuid, uuid, uuid, timestamptz, timestamptz, boolean),
  public.claim_workspace_autopilot_item(uuid, text), public.finish_workspace_autopilot_generation(uuid, uuid, text),
  public.review_workspace_autopilot_item(uuid, uuid, uuid, boolean),
  public.reserve_workspace_autopilot_publication(uuid, uuid, uuid, text, uuid) to service_role;
