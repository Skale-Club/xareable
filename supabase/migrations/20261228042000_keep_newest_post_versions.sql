create or replace function public.limit_post_versions()
returns trigger language plpgsql set search_path = '' as $$
begin
  with removed as (
    delete from public.post_versions
    where id in (
      select id from public.post_versions
      where post_id = new.post_id
      order by version_number desc offset 10
    )
    returning id, image_url, thumbnail_url
  )
  insert into public.version_cleanup_log (version_id, image_url, thumbnail_url)
    select id, image_url, thumbnail_url from removed
    on conflict do nothing;
  return new;
end;
$$;

-- A promotion must never leave two independently deletable copies of the same asset.
create or replace function public.promote_post_version(
  p_post_id uuid, p_user_id uuid, p_original_url text, p_version_id uuid
) returns boolean language plpgsql set search_path = '' as $$
declare
  candidate public.post_versions%rowtype;
begin
  perform 1 from public.posts
    where id = p_post_id and user_id = p_user_id and image_url is not distinct from p_original_url
    for update;
  if not found then return false; end if;

  select * into candidate from public.post_versions
    where post_id = p_post_id order by version_number limit 1 for update;
  if not found or candidate.id is distinct from p_version_id then return false; end if;

  update public.posts set image_url = candidate.image_url, thumbnail_url = candidate.thumbnail_url,
    base_image_url = candidate.base_image_url, typography_meta = candidate.typography_meta
    where id = p_post_id;
  delete from public.post_versions where id = candidate.id;
  return true;
end;
$$;
revoke all on function public.promote_post_version(uuid,uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.promote_post_version(uuid,uuid,text,uuid) to service_role;
