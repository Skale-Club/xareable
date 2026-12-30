-- Run after rehearsal-bootstrap, baseline, migrations and rehearsal-fixtures in a disposable DB.
begin;
do $$
declare
  owner_id uuid := '11111111-aaaa-4111-8111-111111111111';
  restored_id uuid := '22222222-aaaa-4222-8222-222222222222';
  purged_id uuid := '33333333-aaaa-4333-8333-333333333333';
  slide_id uuid := '44444444-aaaa-4444-8444-444444444444';
  recent_id uuid := '55555555-aaaa-4555-8555-555555555555';
  fixture_user text := 'cleanup-fixture@example.invalid';
  base_url text := 'https://cdn.example.invalid/' || owner_id || '/';
  shared_url text := base_url || 'enhancement/' || purged_id || '.webp';
  alias_url text := replace(shared_url, '/11111111', '/%311111111') || '?v=1#reference';
  old_url text := base_url || 'generated/' || restored_id || '.webp';
  child_url text := base_url || 'carousel/' || purged_id || '/slide-1.webp';
  descendant_url text := base_url || 'carousel/' || purged_id || '/slide-1-v2-' || slide_id || '.webp';
  shared_job uuid;
  child_job uuid;
  test_lease uuid;
begin
  insert into auth.users(id, email, email_confirmed_at) values (owner_id, fixture_user, now());
  insert into public.posts(id,user_id,content_type,image_url,trashed_at,expires_at)
    values (purged_id,owner_id,'enhancement',shared_url,now() - interval '40 days',now() - interval '5 days');
  insert into public.posts(id,user_id,root_post_id,parent_post_id,image_url,trashed_at)
    values (restored_id,owner_id,purged_id,purged_id,alias_url,now() - interval '40 days'),
           (recent_id,owner_id,null,null,null,now());
  insert into public.post_slides(id,post_id,slide_number,image_url) values (slide_id,purged_id,1,child_url);
  insert into public.post_slide_versions(post_slide_id,version_number,image_url) values (slide_id,2,descendant_url);
  insert into public.version_cleanup_log(version_id,image_url)
    values (recent_id,'https://unverified.example.invalid/storage/v1/object/public/user_assets/raw.webp');

  if has_function_privilege('authenticated','public.purge_trashed_posts(timestamptz,integer)','EXECUTE')
    or has_function_privilege('anon','public.claim_post_storage_cleanup(uuid,text)','EXECUTE')
    or not has_function_privilege('service_role','public.restore_trashed_post(uuid,uuid,timestamptz)','EXECUTE')
  then raise exception 'cleanup RPC grants exceeded the trusted server role'; end if;
  if public.restore_trashed_post(restored_id,recent_id,now() + interval '30 days')
    then raise exception 'wrong owner could restore'; end if;
  if not public.restore_trashed_post(restored_id,owner_id,now() + interval '30 days')
    then raise exception 'restore did not win before purge'; end if;
  if public.delete_owned_post(restored_id,owner_id,true)
    then raise exception 'permanent trash deletion accepted an active post'; end if;

  -- Simulate a transaction abort after the deletion and after its trigger enqueues media.
  begin
    perform public.purge_trashed_posts(now() - interval '30 days',50);
    raise exception using errcode = 'ZX001', message = 'roll back the purge';
  exception when sqlstate 'ZX001' then null;
  end;
  if not exists (select 1 from public.posts where id = purged_id)
    or exists (select 1 from public.post_storage_cleanup where user_id = owner_id)
    then raise exception 'outbox and permanent deletion did not roll back together'; end if;

  if public.purge_trashed_posts(now() - interval '30 days',50) <> 1
    then raise exception 'purge affected the wrong number of posts'; end if;
  if public.restore_trashed_post(purged_id,owner_id,now() + interval '30 days')
    then raise exception 'restore succeeded after purge'; end if;
  if not exists (select 1 from public.posts where id = restored_id and root_post_id is null and parent_post_id is null and trashed_at is null)
    then raise exception 'purge cascaded to the restored descendant'; end if;
  if not exists (select 1 from public.posts where id = recent_id)
    then raise exception 'purge removed a recent trash row'; end if;
  if not exists (select 1 from public.version_cleanup_log where version_id = recent_id and cleaned_at is null)
    then raise exception 'unrelated legacy cleanup entry was altered'; end if;
  if (select count(*) from public.post_storage_cleanup where user_id = owner_id) <> 4
    then raise exception 'purge did not queue each exact object'; end if;

  select id into shared_job from public.post_storage_cleanup where asset_url = shared_url;
  select id into child_job from public.post_storage_cleanup where asset_url = child_url;
  if public.claim_post_storage_cleanup(shared_job,'r2:fixture:bucket') is not null
    then raise exception 'a URL alias still references the purged asset'; end if;
  test_lease := public.claim_post_storage_cleanup(child_job,'r2:fixture:bucket');
  if test_lease is null or public.claim_post_storage_cleanup(child_job,'r2:fixture:bucket') is not null
    then raise exception 'the same object job was claimed twice'; end if;
  begin
    update public.posts set image_url = child_url where id = restored_id;
    raise exception 'new live reference accepted after deletion started';
  exception when check_violation then null;
  end;
  if not public.finish_post_storage_cleanup(child_job,test_lease,false)
    then raise exception 'provider failure was not recorded'; end if;
  if not exists (select 1 from public.post_storage_cleanup
    where id = child_job and completed_at is null and available_at > now() and attempts = 1)
    then raise exception 'failed delete was not retained with backoff'; end if;

  update public.post_storage_cleanup set available_at = now() where id = child_job;
  if public.claim_post_storage_cleanup(child_job,'r2:fixture:different-bucket') is not null
    then raise exception 'the delete was redirected to a different bucket'; end if;
  update public.post_storage_cleanup set available_at = now() where id = child_job;
  test_lease := public.claim_post_storage_cleanup(child_job,'r2:fixture:bucket');
  if test_lease is null or not public.finish_post_storage_cleanup(child_job,test_lease,true)
    then raise exception 'retry did not succeed after storage recovered'; end if;
  if not exists (select 1 from public.post_storage_cleanup where id = child_job and completed_at is not null and attempts = 2)
    then raise exception 'retry success was not acknowledged'; end if;

  insert into public.post_versions(post_id,version_number,image_url)
    select restored_id,g, case when g=1 then old_url else base_url || 'generated/' || gen_random_uuid() || '.webp' end
    from generate_series(1,11) g;
  if not exists (select 1 from public.post_storage_cleanup where asset_url = old_url and user_id = owner_id and completed_at is null)
    then raise exception 'normal version retention bypassed the durable queue'; end if;
end;
$$;
rollback;
