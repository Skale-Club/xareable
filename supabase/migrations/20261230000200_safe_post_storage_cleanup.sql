-- Personal post storage cleanup. Keep the queue and the media changes in the same transaction.
create table public.post_storage_cleanup (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  asset_url text not null,
  object_key text,
  location text,
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  lease_token uuid,
  completed_at timestamptz,
  last_error text,
  unique (user_id, asset_url)
);

create index post_storage_cleanup_due on public.post_storage_cleanup (available_at, id)
where completed_at is null;

-- Once deletion starts, future DB writes must not attach this immutable key.
-- Keep the fence even after success, or after an ambiguous storage failure.
create table public.post_storage_deletion_fences (
  object_key text primary key
);

alter table public.post_storage_cleanup enable row level security;
alter table public.post_storage_deletion_fences enable row level security;
revoke all on public.post_storage_cleanup, public.post_storage_deletion_fences from public, anon, authenticated;

-- Recognize URL aliases conservatively for reference protection. This is not
-- permission to delete: the worker separately verifies the exact storage location.
create function public.post_storage_url_key(p_url text) returns text
language plpgsql immutable strict set search_path = '' as $$
declare
  path text;
  escaped text[];
  position integer;
begin
  path := substring(btrim(translate(p_url, chr(9) || chr(10) || chr(13), '')) from '(?i)^https?://[^/?#]+(/[^?#]*)');
  if path is null or length(path) > 2048 then return null; end if;
  path := replace(path, chr(92), '/');
  while path ~ '%[0-9a-fA-F]{2}' loop
    escaped := regexp_match(path, '%([0-9a-fA-F]{2})');
    position := get_byte(decode(escaped[1], 'hex'), 0);
    path := overlay(path placing
      case when position between 33 and 126 and position <> 37 then chr(position) else '~' end
      from strpos(path, '%' || escaped[1]) for 3);
  end loop;
  path := regexp_replace(path, '/\./', '/', 'g');
  while path ~ '/[^/]+/\.\./' loop
    path := regexp_replace(path, '/[^/]+/\.\./', '/', 'g');
  end loop;
  return substring(path from '/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/[A-Za-z0-9_./-]+)$');
end;
$$;

create function public.post_storage_media(p_row jsonb) returns setof text
language sql immutable set search_path = '' as $$
  select url
  from (
    select p_row->>'image_url' as url
    union all select p_row->>'video_url'
    union all select p_row->>'thumbnail_url'
    union all select p_row->>'base_image_url'
    union all select regexp_replace(p_row->>'image_url', '\.webp([?#]|$)', '-source.webp\1')
      where p_row->>'content_type' = 'enhancement'
    union all select p_row->>'artwork_url'
    union all select p_row->>'custom_artwork_url'
    union all select p_row->>'photo_url'
    union all select p_row->>'logo_url'
    union all select p_row->>'icon_url'
    union all select p_row->>'hero_image_url'
    union all select p_row->>'cta_image_url'
    union all select p_row->>'alt_logo_url'
    union all select p_row->>'avatar_url'
    union all select v #>> '{}'
      from jsonb_path_query(
        jsonb_build_array(p_row->'slides', p_row->'image_urls', p_row->'typography_meta', p_row->'generation_params'),
        '$.** ? (@.type() == "string")'
      ) as v
  ) as media
  where nullif(url, '') is not null;
$$;

create view public.post_storage_reference_keys as
select public.post_storage_url_key(media) as object_key
from (
  select to_jsonb(p) from public.posts p
  union all select to_jsonb(p) from public.post_slides p
  union all select to_jsonb(p) from public.post_versions p
  union all select to_jsonb(p) from public.post_slide_versions p
  union all select to_jsonb(p) from public.workspace_posts p
  union all select to_jsonb(p) from public.simulagol_editorial_drafts p
  union all select to_jsonb(p) from public.studio_documents p
  union all select to_jsonb(p) from public.brand_reference_photos p
  union all select to_jsonb(p) from public.style_reference_photos p
  union all select to_jsonb(p) from public.brands p
  union all select to_jsonb(p) from public.workspaces p
  union all select to_jsonb(p) from public.landing_content p
  union all select to_jsonb(p) from public.profiles p
) as sources(row_data)
cross join lateral public.post_storage_media(sources.row_data) as media;

revoke all on public.post_storage_reference_keys from public, anon, authenticated;

-- An attaching transaction and the worker serialize only on the shared object
-- key. The worker then rechecks committed references before it opens the fence.
create function public.guard_post_storage_references() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  k text;
begin
  for k in
    select distinct public.post_storage_url_key(url) from public.post_storage_media(to_jsonb(new)) url
    where public.post_storage_url_key(url) is not null
    order by 1
  loop
    perform pg_advisory_xact_lock_shared(hashtextextended(k, 639457));
    if exists (select 1 from public.post_storage_deletion_fences f where f.object_key = k) then
      raise exception 'The selected post media is no longer available' using errcode = '23514';
    end if;
  end loop;
  return new;
end;
$$;

do $$
declare target text;
begin
  foreach target in array array[
    'posts', 'post_slides', 'post_versions', 'post_slide_versions', 'workspace_posts',
    'simulagol_editorial_drafts', 'studio_documents', 'brand_reference_photos',
    'style_reference_photos', 'brands', 'workspaces', 'landing_content', 'profiles'
  ] loop
    execute format('create trigger guard_post_storage_references before insert or update on public.%I
      for each row execute function public.guard_post_storage_references()', target);
  end loop;
end;
$$;

-- A parent BEFORE DELETE sees its children and their owner before FK cascades
-- remove the join path. A child-only delete uses the still-present parent.
create function public.queue_removed_post_storage() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid;
  previous jsonb := to_jsonb(old);
  current_media text[];
begin
  if tg_table_name = 'posts' then
    owner_id := old.user_id;
  elsif tg_table_name = 'post_slide_versions' then
    select p.user_id into owner_id from public.post_slides s
    join public.posts p on p.id = s.post_id where s.id = old.post_slide_id;
  else
    select p.user_id into owner_id from public.posts p where p.id = old.post_id;
  end if;
  if owner_id is null then return old; end if;

  if tg_op = 'UPDATE' then
    current_media := array(select public.post_storage_media(to_jsonb(new)));
    if current_media = array(select public.post_storage_media(previous)) then return new; end if;
  else
    current_media := array[]::text[];
  end if;

  insert into public.post_storage_cleanup (user_id, asset_url, object_key)
  select distinct owner_id, url, public.post_storage_url_key(url)
  from public.post_storage_media(previous) url
  where url <> all(current_media) and octet_length(url) <= 2048
  on conflict (user_id, asset_url) do nothing;

  if tg_op = 'DELETE' and tg_table_name in ('posts', 'post_slides') then
    insert into public.post_storage_cleanup (user_id, asset_url, object_key)
    select distinct owner_id, url, public.post_storage_url_key(url)
    from (
      select to_jsonb(v) as row_data from public.post_versions v
        where tg_table_name = 'posts' and v.post_id = old.id
      union all select to_jsonb(s) from public.post_slides s
        where tg_table_name = 'posts' and s.post_id = old.id
      union all select to_jsonb(v) from public.post_slide_versions v
        join public.post_slides s on s.id = v.post_slide_id
        where (tg_table_name = 'posts' and s.post_id = old.id)
           or (tg_table_name = 'post_slides' and s.id = old.id)
    ) as child
    cross join lateral public.post_storage_media(child.row_data) url
    where octet_length(url) <= 2048
    on conflict (user_id, asset_url) do nothing;
  end if;
  if tg_op = 'UPDATE' then return new; end if;
  return old;
end;
$$;

create trigger queue_removed_post_storage before delete or update of image_url, thumbnail_url, base_image_url
on public.posts for each row execute function public.queue_removed_post_storage();
create trigger queue_removed_post_storage before delete or update of image_url, thumbnail_url, base_image_url
on public.post_slides for each row execute function public.queue_removed_post_storage();
create trigger queue_removed_post_storage before delete or update of image_url, thumbnail_url, base_image_url
on public.post_versions for each row execute function public.queue_removed_post_storage();
create trigger queue_removed_post_storage before delete or update of image_url, thumbnail_url, base_image_url
on public.post_slide_versions for each row execute function public.queue_removed_post_storage();

-- The old log carried no asset-owner provenance. Keep its rows intact for
-- reconciliation, and send newly pruned versions to the owner-aware queue.
drop trigger if exists log_enhancement_source_cleanup_trigger on public.posts;
drop trigger if exists log_post_slide_cleanup_trigger on public.post_slides;

create or replace function public.limit_post_versions() returns trigger
language plpgsql set search_path = '' as $$
begin
  delete from public.post_versions
  where id in (
    select id from public.post_versions where post_id = new.post_id
    order by version_number desc offset 10
  );
  return new;
end;
$$;

-- Historical related posts remain independent when one is permanently deleted.
alter table public.posts drop constraint if exists posts_root_post_id_fkey;
alter table public.posts add constraint posts_root_post_id_fkey
  foreign key (root_post_id) references public.posts(id) on delete set null;

create function public.purge_trashed_posts(p_cutoff timestamptz, p_limit integer) returns integer
language sql security definer set search_path = '' as $$
  with candidates as (
    select id from public.posts where trashed_at <= p_cutoff
    order by trashed_at, id limit greatest(0, least(p_limit, 50)) for update skip locked
  ), removed as (
    delete from public.posts p using candidates c where p.id = c.id returning p.id
  )
  select count(*)::integer from removed;
$$;

create function public.restore_trashed_post(p_id uuid, p_user_id uuid, p_expires_at timestamptz) returns boolean
language sql security definer set search_path = '' as $$
  with restored as (
    update public.posts set trashed_at = null, expires_at = p_expires_at
    where id = p_id and user_id = p_user_id and trashed_at is not null returning id
  )
  select exists(select 1 from restored);
$$;

create function public.delete_owned_post(p_id uuid, p_user_id uuid, p_trashed boolean) returns boolean
language sql security definer set search_path = '' as $$
  with removed as (
    delete from public.posts where id = p_id and user_id = p_user_id
      and (trashed_at is not null) = p_trashed returning id
  )
  select exists(select 1 from removed);
$$;

-- Retain the historical RPC name for older callers, with the same trash policy
-- used by the current scheduler. Expiration alone only moves a post to trash.
create or replace function public.delete_expired_posts() returns integer
language sql security definer set search_path = '' as $$
  select public.purge_trashed_posts(now() - interval '30 days', 50);
$$;

create function public.pending_post_storage_cleanup(p_limit integer)
returns table(id uuid, user_id uuid, asset_url text, object_key text)
language sql security definer set search_path = '' as $$
  select q.id, q.user_id, q.asset_url, q.object_key
  from public.post_storage_cleanup q
  where q.completed_at is null and q.available_at <= now()
  order by q.available_at, q.id limit greatest(0, least(p_limit, 100));
$$;

-- One exact key per lease and acknowledgement. Missing provider configuration
-- or unverifiable location leaves the row intact for a future retry or review.
create function public.claim_post_storage_cleanup(p_id uuid, p_location text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  candidate public.post_storage_cleanup%rowtype;
  token uuid;
begin
  select * into candidate from public.post_storage_cleanup q
  where q.id = p_id and q.completed_at is null and q.available_at <= now()
  for update skip locked;
  if not found then return null; end if;

  if p_location is null or candidate.object_key is null
    or not starts_with(candidate.object_key, candidate.user_id::text || '/')
    or (candidate.location is not null and candidate.location <> p_location)
  then
    update public.post_storage_cleanup set available_at = now() + interval '1 day',
      last_error = 'storage location or ownership unverified' where id = p_id;
    return null;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(candidate.object_key, 639457));
  if exists (select 1 from public.post_storage_reference_keys r where r.object_key = candidate.object_key) then
    update public.post_storage_cleanup set available_at = now() + interval '1 hour',
      last_error = 'object is referenced' where id = p_id;
    return null;
  end if;

  insert into public.post_storage_deletion_fences values (candidate.object_key) on conflict do nothing;
  token := gen_random_uuid();
  update public.post_storage_cleanup set available_at = now() + interval '10 minutes',
    attempts = attempts + 1, location = p_location, lease_token = token, last_error = null where id = p_id;
  return token;
end;
$$;

create function public.finish_post_storage_cleanup(p_id uuid, p_token uuid, p_deleted boolean) returns boolean
language sql security definer set search_path = '' as $$
  with acknowledged as (
    update public.post_storage_cleanup
    set completed_at = case when p_deleted then now() end,
      available_at = now() + make_interval(mins => (2 ^ least(attempts, 9))::integer),
      last_error = case when p_deleted then null else 'storage deletion failed' end,
      lease_token = null
    where id = p_id and lease_token = p_token returning id
  )
  select exists(select 1 from acknowledged);
$$;

revoke all on function public.guard_post_storage_references(), public.queue_removed_post_storage(),
  public.post_storage_url_key(text), public.post_storage_media(jsonb),
  public.purge_trashed_posts(timestamptz,integer), public.restore_trashed_post(uuid,uuid,timestamptz),
  public.delete_owned_post(uuid,uuid,boolean), public.delete_expired_posts(),
  public.pending_post_storage_cleanup(integer), public.claim_post_storage_cleanup(uuid,text),
  public.finish_post_storage_cleanup(uuid,uuid,boolean),
  public.get_pending_storage_cleanup(integer), public.mark_storage_cleaned(uuid)
  from public, anon, authenticated;

grant execute on function public.purge_trashed_posts(timestamptz,integer),
  public.restore_trashed_post(uuid,uuid,timestamptz), public.delete_owned_post(uuid,uuid,boolean),
  public.delete_expired_posts(), public.pending_post_storage_cleanup(integer),
  public.claim_post_storage_cleanup(uuid,text), public.finish_post_storage_cleanup(uuid,uuid,boolean) to service_role;

revoke execute on function public.get_pending_storage_cleanup(integer), public.mark_storage_cleaned(uuid) from service_role;
notify pgrst, 'reload schema';
