-- Structure of the production public schema on 2026-12-21, after migration 20261217000000.
-- No rows. Used only by scripts/dev-db/setup.ts to create the local development database:
-- the numbered migrations cannot rebuild one, because the first tables predate them.
SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

CREATE TYPE public.landing_content_type AS ENUM (
    'feature',
    'step',
    'testimonial'
);

CREATE FUNCTION public.accept_workspace_invites(p_user_id uuid, p_email text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  pending public.workspace_invites%rowtype;
  accepted integer := 0;
begin
  if public.find_confirmed_workspace_user(p_email) is distinct from p_user_id then
    return 0;
  end if;

  for pending in
    select * from public.workspace_invites
    where email = lower(btrim(p_email)) and accepted_at is null and expires_at > now()
    order by id
    for update
  loop
    insert into public.workspace_members (workspace_id, user_id, role)
    values (pending.workspace_id, p_user_id, pending.role)
    on conflict (workspace_id, user_id) do nothing;

    update public.workspace_invites set accepted_at = now() where id = pending.id;
    accepted := accepted + 1;
  end loop;

  return accepted;
end;
$$;

CREATE FUNCTION public.add_workspace_creator_as_owner() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.kind = 'personal' then
    insert into public.workspace_members (workspace_id, user_id, role)
    values (new.id, new.created_by, 'owner')
    on conflict (workspace_id, user_id) do update set role = 'owner';
  end if;
  return new;
end;
$$;

CREATE FUNCTION public.apply_credit_purchase_tx(p_user_id uuid, p_credits_micros bigint, p_payment_intent_id text, p_description text, p_metadata jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
  v_balance_before bigint;
  v_balance_after bigint;
  v_lifetime_purchased bigint;
BEGIN
  -- Check if already applied (idempotency)
  IF EXISTS (SELECT 1 FROM credit_transactions WHERE stripe_payment_intent_id = p_payment_intent_id) THEN
    RETURN;
  END IF;

  -- Lock the row for update to prevent concurrent updates (Race condition fix)
  SELECT balance_micros, lifetime_purchased_micros INTO v_balance_before, v_lifetime_purchased
  FROM user_credits WHERE user_id = p_user_id FOR UPDATE;

  IF NOT FOUND THEN
    v_balance_before := 0;
    v_lifetime_purchased := 0;
    
    INSERT INTO user_credits (user_id, balance_micros, lifetime_purchased_micros)
    VALUES (p_user_id, p_credits_micros, p_credits_micros);
    
    v_balance_after := p_credits_micros;
  ELSE
    v_balance_after := v_balance_before + p_credits_micros;
    
    UPDATE user_credits 
    SET balance_micros = v_balance_after,
        lifetime_purchased_micros = v_lifetime_purchased + p_credits_micros
    WHERE user_id = p_user_id;
  END IF;

  INSERT INTO credit_transactions (
    user_id, type, amount_micros, balance_before_micros, balance_after_micros, stripe_payment_intent_id, description, metadata
  ) VALUES (
    p_user_id, 'purchase', p_credits_micros, v_balance_before, v_balance_after, p_payment_intent_id, p_description, p_metadata
  );
END;
$$;

CREATE FUNCTION public.claim_affiliate_payout(p_affiliate_id uuid, p_amount bigint) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
  v_claim_token bigint;
BEGIN
  UPDATE public.affiliate_settings
    SET pending_commission_micros = pending_commission_micros - p_amount,
        total_commission_paid_micros = COALESCE(total_commission_paid_micros, 0) + p_amount
  WHERE user_id = p_affiliate_id
    AND pending_commission_micros >= p_amount
  RETURNING total_commission_paid_micros INTO v_claim_token;

  -- NULL when no row matched: ineligible, or a concurrent claimant already
  -- took the balance. The caller MUST NOT transfer on NULL.
  RETURN v_claim_token;
END;
$$;

CREATE FUNCTION public.claim_auto_recharge(p_user_id uuid) RETURNS timestamp with time zone
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
  v_claimed timestamptz;
BEGIN
  UPDATE public.user_credits
    SET last_auto_recharge_at = now()
  WHERE user_id = p_user_id
    AND auto_recharge_enabled = true
    AND balance_micros < auto_recharge_threshold_micros
    AND (last_auto_recharge_at IS NULL OR last_auto_recharge_at < now() - interval '10 minutes')
  RETURNING last_auto_recharge_at INTO v_claimed;

  RETURN v_claimed; -- NULL if no row matched (ineligible, or lost the race to a concurrent claimant)
END;
$$;

SET default_tablespace = '';

SET default_table_access_method = heap;

CREATE TABLE public.simulagol_editorial_drafts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    source_key text NOT NULL,
    article_id text NOT NULL,
    revision integer NOT NULL,
    category text NOT NULL,
    competition text NOT NULL,
    headline text NOT NULL,
    caption text NOT NULL,
    artwork_url text,
    custom_artwork_url text,
    allow_auto boolean DEFAULT false NOT NULL,
    state text DEFAULT 'review'::text NOT NULL,
    error_message text,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT simulagol_editorial_drafts_category_check CHECK ((category = ANY (ARRAY['champion'::text, 'news'::text]))),
    CONSTRAINT simulagol_editorial_drafts_revision_check CHECK ((revision > 0)),
    CONSTRAINT simulagol_editorial_drafts_state_check CHECK ((state = ANY (ARRAY['review'::text, 'dismissed'::text, 'sending'::text, 'submitted'::text])))
);

CREATE FUNCTION public.claim_simulagol_editorial(p_user uuid, p_id uuid, p_updated timestamp with time zone, p_auto boolean, p_published timestamp with time zone) RETURNS SETOF public.simulagol_editorial_drafts
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  settings public.simulagol_editorial_settings;
begin
  if p_auto then
    select * into settings from public.simulagol_editorial_settings
      where user_id = p_user for update;
    if settings.mode is distinct from 'auto' or settings.auto_since is null or p_published < settings.auto_since then
      return;
    end if;
  end if;
  return query update public.simulagol_editorial_drafts
    set state = 'sending', error_message = null
    where user_id = p_user and id = p_id and updated_at = p_updated and state = 'review'
      and (not p_auto or (category = 'champion' and allow_auto))
    returning *;
end;
$$;

CREATE FUNCTION public.claim_workspace_autopilot_item(p_item_id uuid, p_phase text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

CREATE FUNCTION public.delete_expired_posts() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
declare
  deleted_count integer;
begin
  delete from public.posts
  where expires_at is not null
    and expires_at <= now();

  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

CREATE FUNCTION public.enforce_admin_affiliate_exclusion() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
BEGIN
  -- If trying to set both to true, keep is_affiliate = false
  IF NEW.is_admin = true AND NEW.is_affiliate = true THEN
    NEW.is_affiliate := false;
    RAISE NOTICE 'Cannot set is_affiliate = true for admin users. is_affiliate has been set to false.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.enforce_profile_privileged_columns_lock() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    NEW.is_admin := OLD.is_admin;
    NEW.is_affiliate := OLD.is_affiliate;
    NEW.referred_by_affiliate_id := OLD.referred_by_affiliate_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.enforce_role_mutual_exclusion() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$ BEGIN IF (CASE WHEN NEW.is_admin THEN 1 ELSE 0 END + CASE WHEN NEW.is_affiliate THEN 1 ELSE 0 END + CASE WHEN NEW.is_business THEN 1 ELSE 0 END) > 1 THEN IF NEW.is_admin = true THEN NEW.is_affiliate := false; NEW.is_business := false; ELSIF NEW.is_affiliate = true THEN NEW.is_admin := false; NEW.is_business := false; ELSIF NEW.is_business = true THEN NEW.is_admin := false; NEW.is_affiliate := false; END IF; END IF; RETURN NEW; END; $$;

CREATE FUNCTION public.find_confirmed_workspace_user(p_email text) RETURNS uuid
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  matches uuid[];
  confirmed boolean[];
begin
  select array_agg(candidate.id), array_agg(candidate.email_confirmed)
  into matches, confirmed
  from (
    select id, email_confirmed_at is not null as email_confirmed
    from auth.users
    where lower(btrim(email)) = lower(btrim(p_email))
    limit 2
  ) as candidate;

  if cardinality(matches) > 1 then
    raise exception 'More than one account matches this email address' using errcode = 'P0003';
  end if;

  if confirmed[1] then
    return matches[1];
  end if;
  return null;
end;
$$;

CREATE FUNCTION public.finish_workspace_autopilot_generation(p_item_id uuid, p_post_id uuid, p_error text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

CREATE FUNCTION public.finish_workspace_generation(p_workspace_id uuid, p_id uuid, p_caption text, p_image_url text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

CREATE FUNCTION public.get_current_billing_month() RETURNS date
    LANGUAGE plpgsql
    AS $$
begin
  return date_trunc('month', now() at time zone 'utc')::date;
end;
$$;

CREATE FUNCTION public.get_pending_storage_cleanup(limit_count integer DEFAULT 100) RETURNS TABLE(id uuid, image_url text, thumbnail_url text)
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
begin
  return query
  select vcl.id, vcl.image_url, vcl.thumbnail_url
  from public.version_cleanup_log vcl
  where vcl.cleaned_at is null
  order by vcl.created_at asc
  limit limit_count;
end;
$$;

CREATE FUNCTION public.guard_workspace_approved_post() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

CREATE FUNCTION public.guard_workspace_published_draft() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if (new.caption, new.image_url, new.image_urls) is distinct from (old.caption, old.image_url, old.image_urls)
    and exists (select 1 from public.workspace_post_publications where post_id = old.id) then
    raise exception using errcode = '23514', message = 'Publication has already started.';
  end if;
  return new;
end;
$$;

CREATE FUNCTION public.handle_auth_user_email_updated() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  UPDATE public.profiles
  SET email = LOWER(TRIM(new.email))
  WHERE id = new.id;

  RETURN new;
EXCEPTION
  WHEN OTHERS THEN
    RAISE WARNING 'Error in handle_auth_user_email_updated: %', SQLERRM;
    RETURN new;
END;
$$;

CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  INSERT INTO public.profiles (id, email)
  VALUES (
    new.id,
    COALESCE(LOWER(TRIM(new.email)), '')
  )
  ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email;

  RETURN new;
EXCEPTION
  WHEN OTHERS THEN
    RAISE WARNING 'Error in handle_new_user: %', SQLERRM;
    RETURN new;
END;
$$;

CREATE FUNCTION public.handle_new_user_billing_profile() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
begin
  insert into public.user_billing_profiles (user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

CREATE FUNCTION public.handle_new_user_credits() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
begin
  insert into public.user_credits (user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

CREATE FUNCTION public.increment_usage(p_user_id uuid, p_type text, p_count integer DEFAULT 1) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
declare
  current_month date;
begin
  current_month := public.get_current_billing_month();

  if p_type = 'generation' then
    -- Insert or update generation count
    insert into public.usage_tracking (user_id, billing_month, generations_count)
    values (p_user_id, current_month, p_count)
    on conflict (user_id, billing_month)
    do update set
      generations_count = usage_tracking.generations_count + p_count,
      updated_at = now();

  elsif p_type = 'edit' then
    -- Insert or update edit count
    insert into public.usage_tracking (user_id, billing_month, edits_count)
    values (p_user_id, current_month, p_count)
    on conflict (user_id, billing_month)
    do update set
      edits_count = usage_tracking.edits_count + p_count,
      updated_at = now();
  end if;
end;
$$;

CREATE FUNCTION public.is_platform_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.platform_admins
    where user_id = auth.uid() and role = 'platform_admin'
  );
$$;

CREATE FUNCTION public.is_workspace_member(target_workspace_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.workspace_members
    where workspace_id = target_workspace_id and user_id = auth.uid()
  );
$$;

CREATE FUNCTION public.is_workspace_owner(target_workspace_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.workspace_members
    where workspace_id = target_workspace_id and user_id = auth.uid() and role = 'owner'
  );
$$;

CREATE FUNCTION public.keep_workspace_owner() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if old.role <> 'owner' then
    return null;
  end if;
  if tg_op = 'UPDATE' then
    if new.role = 'owner' and new.workspace_id = old.workspace_id then
      return null;
    end if;
  end if;

  update public.workspaces set updated_at = updated_at
  where id = old.workspace_id and kind = 'company';
  if found and not exists (
    select 1 from public.workspace_members where workspace_id = old.workspace_id and role = 'owner'
  ) then
    raise exception 'A workspace must keep at least one owner' using errcode = '23514';
  end if;

  return null;
end;
$$;

CREATE FUNCTION public.limit_post_versions() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  max_versions int := 10;
  v_old_version_id uuid;
  v_old_image_url text;
  v_old_thumbnail_url text;
begin
  -- Find versions to delete (keep only the latest 10)
  for v_old_version_id, v_old_image_url, v_old_thumbnail_url in
    select id, image_url, thumbnail_url
    from public.post_versions
    where post_id = new.post_id
    order by version_number asc
    offset max_versions
  loop
    -- Delete the version record
    delete from public.post_versions where id = v_old_version_id;
    
    -- Log for potential cleanup (we can't directly delete from storage here)
    -- The application should handle storage cleanup based on this log
    insert into public.version_cleanup_log (version_id, image_url, thumbnail_url, created_at)
    values (v_old_version_id, v_old_image_url, v_old_thumbnail_url, now())
    on conflict do nothing;
  end loop;
  
  return new;
end;
$$;

CREATE FUNCTION public.log_enhancement_source_cleanup() RETURNS trigger
    LANGUAGE plpgsql
    AS $_$
declare
  v_source_url text;
begin
  if old.content_type = 'enhancement' and old.image_url is not null then
    -- Convention: replace ".webp" suffix with "-source.webp".
    -- If image_url doesn't match the expected pattern, skip silently.
    if old.image_url ~* '\.webp(\?.*)?$' then
      v_source_url := regexp_replace(old.image_url, '\.webp(\?.*)?$', '-source.webp\1');
      insert into public.version_cleanup_log (version_id, image_url, thumbnail_url, created_at)
      values (old.id, v_source_url, null, now())
      on conflict do nothing;
    end if;
  end if;
  return old;
end;
$_$;

CREATE FUNCTION public.log_post_slide_cleanup() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  insert into public.version_cleanup_log (version_id, image_url, thumbnail_url, created_at)
  values (old.id, old.image_url, old.thumbnail_url, now())
  on conflict do nothing;
  return old;
end;
$$;

CREATE FUNCTION public.mark_storage_cleaned(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
begin
  update public.version_cleanup_log
  set cleaned_at = now()
  where id = p_id;
end;
$$;

CREATE FUNCTION public.materialize_workspace_autopilot(p_workspace_id uuid, p_track_id uuid, p_revision uuid, p_slot timestamp with time zone, p_next_slot timestamp with time zone, p_skip boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

CREATE FUNCTION public.mcp_connection_actor(p_hash text, p_resource text) RETURNS TABLE(workspace_id uuid, user_id uuid, name text, slug text, role text, can_write boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select c.workspace_id, c.user_id, w.name, w.slug, m.role, c.can_write and m.role in ('owner', 'manager', 'creator')
  from public.mcp_connections c
  join public.workspace_members m using (workspace_id, user_id)
  join public.workspaces w on w.id = c.workspace_id
  join auth.users u on u.id = c.user_id
  where c.access_hash = p_hash and c.resource = p_resource and c.access_expires_at > now() and c.expires_at > now()
    and w.kind = 'company' and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now());
$$;

CREATE FUNCTION public.mcp_decide_authorization(p_request uuid, p_user uuid, p_workspace uuid, p_write boolean, p_code_hash text) RETURNS boolean
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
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

CREATE FUNCTION public.mcp_exchange_token(p_client text, p_resource text, p_credential_hash text, p_redirect text, p_challenge text, p_access_hash text, p_refresh_hash text) RETURNS text
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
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

CREATE FUNCTION public.mcp_list_posts(p_hash text, p_resource text, p_before timestamp with time zone, p_before_id uuid) RETURNS TABLE(id uuid, caption text, image_url text, created_at timestamp with time zone, publication_status text)
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select post.id, post.caption, post.image_url, post.created_at, publication.status
  from public.mcp_connection_actor(p_hash, p_resource) actor
  join public.workspace_posts post on post.workspace_id = actor.workspace_id
  left join public.workspace_post_publications publication on publication.workspace_id = post.workspace_id and publication.post_id = post.id
  where post.trashed_at is null and (p_before is null or (post.created_at, post.id) < (p_before, p_before_id))
  order by post.created_at desc, post.id desc limit 13;
$$;

CREATE FUNCTION public.mcp_list_posts_v2(p_hash text, p_resource text, p_before timestamp with time zone, p_before_id uuid) RETURNS TABLE(id uuid, caption text, image_url text, image_urls text[], created_at timestamp with time zone, publication_status text)
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select post.id, post.caption, post.image_url, post.image_urls, post.created_at, publication.status
  from public.mcp_connection_actor(p_hash, p_resource) actor
  join public.workspace_posts post on post.workspace_id = actor.workspace_id
  left join public.workspace_post_publications publication on publication.workspace_id = post.workspace_id and publication.post_id = post.id
  where post.trashed_at is null and (p_before is null or (post.created_at, post.id) < (p_before, p_before_id))
  order by post.created_at desc, post.id desc limit 13;
$$;

CREATE FUNCTION public.mcp_save_draft(p_hash text, p_resource text, p_id uuid, p_action text, p_caption text, p_image_url text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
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

CREATE FUNCTION public.mcp_save_draft_v2(p_hash text, p_resource text, p_id uuid, p_action text, p_caption text, p_image_url text, p_image_urls text[], p_set_image_urls boolean) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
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

CREATE FUNCTION public.prevent_personal_zernio_company_binding() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  candidate text;
begin
  for candidate in
    select distinct profile_id
    from unnest(array[new.zernio_profile_id, new.global_zernio_profile_id]) as ids(profile_id)
    where profile_id is not null
    order by profile_id
  loop
    perform pg_advisory_xact_lock(hashtextextended('workspace-zernio-profile:' || candidate, 0));
    if exists (select 1 from public.workspace_zernio_settings where profile_id = candidate) then
      raise unique_violation using message = 'Zernio profile is already assigned to a company';
    end if;
  end loop;
  return new;
end;
$$;

CREATE FUNCTION public.process_usage_deduction_tx(p_user_id uuid, p_usage_event_id uuid, p_base_cost_micros bigint, p_markup_multiplier numeric, p_billing_model text, p_is_admin_or_affiliate boolean, p_affiliate_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
  v_charged_amount bigint;
  v_profit_micros bigint;
  v_affiliate_commission bigint;
  v_commission_percent numeric;
  v_profile RECORD;
  v_credits RECORD;
  v_included_before bigint;
  v_pending_before bigint;
  v_included_used bigint;
  v_remaining_after_included bigint;
  v_credit_pack_before bigint;
  v_credit_pack_used bigint;
  v_credit_pack_after bigint;
  v_overage bigint;
  v_included_after bigint;
  v_pending_after bigint;
  v_balance_before bigint;
  v_balance_after bigint;
  v_free_limit int;
  v_free_used int;
  v_free_remaining int;
  v_affiliate_settings RECORD;
BEGIN
  -- Admin and affiliate users don't pay - they use their own API keys
  IF p_is_admin_or_affiliate THEN
    UPDATE usage_events SET charged_amount_micros = 0, affiliate_commission_micros = 0, markup_multiplier = 0 WHERE id = p_usage_event_id;
    RETURN;
  END IF;

  -- Calculate charged amount with markup
  v_charged_amount := GREATEST(ROUND(GREATEST(p_base_cost_micros, 0) * p_markup_multiplier), 0);

  -- Calculate profit (what the platform earns above API costs)
  v_profit_micros := GREATEST(v_charged_amount - GREATEST(p_base_cost_micros, 0), 0);

  -- Calculate affiliate commission based on profit, not raw cost
  IF p_affiliate_id IS NOT NULL AND v_profit_micros > 0 THEN
    -- Get the affiliate's commission percentage
    SELECT commission_share_percent INTO v_commission_percent
    FROM affiliate_settings
    WHERE user_id = p_affiliate_id;

    -- Default to 50% if not set
    IF v_commission_percent IS NULL OR v_commission_percent < 0 OR v_commission_percent > 100 THEN
      v_commission_percent := 50;
    END IF;

    -- Commission is a percentage of the PROFIT, not the raw cost
    v_affiliate_commission := ROUND(v_profit_micros * v_commission_percent / 100);
  ELSE
    v_affiliate_commission := 0;
  END IF;

  IF p_billing_model = 'subscription_overage' THEN
    -- (a) Lock the billing profile; missing profile is a hard error (closes the
    -- fail-open M4 gap where a NULL v_profile let the status check pass through).
    SELECT * INTO v_profile FROM user_billing_profiles WHERE user_id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Billing profile not found';
    END IF;

    -- (b) Lock (or lazily create) the credit-pack balance row.
    SELECT * INTO v_credits FROM user_credits WHERE user_id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN
      INSERT INTO user_credits (
        user_id,
        balance_micros,
        lifetime_purchased_micros,
        lifetime_used_micros
      )
      VALUES (
        p_user_id,
        0,
        0,
        0
      )
      RETURNING * INTO v_credits;
    END IF;

    -- (c) Free generations are honored before any subscription check, matching
    -- checkCredits() in server/quota.ts which grants a free generation regardless
    -- of subscription status. Free generations never earn affiliate commission.
    v_free_limit := COALESCE(v_credits.free_generations_limit, 0);
    v_free_used := COALESCE(v_credits.free_generations_used, 0);
    v_free_remaining := GREATEST(v_free_limit - v_free_used, 0);

    IF v_free_remaining > 0 THEN
      UPDATE user_credits SET free_generations_used = v_free_used + 1 WHERE user_id = p_user_id;
      UPDATE usage_events
      SET charged_amount_micros = 0,
          affiliate_commission_micros = 0,
          markup_multiplier = p_markup_multiplier,
          gross_profit_micros = 0,
          platform_net_micros = 0
      WHERE id = p_usage_event_id;
      RETURN;
    END IF;

    -- (d) Only after the free-generation path is ruled out do we require an
    -- active subscription.
    IF v_profile.subscription_status NOT IN ('active', 'trialing', 'past_due') THEN
      RAISE EXCEPTION 'Active subscription required';
    END IF;

    -- (e) Three-tier waterfall: included subscription credits -> credit pack
    -- balance -> overage (accrued to pending_overage_micros).
    v_included_before := COALESCE(v_profile.included_credits_remaining_micros, 0);
    v_credit_pack_before := COALESCE(v_credits.balance_micros, 0);
    v_pending_before := COALESCE(v_profile.pending_overage_micros, 0);

    v_included_used := LEAST(v_included_before, v_charged_amount);
    v_remaining_after_included := GREATEST(v_charged_amount - v_included_used, 0);
    v_credit_pack_used := LEAST(v_credit_pack_before, v_remaining_after_included);
    v_overage := GREATEST(v_remaining_after_included - v_credit_pack_used, 0);

    v_included_after := v_included_before - v_included_used;
    v_credit_pack_after := v_credit_pack_before - v_credit_pack_used;
    v_pending_after := v_pending_before + v_overage;

    UPDATE user_billing_profiles
    SET included_credits_remaining_micros = v_included_after,
        pending_overage_micros = v_pending_after
    WHERE user_id = p_user_id;

    IF v_credit_pack_used > 0 THEN
      UPDATE user_credits
      SET balance_micros = v_credit_pack_after,
          lifetime_used_micros = COALESCE(v_credits.lifetime_used_micros, 0) + v_credit_pack_used
      WHERE user_id = p_user_id;

      INSERT INTO credit_transactions (
        user_id, type, amount_micros, balance_before_micros, balance_after_micros, usage_event_id, description, metadata
      ) VALUES (
        p_user_id, 'usage', -v_credit_pack_used, v_credit_pack_before, v_credit_pack_after, p_usage_event_id, 'Credit pack usage',
        jsonb_build_object(
          'kind', 'credit_pack_usage',
          'billing_model', 'subscription_overage',
          'base_cost_micros', GREATEST(p_base_cost_micros, 0),
          'markup_multiplier', p_markup_multiplier,
          'profit_micros', v_profit_micros,
          'affiliate_commission_micros', v_affiliate_commission
        )
      );
    END IF;

    IF v_included_used > 0 THEN
      INSERT INTO billing_ledger (
        user_id, entry_type, amount_micros, balance_included_after_micros, pending_overage_after_micros, usage_event_id, metadata
      ) VALUES (
        p_user_id, 'included_credit_usage', -v_included_used, v_included_after, v_pending_before, p_usage_event_id,
        jsonb_build_object('base_cost_micros', GREATEST(p_base_cost_micros, 0), 'markup_multiplier', p_markup_multiplier, 'profit_micros', v_profit_micros)
      );
    END IF;

    IF v_credit_pack_used > 0 THEN
      INSERT INTO billing_ledger (
        user_id, entry_type, amount_micros, balance_included_after_micros, pending_overage_after_micros, usage_event_id, metadata
      ) VALUES (
        p_user_id, 'manual_adjustment', v_credit_pack_used, v_included_after, v_pending_before, p_usage_event_id,
        jsonb_build_object(
          'kind', 'credit_pack_usage',
          'credit_pack_balance_after_micros', v_credit_pack_after,
          'base_cost_micros', GREATEST(p_base_cost_micros, 0),
          'markup_multiplier', p_markup_multiplier,
          'profit_micros', v_profit_micros
        )
      );
    END IF;

    IF v_overage > 0 THEN
      INSERT INTO billing_ledger (
        user_id, entry_type, amount_micros, balance_included_after_micros, pending_overage_after_micros, usage_event_id, metadata
      ) VALUES (
        p_user_id, 'overage_accrual', v_overage, v_included_after, v_pending_after, p_usage_event_id,
        jsonb_build_object('base_cost_micros', GREATEST(p_base_cost_micros, 0), 'markup_multiplier', p_markup_multiplier, 'profit_micros', v_profit_micros)
      );
    END IF;

    UPDATE usage_events
    SET charged_amount_micros = v_charged_amount,
        affiliate_commission_micros = v_affiliate_commission,
        markup_multiplier = p_markup_multiplier,
        gross_profit_micros = v_profit_micros,
        platform_net_micros = v_profit_micros - v_affiliate_commission
    WHERE id = p_usage_event_id;
  ELSE
    -- credits_topup model (unchanged from the live definition)
    SELECT * INTO v_credits FROM user_credits WHERE user_id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'User credits not found';
    END IF;

    v_free_limit := COALESCE(v_credits.free_generations_limit, 0);
    v_free_used := COALESCE(v_credits.free_generations_used, 0);
    v_free_remaining := GREATEST(v_free_limit - v_free_used, 0);

    -- Free generations don't generate affiliate commission
    IF v_free_remaining > 0 THEN
      UPDATE user_credits SET free_generations_used = v_free_used + 1 WHERE user_id = p_user_id;
      UPDATE usage_events SET charged_amount_micros = 0, affiliate_commission_micros = 0, markup_multiplier = p_markup_multiplier WHERE id = p_usage_event_id;
      RETURN;
    END IF;

    v_balance_before := COALESCE(v_credits.balance_micros, 0);
    IF v_balance_before < v_charged_amount THEN
      RAISE EXCEPTION 'Insufficient credits';
    END IF;

    v_balance_after := v_balance_before - v_charged_amount;

    UPDATE user_credits
    SET balance_micros = v_balance_after,
        lifetime_used_micros = COALESCE(v_credits.lifetime_used_micros, 0) + v_charged_amount
    WHERE user_id = p_user_id;

    INSERT INTO credit_transactions (
      user_id, type, amount_micros, balance_before_micros, balance_after_micros, usage_event_id, description, metadata
    ) VALUES (
      p_user_id, 'usage', -v_charged_amount, v_balance_before, v_balance_after, p_usage_event_id, 'Usage charge',
      jsonb_build_object(
        'base_cost_micros', GREATEST(p_base_cost_micros, 0),
        'markup_multiplier', p_markup_multiplier,
        'profit_micros', v_profit_micros,
        'affiliate_commission_micros', v_affiliate_commission
      )
    );

    UPDATE usage_events
    SET charged_amount_micros = v_charged_amount,
        affiliate_commission_micros = v_affiliate_commission,
        markup_multiplier = p_markup_multiplier,
        gross_profit_micros = v_profit_micros,
        platform_net_micros = v_profit_micros - v_affiliate_commission
    WHERE id = p_usage_event_id;
  END IF;

  -- Affiliate commission accrual (runs for both billing models; identical to
  -- the live definition)
  IF p_affiliate_id IS NOT NULL AND v_affiliate_commission > 0 THEN
    SELECT * INTO v_affiliate_settings FROM affiliate_settings WHERE user_id = p_affiliate_id FOR UPDATE;
    IF FOUND THEN
      UPDATE affiliate_settings
      SET total_commission_earned_micros = COALESCE(total_commission_earned_micros, 0) + v_affiliate_commission,
          pending_commission_micros = COALESCE(pending_commission_micros, 0) + v_affiliate_commission
      WHERE user_id = p_affiliate_id;
    ELSE
      INSERT INTO affiliate_settings (user_id, total_commission_earned_micros, pending_commission_micros)
      VALUES (p_affiliate_id, v_affiliate_commission, v_affiliate_commission);
    END IF;

    INSERT INTO credit_transactions (
      user_id, type, amount_micros, balance_before_micros, balance_after_micros, usage_event_id, description, metadata
    ) VALUES (
      p_affiliate_id, 'affiliate_commission', v_affiliate_commission, 0, 0, p_usage_event_id, 'Affiliate commission accrued',
      jsonb_build_object('source_user_id', p_user_id, 'profit_micros', v_profit_micros, 'commission_percent', v_commission_percent)
    );
  END IF;
END;
$$;

CREATE FUNCTION public.provision_company_workspace(p_actor_id uuid, p_name text, p_slug text, p_language text, p_timezone text, p_owner_email text) RETURNS TABLE(workspace jsonb, created boolean)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  owner_id uuid;
  company public.workspaces%rowtype;
  was_created boolean;
begin
  perform 1
  from public.platform_admins
  where user_id = p_actor_id and role = 'platform_admin'
  for share;
  if not found then
    raise exception 'Platform access required' using errcode = '42501';
  end if;

  if not exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone) then
    raise exception 'Choose a valid time zone' using errcode = '22023';
  end if;

  owner_id := public.find_confirmed_workspace_user(p_owner_email);
  if owner_id is null then
    raise exception 'An existing account with a confirmed email is required' using errcode = 'P0002';
  end if;

  insert into public.workspaces (name, slug, kind, language, timezone, created_by)
  values (p_name, p_slug, 'company', p_language, p_timezone, p_actor_id)
  on conflict (slug) do nothing
  returning * into company;
  was_created := found;

  if was_created then
    insert into public.workspace_members (workspace_id, user_id, role)
    values (company.id, owner_id, 'owner');

    insert into public.platform_audit_events (actor_id, action, workspace_id, details)
    values (p_actor_id, 'workspace.create', company.id, jsonb_build_object('slug', company.slug, 'owner_id', owner_id));
  else
    select * into company
    from public.workspaces
    where slug = p_slug
    for share;

    if company.kind is distinct from 'company' or not exists (
      select 1 from public.workspace_members
      where workspace_id = company.id and user_id = owner_id and role = 'owner'
    ) then
      raise exception 'That workspace URL is already in use by a different workspace' using errcode = '23505';
    end if;
  end if;

  return query select jsonb_build_object(
    'id', company.id,
    'name', company.name,
    'slug', company.slug,
    'kind', company.kind,
    'language', company.language,
    'timezone', company.timezone,
    'is_skale_club', company.is_skale_club
  ), was_created;
end;
$$;

CREATE FUNCTION public.record_platform_workspace_entry(p_actor_id uuid, p_workspace_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform 1
  from public.platform_admins
  where user_id = p_actor_id and role = 'platform_admin'
  for share;
  if not found then
    raise exception 'Platform access required' using errcode = '42501';
  end if;

  perform 1 from public.workspaces where id = p_workspace_id and kind = 'company' for key share;
  if not found then
    raise exception 'Workspace not found' using errcode = 'P0002';
  end if;

  perform 1 from public.workspace_members where workspace_id = p_workspace_id and user_id = p_actor_id for share;
  if not found then
    raise exception 'Company membership required' using errcode = '42501';
  end if;

  insert into public.platform_audit_events (actor_id, action, workspace_id)
  values (p_actor_id, 'workspace.enter', p_workspace_id);
  return p_workspace_id;
end;
$$;

CREATE FUNCTION public.refund_affiliate_payout_claim(p_affiliate_id uuid, p_amount bigint) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
BEGIN
  UPDATE public.affiliate_settings
    SET pending_commission_micros = pending_commission_micros + p_amount,
        total_commission_paid_micros = COALESCE(total_commission_paid_micros, 0) - p_amount
  WHERE user_id = p_affiliate_id;
END;
$$;

CREATE FUNCTION public.reserve_workspace_autopilot_publication(p_workspace_id uuid, p_actor_id uuid, p_post_id uuid, p_profile_id text, p_item_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

CREATE FUNCTION public.reserve_workspace_generation(p_workspace_id uuid, p_actor_id uuid, p_id uuid, p_source text, p_hash text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

CREATE FUNCTION public.reserve_workspace_publication(p_workspace_id uuid, p_actor_id uuid, p_post_id uuid, p_profile_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

CREATE FUNCTION public.review_workspace_autopilot_item(p_workspace_id uuid, p_item_id uuid, p_actor_id uuid, p_approve boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

CREATE FUNCTION public.save_workspace_generation_key(p_workspace_id uuid, p_actor_id uuid, p_key text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = p_actor_id and role in ('owner', 'manager') for share;
  if not found then return false; end if;
  update public.workspace_generation_settings set own_api_key_ciphertext = p_key
    where workspace_id = p_workspace_id and (own_key_enabled or p_key is null);
  return found;
end;
$$;

CREATE FUNCTION public.save_workspace_logo(p_workspace_id uuid, p_actor_id uuid, p_logo_url text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform 1 from public.workspace_members membership
    join public.workspaces workspace on workspace.id = membership.workspace_id
    where workspace.id = p_workspace_id and workspace.kind = 'company'
      and membership.user_id = p_actor_id and membership.role in ('owner', 'manager')
    for share of membership;
  if not found then return false; end if;

  insert into public.workspace_brand_settings (workspace_id, logo_url)
  values (p_workspace_id, p_logo_url)
  on conflict (workspace_id) do update set logo_url = excluded.logo_url;
  return true;
end;
$$;

CREATE FUNCTION public.save_workspace_zernio_settings(p_workspace_id uuid, p_actor_id uuid, p_api_key_ciphertext text, p_profile_id text, p_profile_name text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform 1 from public.workspace_members membership
    join public.workspaces workspace on workspace.id = membership.workspace_id
    where workspace.id = p_workspace_id and workspace.kind = 'company'
      and membership.user_id = p_actor_id and membership.role in ('owner', 'manager')
    for share of membership;

  if not found then return false; end if;

  if p_api_key_ciphertext is null then
    delete from public.workspace_zernio_settings where workspace_id = p_workspace_id;
    return true;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('workspace-zernio-profile:' || p_profile_id, 0));
  if exists (
    select 1 from public.user_zernio_settings
    where p_profile_id in (zernio_profile_id, global_zernio_profile_id)
  ) then
    raise unique_violation using message = 'Zernio profile is already assigned';
  end if;

  insert into public.workspace_zernio_settings (workspace_id, api_key_ciphertext, profile_id, profile_name)
  values (p_workspace_id, p_api_key_ciphertext, p_profile_id, p_profile_name)
  on conflict (workspace_id) do update set
    api_key_ciphertext = excluded.api_key_ciphertext,
    profile_id = excluded.profile_id,
    profile_name = excluded.profile_name;
  return true;
end;
$$;

CREATE FUNCTION public.set_simulagol_editorial_mode(p_user uuid, p_mode text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  previous_mode text;
  switched_at timestamptz;
begin
  insert into public.simulagol_editorial_settings (user_id) values (p_user)
    on conflict (user_id) do nothing;
  select mode into previous_mode from public.simulagol_editorial_settings
    where user_id = p_user for update;
  if previous_mode = p_mode then return; end if;
  switched_at := clock_timestamp();
  update public.simulagol_editorial_settings
    set mode = p_mode,
        tracking_since = case when previous_mode = 'off' then switched_at else tracking_since end,
        auto_since = case when p_mode = 'auto' then switched_at end
    where user_id = p_user;
  update public.simulagol_editorial_drafts set allow_auto = false
    where user_id = p_user and state = 'review' and allow_auto;
end;
$$;

CREATE FUNCTION public.set_workspace_post_trashed(target_workspace_id uuid, target_post_id uuid, to_trash boolean) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with changed as (
    update public.workspace_posts
    set trashed_at = case when to_trash then coalesce(trashed_at, statement_timestamp()) else null end
    where workspace_id = target_workspace_id and id = target_post_id
      and to_trash is not null
      and public.workspace_post_role(target_workspace_id) in ('owner', 'manager', 'creator')
    returning id
  )
  select exists (select 1 from changed);
$$;

CREATE FUNCTION public.touch_simulagol_editorial_draft() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

CREATE FUNCTION public.update_billing_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.updated_at = timezone('utc'::text, now());
  return new;
end;
$$;

CREATE FUNCTION public.update_company_workspace_settings(p_workspace_id uuid, p_actor_id uuid, p_name text, p_language text, p_timezone text, p_website_url text, p_company_type text, p_brand_colors text[], p_style_description text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
declare
  v_workspace public.workspaces;
  v_brand public.workspace_brand_settings;
begin
  perform 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = p_actor_id and role in ('owner', 'manager')
    for share;
  if not found then
    raise exception 'Workspace settings not found' using errcode = 'P0002';
  end if;

  if not exists (select 1 from pg_timezone_names where name = p_timezone) then
    raise exception 'Invalid workspace time zone' using errcode = '22023';
  end if;

  update public.workspaces set
    name = btrim(p_name),
    language = p_language,
    timezone = p_timezone,
    updated_at = now()
    where id = p_workspace_id and kind = 'company'
    returning * into v_workspace;
  if not found then
    raise exception 'Workspace settings not found' using errcode = 'P0002';
  end if;

  insert into public.workspace_brand_settings as s
    (workspace_id, website_url, company_type, brand_colors, style_description)
    values (p_workspace_id, p_website_url, p_company_type, p_brand_colors, p_style_description)
    on conflict (workspace_id) do update set
      website_url = excluded.website_url,
      company_type = excluded.company_type,
      brand_colors = excluded.brand_colors,
      style_description = excluded.style_description
    returning s.* into v_brand;

  return jsonb_build_object(
    'name', v_workspace.name,
    'website_url', v_brand.website_url,
    'company_type', v_brand.company_type,
    'language', v_workspace.language,
    'timezone', v_workspace.timezone,
    'brand_colors', v_brand.brand_colors,
    'style_description', v_brand.style_description
  );
end;
$$;

CREATE FUNCTION public.update_landing_page_content_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.updated_at = timezone('utc'::text, now());
  return new;
end;
$$;

CREATE FUNCTION public.update_subscription_plans_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.updated_at = timezone('utc'::text, now());
  return new;
end;
$$;

CREATE FUNCTION public.update_user_credits_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.updated_at = timezone('utc'::text, now());
  return new;
end;
$$;

CREATE FUNCTION public.workspace_carousel_urls_valid(p_urls text[]) RETURNS boolean
    LANGUAGE sql IMMUTABLE STRICT
    SET search_path TO ''
    AS $_$
  select array_ndims(p_urls) = 1
    and array_lower(p_urls, 1) = 1
    and cardinality(p_urls) between 2 and 10
    and (
      select count(distinct url) = cardinality(p_urls)
      from unnest(p_urls) as slide(url)
      where char_length(url) <= 2048 and url ~ '^https://[^[:space:]/?#]+[^[:space:]]*$'
    );
$_$;

CREATE FUNCTION public.workspace_post_role(target_workspace_id uuid) RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select membership.role
  from public.workspace_members membership
  join public.workspaces workspace on workspace.id = membership.workspace_id
  where membership.workspace_id = target_workspace_id
    and membership.user_id = auth.uid()
    and workspace.kind = 'company'
$$;

CREATE TABLE public.affiliate_clicks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    link_id uuid,
    affiliate_user_id uuid,
    code text NOT NULL,
    destination_url text NOT NULL,
    ip_hash text,
    user_agent text,
    referrer text,
    clicked_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE TABLE public.affiliate_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    affiliate_user_id uuid NOT NULL,
    code text NOT NULL,
    destination_url text DEFAULT '/login?tab=signup'::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE TABLE public.affiliate_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    stripe_connect_account_id text,
    stripe_connect_onboarded boolean DEFAULT false NOT NULL,
    total_commission_earned_micros bigint DEFAULT 0 NOT NULL,
    total_commission_paid_micros bigint DEFAULT 0 NOT NULL,
    pending_commission_micros bigint DEFAULT 0 NOT NULL,
    minimum_payout_micros bigint DEFAULT 50000000 NOT NULL,
    auto_payout_enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    commission_share_percent numeric(5,2) DEFAULT 50 NOT NULL,
    CONSTRAINT affiliate_settings_commission_share_percent_check CHECK (((commission_share_percent >= (0)::numeric) AND (commission_share_percent <= (100)::numeric)))
);

CREATE TABLE public.app_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    app_name text DEFAULT ''::text NOT NULL,
    app_tagline text,
    app_description text,
    logo_url text,
    favicon_url text,
    primary_color text DEFAULT '#8b5cf6'::text,
    secondary_color text DEFAULT '#ec4899'::text,
    meta_title text,
    meta_description text,
    og_image_url text,
    terms_url text,
    privacy_url text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    updated_by uuid,
    gtm_enabled boolean DEFAULT false NOT NULL,
    gtm_container_id text,
    success_color text DEFAULT '#10b981'::text,
    error_color text DEFAULT '#ef4444'::text
);

CREATE TABLE public.auto_post_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    track_id uuid NOT NULL,
    user_id uuid NOT NULL,
    post_id uuid,
    status text DEFAULT 'queued'::text NOT NULL,
    scheduled_for timestamp with time zone NOT NULL,
    error_message text,
    approved_at timestamp with time zone,
    rejected_at timestamp with time zone,
    published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT auto_post_items_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'generating'::text, 'awaiting_approval'::text, 'approved'::text, 'publishing'::text, 'published'::text, 'rejected'::text, 'failed'::text])))
);

CREATE TABLE public.auto_post_tracks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    system_prompt text NOT NULL,
    cadence text NOT NULL,
    posting_times jsonb DEFAULT '["12:00"]'::jsonb NOT NULL,
    weekly_day smallint,
    approval_mode text DEFAULT 'manual'::text NOT NULL,
    account_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    generation_params jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    paused_reason text,
    consecutive_failures integer DEFAULT 0 NOT NULL,
    next_slot_at timestamp with time zone,
    last_generated_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    timezone text DEFAULT 'UTC'::text NOT NULL,
    CONSTRAINT auto_post_tracks_approval_mode_check CHECK ((approval_mode = ANY (ARRAY['auto'::text, 'manual'::text]))),
    CONSTRAINT auto_post_tracks_cadence_check CHECK ((cadence = ANY (ARRAY['daily'::text, 'weekly'::text])))
);

CREATE TABLE public.billing_ledger (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    entry_type text NOT NULL,
    amount_micros bigint NOT NULL,
    balance_included_after_micros bigint,
    pending_overage_after_micros bigint,
    usage_event_id uuid,
    stripe_invoice_id text,
    stripe_payment_intent_id text,
    metadata jsonb,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT billing_ledger_entry_type_check CHECK ((entry_type = ANY (ARRAY['included_credit_grant'::text, 'included_credit_usage'::text, 'overage_accrual'::text, 'overage_invoice'::text, 'overage_payment'::text, 'manual_adjustment'::text, 'refund'::text])))
);

CREATE TABLE public.billing_plans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    plan_key text NOT NULL,
    display_name text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    billing_interval text NOT NULL,
    stripe_product_id text,
    stripe_price_id text,
    included_credits_micros bigint DEFAULT 0 NOT NULL,
    base_price_micros bigint DEFAULT 0 NOT NULL,
    overage_enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT billing_plans_billing_interval_check CHECK ((billing_interval = ANY (ARRAY['month'::text, 'year'::text])))
);

CREATE TABLE public.billing_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    setting_key text NOT NULL,
    setting_value jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE TABLE public.brand_reference_photos (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    brand_id uuid NOT NULL,
    user_id uuid NOT NULL,
    photo_url text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE TABLE public.brands (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    company_name text NOT NULL,
    company_type text NOT NULL,
    color_1 text NOT NULL,
    color_2 text NOT NULL,
    color_3 text,
    mood text NOT NULL,
    logo_url text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    color_4 text,
    style_description text,
    workspace_id uuid
);

CREATE TABLE public.credit_transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    type text NOT NULL,
    amount_micros bigint NOT NULL,
    balance_before_micros bigint NOT NULL,
    balance_after_micros bigint NOT NULL,
    usage_event_id uuid,
    stripe_payment_intent_id text,
    stripe_payout_id text,
    description text,
    metadata jsonb,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT credit_transactions_type_check CHECK ((type = ANY (ARRAY['purchase'::text, 'usage'::text, 'refund'::text, 'bonus'::text, 'affiliate_commission'::text])))
);

CREATE TABLE public.cron_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_name text NOT NULL,
    trigger text NOT NULL,
    status text NOT NULL,
    started_at timestamp with time zone NOT NULL,
    finished_at timestamp with time zone NOT NULL,
    duration_ms integer NOT NULL,
    result jsonb,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT cron_runs_status_check CHECK ((status = ANY (ARRAY['ok'::text, 'error'::text, 'skipped'::text]))),
    CONSTRAINT cron_runs_trigger_check CHECK ((trigger = ANY (ARRAY['node-cron'::text, 'http'::text])))
);

CREATE TABLE public.generation_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    status text DEFAULT 'failed'::text NOT NULL,
    error_message text NOT NULL,
    error_type text,
    request_params jsonb,
    created_at timestamp with time zone DEFAULT now(),
    post_id uuid,
    event_kind text,
    outcome text,
    attempt_count integer,
    duration_ms integer,
    metadata jsonb DEFAULT '{}'::jsonb
);

CREATE TABLE public.integration_delivery_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    integration_type text NOT NULL,
    event_name text NOT NULL,
    event_key text,
    status text DEFAULT 'queued'::text NOT NULL,
    reason text,
    user_id uuid,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT integration_delivery_logs_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'sent'::text, 'failed'::text, 'skipped'::text])))
);

CREATE TABLE public.integration_event_deliveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    integration_type text NOT NULL,
    event_type text NOT NULL,
    subject_id uuid NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    delivered_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE TABLE public.integration_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    integration_type text NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    api_key text,
    location_id text,
    custom_field_mappings jsonb DEFAULT '{}'::jsonb NOT NULL,
    last_sync_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    enabled_at timestamp with time zone,
    sync_on_signup boolean DEFAULT false NOT NULL
);

CREATE TABLE public.landing_content (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    hero_headline text DEFAULT 'Create and Post Stunning Social Posts in Seconds'::text NOT NULL,
    hero_subtext text DEFAULT 'Generate brand-consistent social media images and captions with AI. Just type your message, pick a style, and let the AI do the rest.'::text NOT NULL,
    hero_cta_text text DEFAULT 'Start Creating for Free'::text NOT NULL,
    hero_secondary_cta_text text DEFAULT 'See How It Works'::text NOT NULL,
    features_title text DEFAULT 'Everything You Need to Automate Content'::text NOT NULL,
    features_subtitle text DEFAULT 'From brand setup to publish-ready graphics, every feature is designed to save you time and keep your content on-brand.'::text NOT NULL,
    how_it_works_title text DEFAULT 'How It Works'::text NOT NULL,
    how_it_works_subtitle text DEFAULT 'Three simple steps from idea to publish-ready social media content.'::text NOT NULL,
    testimonials_title text DEFAULT 'Loved by Marketers'::text NOT NULL,
    testimonials_subtitle text DEFAULT 'See what our users are saying about their experience.'::text NOT NULL,
    cta_title text DEFAULT 'Ready to Automate Your Content?'::text NOT NULL,
    cta_subtitle text DEFAULT 'Join thousands of marketers who create branded social media content in seconds, not hours.'::text NOT NULL,
    cta_button_text text DEFAULT 'Get Started Free'::text NOT NULL,
    logo_url text,
    icon_url text,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_by uuid,
    hero_image_url text,
    cta_image_url text,
    alt_logo_url text,
    background_variant text DEFAULT 'solid'::text NOT NULL,
    hero_badge_text text DEFAULT 'AI-Powered Social Media Content'::text NOT NULL,
    CONSTRAINT landing_content_background_variant_check CHECK ((background_variant = ANY (ARRAY['solid'::text, 'alternative'::text])))
);

CREATE TABLE public.landing_page_content (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    content_type public.landing_content_type NOT NULL,
    title text NOT NULL,
    description text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    is_visible boolean DEFAULT true NOT NULL,
    icon_name text,
    number_label text,
    name text,
    role text,
    stars integer,
    locale text DEFAULT 'en'::text NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    created_by uuid,
    updated_by uuid
);

CREATE TABLE public.marketing_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_key text,
    event_name text NOT NULL,
    event_source text DEFAULT 'app'::text NOT NULL,
    user_id uuid,
    email text,
    event_payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    ga4_status text DEFAULT 'queued'::text NOT NULL,
    ga4_response jsonb,
    facebook_status text DEFAULT 'queued'::text NOT NULL,
    facebook_response jsonb,
    processed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT marketing_events_facebook_status_check CHECK ((facebook_status = ANY (ARRAY['queued'::text, 'sent'::text, 'failed'::text, 'skipped'::text]))),
    CONSTRAINT marketing_events_ga4_status_check CHECK ((ga4_status = ANY (ARRAY['queued'::text, 'sent'::text, 'failed'::text, 'skipped'::text])))
);

CREATE TABLE public.mcp_authorizations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_id text NOT NULL,
    redirect_uri text NOT NULL,
    resource text NOT NULL,
    state text,
    challenge text NOT NULL,
    scope text NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '00:15:00'::interval) NOT NULL
);

CREATE TABLE public.mcp_clients (
    id text NOT NULL,
    name text NOT NULL,
    redirect_uris text[] NOT NULL,
    auth_method text NOT NULL,
    secret_hash text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT mcp_clients_auth_method_check CHECK ((auth_method = ANY (ARRAY['none'::text, 'client_secret_basic'::text, 'client_secret_post'::text]))),
    CONSTRAINT mcp_clients_check CHECK (((auth_method = 'none'::text) = (secret_hash IS NULL)))
);

CREATE TABLE public.mcp_codes (
    hash text NOT NULL,
    client_id text NOT NULL,
    redirect_uri text NOT NULL,
    resource text NOT NULL,
    challenge text NOT NULL,
    scope text NOT NULL,
    user_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    can_write boolean NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '00:02:00'::interval) NOT NULL
);

CREATE TABLE public.mcp_connections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_id text,
    label text NOT NULL,
    resource text NOT NULL,
    scope text NOT NULL,
    user_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    can_write boolean NOT NULL,
    access_hash text NOT NULL,
    refresh_hash text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    access_expires_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

CREATE TABLE public.mcp_spent_refresh_tokens (
    hash text NOT NULL,
    connection_id uuid NOT NULL
);

CREATE TABLE public.platform_admins (
    user_id uuid NOT NULL,
    role text DEFAULT 'platform_admin'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    CONSTRAINT platform_admins_role_check CHECK ((role = ANY (ARRAY['platform_admin'::text, 'platform_member'::text])))
);

CREATE TABLE public.platform_audit_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    actor_id uuid,
    action text NOT NULL,
    workspace_id uuid,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.platform_secure_settings (
    setting_key text NOT NULL,
    setting_value jsonb,
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.platform_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    setting_key text NOT NULL,
    setting_value jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE TABLE public.post_generation_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    user_id uuid NOT NULL,
    stage text NOT NULL,
    model_name text,
    source_prompt text,
    generated_prompt text,
    request_payload jsonb,
    response_payload jsonb,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE TABLE public.post_publications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    post_id uuid NOT NULL,
    social_account_id uuid,
    platform text NOT NULL,
    mode text DEFAULT 'byok'::text NOT NULL,
    zernio_post_id text,
    status text DEFAULT 'pending'::text NOT NULL,
    platform_post_id text,
    platform_post_url text,
    error_message text,
    scheduled_for timestamp with time zone,
    published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    refresh_attempts integer DEFAULT 0 NOT NULL,
    last_refresh_at timestamp with time zone
);

CREATE TABLE public.post_slide_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_slide_id uuid NOT NULL,
    version_number integer NOT NULL,
    image_url text NOT NULL,
    thumbnail_url text,
    edit_prompt text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    base_image_url text,
    typography_meta jsonb
);

CREATE TABLE public.post_slides (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    slide_number integer NOT NULL,
    image_url text NOT NULL,
    thumbnail_url text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    base_image_url text,
    typography_meta jsonb
);

CREATE TABLE public.post_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    version_number integer NOT NULL,
    image_url text NOT NULL,
    edit_prompt text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    thumbnail_url text,
    base_image_url text,
    typography_meta jsonb,
    idempotency_key text
);

CREATE TABLE public.posts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    image_url text,
    caption text,
    ai_prompt_used text,
    status text DEFAULT 'generated'::text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    root_post_id uuid,
    parent_post_id uuid,
    version_number integer DEFAULT 1 NOT NULL,
    content_type text DEFAULT 'image'::text NOT NULL,
    thumbnail_url text,
    expires_at timestamp with time zone,
    slide_count integer,
    idempotency_key text,
    trashed_at timestamp with time zone,
    base_image_url text,
    typography_meta jsonb,
    generation_params jsonb,
    feedback text,
    CONSTRAINT posts_content_type_check CHECK ((content_type = ANY (ARRAY['image'::text, 'video'::text, 'carousel'::text, 'enhancement'::text]))),
    CONSTRAINT posts_feedback_check CHECK (((feedback IS NULL) OR (feedback = ANY (ARRAY['up'::text, 'down'::text]))))
);

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    api_key text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    is_admin boolean DEFAULT false NOT NULL,
    referred_by_affiliate_id uuid,
    is_affiliate boolean DEFAULT false NOT NULL,
    email text,
    is_business boolean DEFAULT false NOT NULL,
    openai_api_key text,
    image_provider text,
    openrouter_api_key text,
    CONSTRAINT profiles_image_provider_check CHECK (((image_provider IS NULL) OR (image_provider = ANY (ARRAY['gemini'::text, 'openai'::text])))),
    CONSTRAINT role_mutual_exclusion CHECK ((((
CASE
    WHEN is_admin THEN 1
    ELSE 0
END +
CASE
    WHEN is_affiliate THEN 1
    ELSE 0
END) +
CASE
    WHEN is_business THEN 1
    ELSE 0
END) <= 1))
);

CREATE TABLE public.simulagol_editorial_settings (
    user_id uuid NOT NULL,
    mode text DEFAULT 'off'::text NOT NULL,
    tracking_since timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    auto_since timestamp with time zone,
    CONSTRAINT simulagol_editorial_settings_mode_check CHECK ((mode = ANY (ARRAY['off'::text, 'review'::text, 'auto'::text])))
);

CREATE TABLE public.social_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    zernio_account_id text NOT NULL,
    platform text NOT NULL,
    username text,
    display_name text,
    avatar_url text,
    connection_mode text DEFAULT 'byok'::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    connected_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.stripe_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    stripe_event_id text NOT NULL,
    event_type text NOT NULL,
    payload jsonb NOT NULL,
    processed boolean DEFAULT false,
    error_message text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE TABLE public.stripe_webhook_events (
    event_id text NOT NULL,
    event_type text NOT NULL,
    payload jsonb,
    received_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    processed_at timestamp with time zone
);

CREATE TABLE public.studio_calendar_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    entry_date date NOT NULL,
    title text NOT NULL,
    document_id uuid,
    platform text,
    status text DEFAULT 'planned'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT studio_calendar_entries_platform_check CHECK ((platform = ANY (ARRAY['instagram'::text, 'facebook'::text, 'tiktok'::text, 'youtube'::text]))),
    CONSTRAINT studio_calendar_entries_status_check CHECK ((status = ANY (ARRAY['planned'::text, 'done'::text]))),
    CONSTRAINT studio_calendar_entries_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 200)))
);

CREATE TABLE public.studio_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    title text DEFAULT 'Untitled'::text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    slides jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT studio_documents_body_check CHECK ((char_length(body) <= 200000)),
    CONSTRAINT studio_documents_kind_check CHECK ((kind = ANY (ARRAY['note'::text, 'script'::text, 'presentation'::text]))),
    CONSTRAINT studio_documents_title_check CHECK ((char_length(title) <= 200))
);

CREATE TABLE public.style_reference_photos (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    scope text DEFAULT 'style'::text NOT NULL,
    style_id text NOT NULL,
    photo_url text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT style_reference_photos_scope_check CHECK ((scope = ANY (ARRAY['style'::text, 'post_mood'::text])))
);

CREATE TABLE public.translations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    source_text text NOT NULL,
    source_language text DEFAULT 'en'::text NOT NULL,
    target_language text NOT NULL,
    translated_text text NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE TABLE public.usage_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    post_id uuid,
    event_type text NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    text_input_tokens integer,
    text_output_tokens integer,
    image_input_tokens integer,
    image_output_tokens integer,
    cost_usd_micros bigint,
    charged_amount_micros bigint,
    affiliate_commission_micros bigint DEFAULT 0 NOT NULL,
    markup_multiplier numeric(4,2),
    gross_profit_micros bigint,
    platform_net_micros bigint,
    text_model text,
    image_model text,
    metadata jsonb DEFAULT '{}'::jsonb,
    CONSTRAINT usage_events_event_type_check CHECK ((event_type = ANY (ARRAY['generate'::text, 'edit'::text, 'transcribe'::text])))
);

CREATE TABLE public.usage_tracking (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    billing_month date NOT NULL,
    generations_count integer DEFAULT 0 NOT NULL,
    edits_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE TABLE public.user_billing_profiles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    billing_plan_id uuid,
    stripe_customer_id text,
    stripe_subscription_id text,
    subscription_status text,
    current_period_start timestamp with time zone,
    current_period_end timestamp with time zone,
    included_credits_remaining_micros bigint DEFAULT 0 NOT NULL,
    pending_overage_micros bigint DEFAULT 0 NOT NULL,
    overage_last_billed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    usage_alert_micros bigint,
    usage_budget_micros bigint,
    usage_budget_enabled boolean DEFAULT false NOT NULL
);

CREATE TABLE public.user_credits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    balance_micros bigint DEFAULT 0 NOT NULL,
    lifetime_purchased_micros bigint DEFAULT 0 NOT NULL,
    lifetime_used_micros bigint DEFAULT 0 NOT NULL,
    stripe_customer_id text,
    stripe_default_payment_method_id text,
    free_generations_used integer DEFAULT 0 NOT NULL,
    free_generations_limit integer DEFAULT 1 NOT NULL,
    auto_recharge_enabled boolean DEFAULT false NOT NULL,
    auto_recharge_threshold_micros bigint DEFAULT 5000000 NOT NULL,
    auto_recharge_amount_micros bigint DEFAULT 10000000 NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    last_auto_recharge_at timestamp with time zone
);

CREATE TABLE public.user_generation_settings (
    user_id uuid NOT NULL,
    provider text DEFAULT 'default'::text NOT NULL,
    openai_key_ciphertext text NOT NULL,
    CONSTRAINT user_generation_settings_openai_key_ciphertext_check CHECK ((openai_key_ciphertext ~~ 'enc:v1:%'::text)),
    CONSTRAINT user_generation_settings_provider_check CHECK ((provider = ANY (ARRAY['default'::text, 'openai'::text])))
);

CREATE TABLE public.user_zernio_settings (
    user_id uuid NOT NULL,
    api_key text,
    zernio_profile_id text,
    global_zernio_profile_id text,
    webhook_secret text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.version_cleanup_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    version_id uuid NOT NULL,
    image_url text NOT NULL,
    thumbnail_url text,
    cleaned_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE TABLE public.workspace_autopilot_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    track_id uuid NOT NULL,
    revision uuid NOT NULL,
    scheduled_for timestamp with time zone NOT NULL,
    post_id uuid,
    status text DEFAULT 'queued'::text NOT NULL,
    error_message text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT workspace_autopilot_items_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'generating'::text, 'awaiting_approval'::text, 'approved'::text, 'publishing'::text, 'submitted'::text, 'published'::text, 'partial'::text, 'failed'::text, 'unknown'::text, 'rejected'::text])))
);

CREATE TABLE public.workspace_autopilot_tracks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    actor_id uuid,
    revision uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    cadence text NOT NULL,
    timezone text NOT NULL,
    posting_times text[] NOT NULL,
    weekly_day smallint,
    approval_mode text NOT NULL,
    account_ids text[] NOT NULL,
    profile_id text NOT NULL,
    generation jsonb NOT NULL,
    is_active boolean DEFAULT false NOT NULL,
    next_slot_at timestamp with time zone,
    consecutive_failures integer DEFAULT 0 NOT NULL,
    paused_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT workspace_autopilot_tracks_approval_mode_check CHECK ((approval_mode = ANY (ARRAY['manual'::text, 'auto'::text]))),
    CONSTRAINT workspace_autopilot_tracks_cadence_check CHECK ((cadence = ANY (ARRAY['daily'::text, 'weekly'::text]))),
    CONSTRAINT workspace_autopilot_tracks_weekly_day_check CHECK (((weekly_day >= 0) AND (weekly_day <= 6)))
);

CREATE TABLE public.workspace_brand_settings (
    workspace_id uuid NOT NULL,
    website_url text DEFAULT ''::text NOT NULL,
    company_type text DEFAULT ''::text NOT NULL,
    brand_colors text[] DEFAULT '{}'::text[] NOT NULL,
    style_description text DEFAULT ''::text NOT NULL,
    logo_url text,
    CONSTRAINT workspace_brand_settings_brand_colors_check CHECK (((cardinality(brand_colors) <= 4) AND (array_position(brand_colors, NULL::text) IS NULL) AND (array_to_string(brand_colors, ','::text) ~ '^(#[a-fA-F0-9]{6}(,#[a-fA-F0-9]{6})*)?$'::text))),
    CONSTRAINT workspace_brand_settings_company_type_check CHECK ((char_length(company_type) <= 120)),
    CONSTRAINT workspace_brand_settings_logo_url_check CHECK (((char_length(logo_url) <= 2048) AND (logo_url ~~ 'https://%'::text))),
    CONSTRAINT workspace_brand_settings_style_description_check CHECK ((char_length(style_description) <= 1400)),
    CONSTRAINT workspace_brand_settings_website_url_check CHECK (((char_length(website_url) <= 500) AND ((website_url = ''::text) OR (website_url ~ '^https?://'::text))))
);

CREATE TABLE public.workspace_generation_jobs (
    workspace_id uuid NOT NULL,
    id uuid NOT NULL,
    actor_id uuid,
    source text NOT NULL,
    request_hash text NOT NULL,
    status text DEFAULT 'running'::text NOT NULL,
    post_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT workspace_generation_jobs_source_check CHECK ((source = ANY (ARRAY['platform'::text, 'own_key'::text]))),
    CONSTRAINT workspace_generation_jobs_status_check CHECK ((status = ANY (ARRAY['running'::text, 'succeeded'::text, 'failed'::text])))
);

CREATE TABLE public.workspace_generation_settings (
    workspace_id uuid NOT NULL,
    platform_monthly_limit integer DEFAULT 0 NOT NULL,
    own_key_enabled boolean DEFAULT false NOT NULL,
    own_api_key_ciphertext text,
    CONSTRAINT workspace_generation_settings_own_api_key_ciphertext_check CHECK ((own_api_key_ciphertext ~~ 'enc:v1:%'::text)),
    CONSTRAINT workspace_generation_settings_platform_monthly_limit_check CHECK (((platform_monthly_limit >= 0) AND (platform_monthly_limit <= 10000)))
);

CREATE TABLE public.workspace_invites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    email text NOT NULL,
    role text NOT NULL,
    invited_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '30 days'::interval) NOT NULL,
    accepted_at timestamp with time zone,
    CONSTRAINT workspace_invites_email_check CHECK (((email = lower(btrim(email))) AND ((char_length(email) >= 3) AND (char_length(email) <= 254)))),
    CONSTRAINT workspace_invites_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'manager'::text, 'creator'::text, 'viewer'::text])))
);

CREATE TABLE public.workspace_members (
    workspace_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT workspace_members_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'manager'::text, 'creator'::text, 'viewer'::text])))
);

CREATE TABLE public.workspace_post_publications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    profile_id text NOT NULL,
    provider_post_id text,
    status text DEFAULT 'sending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT workspace_post_publications_status_check CHECK ((status = ANY (ARRAY['sending'::text, 'submitted'::text, 'published'::text, 'partial'::text, 'failed'::text, 'unknown'::text])))
);

CREATE TABLE public.workspace_posts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    created_by uuid DEFAULT auth.uid(),
    caption text NOT NULL,
    image_url text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    trashed_at timestamp with time zone,
    image_urls text[],
    CONSTRAINT workspace_posts_caption_check CHECK (((char_length(caption) <= 2200) AND (caption ~ '[^[:space:]]'::text))),
    CONSTRAINT workspace_posts_carousel_media_check CHECK (((image_urls IS NULL) OR ((image_url IS NOT NULL) AND (image_url = image_urls[1]) AND public.workspace_carousel_urls_valid(image_urls)))),
    CONSTRAINT workspace_posts_image_url_check CHECK (((image_url IS NULL) OR ((char_length(image_url) <= 2048) AND (image_url ~~ 'https://%'::text))))
);

CREATE TABLE public.workspace_zernio_settings (
    workspace_id uuid NOT NULL,
    api_key_ciphertext text NOT NULL,
    profile_id text NOT NULL,
    profile_name text NOT NULL,
    CONSTRAINT workspace_zernio_settings_api_key_ciphertext_check CHECK ((api_key_ciphertext ~~ 'enc:v1:%'::text)),
    CONSTRAINT workspace_zernio_settings_profile_id_check CHECK (((char_length(profile_id) >= 1) AND (char_length(profile_id) <= 128))),
    CONSTRAINT workspace_zernio_settings_profile_name_check CHECK (((char_length(profile_name) >= 1) AND (char_length(profile_name) <= 200)))
);

CREATE TABLE public.workspaces (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    kind text DEFAULT 'company'::text NOT NULL,
    language text DEFAULT 'en'::text NOT NULL,
    timezone text DEFAULT 'America/New_York'::text NOT NULL,
    is_skale_club boolean DEFAULT false NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT workspaces_kind_check CHECK ((kind = ANY (ARRAY['personal'::text, 'company'::text]))),
    CONSTRAINT workspaces_language_check CHECK ((language = ANY (ARRAY['en'::text, 'pt'::text, 'es'::text]))),
    CONSTRAINT workspaces_name_check CHECK (((char_length(name) >= 2) AND (char_length(name) <= 120))),
    CONSTRAINT workspaces_slug_check CHECK ((slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'::text))
);

ALTER TABLE ONLY public.affiliate_clicks
    ADD CONSTRAINT affiliate_clicks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.affiliate_links
    ADD CONSTRAINT affiliate_links_code_key UNIQUE (code);

ALTER TABLE ONLY public.affiliate_links
    ADD CONSTRAINT affiliate_links_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.affiliate_settings
    ADD CONSTRAINT affiliate_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.affiliate_settings
    ADD CONSTRAINT affiliate_settings_stripe_connect_account_id_key UNIQUE (stripe_connect_account_id);

ALTER TABLE ONLY public.affiliate_settings
    ADD CONSTRAINT affiliate_settings_user_id_key UNIQUE (user_id);

ALTER TABLE ONLY public.app_settings
    ADD CONSTRAINT app_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.auto_post_items
    ADD CONSTRAINT auto_post_items_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.auto_post_items
    ADD CONSTRAINT auto_post_items_track_id_scheduled_for_key UNIQUE (track_id, scheduled_for);

ALTER TABLE ONLY public.auto_post_tracks
    ADD CONSTRAINT auto_post_tracks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.billing_ledger
    ADD CONSTRAINT billing_ledger_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.billing_plans
    ADD CONSTRAINT billing_plans_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.billing_plans
    ADD CONSTRAINT billing_plans_plan_key_key UNIQUE (plan_key);

ALTER TABLE ONLY public.billing_settings
    ADD CONSTRAINT billing_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.billing_settings
    ADD CONSTRAINT billing_settings_setting_key_key UNIQUE (setting_key);

ALTER TABLE ONLY public.brand_reference_photos
    ADD CONSTRAINT brand_reference_photos_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.brands
    ADD CONSTRAINT brands_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.credit_transactions
    ADD CONSTRAINT credit_transactions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.cron_runs
    ADD CONSTRAINT cron_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.generation_logs
    ADD CONSTRAINT generation_logs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.integration_delivery_logs
    ADD CONSTRAINT integration_delivery_logs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.integration_event_deliveries
    ADD CONSTRAINT integration_event_deliveries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.integration_event_deliveries
    ADD CONSTRAINT integration_event_deliveries_unique_subject_event UNIQUE (integration_type, event_type, subject_id);

ALTER TABLE ONLY public.integration_settings
    ADD CONSTRAINT integration_settings_integration_type_key UNIQUE (integration_type);

ALTER TABLE ONLY public.integration_settings
    ADD CONSTRAINT integration_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.landing_content
    ADD CONSTRAINT landing_content_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.landing_page_content
    ADD CONSTRAINT landing_page_content_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.marketing_events
    ADD CONSTRAINT marketing_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mcp_authorizations
    ADD CONSTRAINT mcp_authorizations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mcp_clients
    ADD CONSTRAINT mcp_clients_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mcp_codes
    ADD CONSTRAINT mcp_codes_pkey PRIMARY KEY (hash);

ALTER TABLE ONLY public.mcp_connections
    ADD CONSTRAINT mcp_connections_access_hash_key UNIQUE (access_hash);

ALTER TABLE ONLY public.mcp_connections
    ADD CONSTRAINT mcp_connections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mcp_connections
    ADD CONSTRAINT mcp_connections_refresh_hash_key UNIQUE (refresh_hash);

ALTER TABLE ONLY public.mcp_spent_refresh_tokens
    ADD CONSTRAINT mcp_spent_refresh_tokens_pkey PRIMARY KEY (hash);

ALTER TABLE ONLY public.platform_admins
    ADD CONSTRAINT platform_admins_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.platform_audit_events
    ADD CONSTRAINT platform_audit_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.platform_secure_settings
    ADD CONSTRAINT platform_secure_settings_pkey PRIMARY KEY (setting_key);

ALTER TABLE ONLY public.platform_settings
    ADD CONSTRAINT platform_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.platform_settings
    ADD CONSTRAINT platform_settings_setting_key_key UNIQUE (setting_key);

ALTER TABLE ONLY public.post_generation_logs
    ADD CONSTRAINT post_generation_logs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.post_publications
    ADD CONSTRAINT post_publications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.post_slide_versions
    ADD CONSTRAINT post_slide_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.post_slides
    ADD CONSTRAINT post_slides_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.post_versions
    ADD CONSTRAINT post_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.simulagol_editorial_drafts
    ADD CONSTRAINT simulagol_editorial_drafts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.simulagol_editorial_drafts
    ADD CONSTRAINT simulagol_editorial_drafts_user_id_source_key_key UNIQUE (user_id, source_key);

ALTER TABLE ONLY public.simulagol_editorial_settings
    ADD CONSTRAINT simulagol_editorial_settings_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.social_accounts
    ADD CONSTRAINT social_accounts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.social_accounts
    ADD CONSTRAINT social_accounts_user_id_zernio_account_id_key UNIQUE (user_id, zernio_account_id);

ALTER TABLE ONLY public.stripe_events
    ADD CONSTRAINT stripe_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stripe_events
    ADD CONSTRAINT stripe_events_stripe_event_id_key UNIQUE (stripe_event_id);

ALTER TABLE ONLY public.stripe_webhook_events
    ADD CONSTRAINT stripe_webhook_events_pkey PRIMARY KEY (event_id);

ALTER TABLE ONLY public.studio_calendar_entries
    ADD CONSTRAINT studio_calendar_entries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.studio_documents
    ADD CONSTRAINT studio_documents_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.style_reference_photos
    ADD CONSTRAINT style_reference_photos_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.translations
    ADD CONSTRAINT translations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.usage_events
    ADD CONSTRAINT usage_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.usage_tracking
    ADD CONSTRAINT usage_tracking_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.usage_tracking
    ADD CONSTRAINT usage_tracking_user_id_billing_month_key UNIQUE (user_id, billing_month);

ALTER TABLE ONLY public.user_billing_profiles
    ADD CONSTRAINT user_billing_profiles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.user_billing_profiles
    ADD CONSTRAINT user_billing_profiles_user_id_key UNIQUE (user_id);

ALTER TABLE ONLY public.user_credits
    ADD CONSTRAINT user_credits_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.user_credits
    ADD CONSTRAINT user_credits_user_id_key UNIQUE (user_id);

ALTER TABLE ONLY public.user_generation_settings
    ADD CONSTRAINT user_generation_settings_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.user_zernio_settings
    ADD CONSTRAINT user_zernio_settings_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.version_cleanup_log
    ADD CONSTRAINT version_cleanup_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workspace_autopilot_items
    ADD CONSTRAINT workspace_autopilot_items_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workspace_autopilot_items
    ADD CONSTRAINT workspace_autopilot_items_track_id_scheduled_for_key UNIQUE (track_id, scheduled_for);

ALTER TABLE ONLY public.workspace_autopilot_tracks
    ADD CONSTRAINT workspace_autopilot_tracks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workspace_autopilot_tracks
    ADD CONSTRAINT workspace_autopilot_tracks_workspace_id_id_key UNIQUE (workspace_id, id);

ALTER TABLE ONLY public.workspace_brand_settings
    ADD CONSTRAINT workspace_brand_settings_pkey PRIMARY KEY (workspace_id);

ALTER TABLE ONLY public.workspace_generation_jobs
    ADD CONSTRAINT workspace_generation_jobs_pkey PRIMARY KEY (workspace_id, id);

ALTER TABLE ONLY public.workspace_generation_settings
    ADD CONSTRAINT workspace_generation_settings_pkey PRIMARY KEY (workspace_id);

ALTER TABLE ONLY public.workspace_invites
    ADD CONSTRAINT workspace_invites_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_pkey PRIMARY KEY (workspace_id, user_id);

ALTER TABLE ONLY public.workspace_post_publications
    ADD CONSTRAINT workspace_post_publications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workspace_post_publications
    ADD CONSTRAINT workspace_post_publications_post_id_key UNIQUE (post_id);

ALTER TABLE ONLY public.workspace_posts
    ADD CONSTRAINT workspace_posts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workspace_zernio_settings
    ADD CONSTRAINT workspace_zernio_settings_pkey PRIMARY KEY (workspace_id);

ALTER TABLE ONLY public.workspace_zernio_settings
    ADD CONSTRAINT workspace_zernio_settings_profile_id_key UNIQUE (profile_id);

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_slug_key UNIQUE (slug);

CREATE UNIQUE INDEX app_settings_singleton_idx ON public.app_settings USING btree ((true));

CREATE INDEX brands_workspace_id_idx ON public.brands USING btree (workspace_id);

CREATE INDEX cron_runs_job_name_started_at_idx ON public.cron_runs USING btree (job_name, started_at DESC);

CREATE INDEX idx_affiliate_clicks_affiliate_user ON public.affiliate_clicks USING btree (affiliate_user_id, clicked_at DESC);

CREATE INDEX idx_affiliate_clicks_code ON public.affiliate_clicks USING btree (code);

CREATE INDEX idx_affiliate_links_code ON public.affiliate_links USING btree (code);

CREATE INDEX idx_affiliate_links_user_id ON public.affiliate_links USING btree (affiliate_user_id);

CREATE INDEX idx_affiliate_settings_user_id ON public.affiliate_settings USING btree (user_id);

CREATE INDEX idx_auto_post_items_status_scheduled_for ON public.auto_post_items USING btree (status, scheduled_for);

CREATE INDEX idx_auto_post_items_user_id_status ON public.auto_post_items USING btree (user_id, status);

CREATE INDEX idx_auto_post_tracks_is_active_next_slot_at ON public.auto_post_tracks USING btree (is_active, next_slot_at);

CREATE INDEX idx_billing_ledger_user_created_at ON public.billing_ledger USING btree (user_id, created_at DESC);

CREATE INDEX idx_billing_plans_active ON public.billing_plans USING btree (active);

CREATE INDEX idx_brand_reference_photos_brand_id ON public.brand_reference_photos USING btree (brand_id);

CREATE INDEX idx_brand_reference_photos_user_id ON public.brand_reference_photos USING btree (user_id);

CREATE INDEX idx_credit_transactions_created_at ON public.credit_transactions USING btree (created_at DESC);

CREATE INDEX idx_credit_transactions_user_id ON public.credit_transactions USING btree (user_id);

CREATE INDEX idx_generation_logs_created_at ON public.generation_logs USING btree (created_at DESC);

CREATE INDEX idx_generation_logs_created_event ON public.generation_logs USING btree (created_at DESC, event_kind) WHERE (event_kind IS NOT NULL);

CREATE INDEX idx_generation_logs_error_type ON public.generation_logs USING btree (error_type);

CREATE INDEX idx_generation_logs_event_kind_outcome ON public.generation_logs USING btree (event_kind, outcome) WHERE (event_kind IS NOT NULL);

CREATE INDEX idx_generation_logs_post_id ON public.generation_logs USING btree (post_id) WHERE (post_id IS NOT NULL);

CREATE INDEX idx_generation_logs_status ON public.generation_logs USING btree (status);

CREATE INDEX idx_generation_logs_user_id ON public.generation_logs USING btree (user_id);

CREATE INDEX idx_integration_delivery_logs_created_at ON public.integration_delivery_logs USING btree (created_at DESC);

CREATE INDEX idx_integration_delivery_logs_integration_event ON public.integration_delivery_logs USING btree (integration_type, event_name, created_at DESC);

CREATE INDEX idx_integration_delivery_logs_status ON public.integration_delivery_logs USING btree (status);

CREATE INDEX idx_landing_page_content_locale ON public.landing_page_content USING btree (locale);

CREATE INDEX idx_landing_page_content_type_position ON public.landing_page_content USING btree (content_type, "position");

CREATE INDEX idx_landing_page_content_visible ON public.landing_page_content USING btree (is_visible);

CREATE INDEX idx_marketing_events_created_at ON public.marketing_events USING btree (created_at DESC);

CREATE UNIQUE INDEX idx_marketing_events_event_key_unique ON public.marketing_events USING btree (event_key) WHERE (event_key IS NOT NULL);

CREATE INDEX idx_marketing_events_facebook_status ON public.marketing_events USING btree (facebook_status);

CREATE INDEX idx_marketing_events_ga4_status ON public.marketing_events USING btree (ga4_status);

CREATE INDEX idx_marketing_events_user_id ON public.marketing_events USING btree (user_id) WHERE (user_id IS NOT NULL);

CREATE INDEX idx_post_generation_logs_post_id ON public.post_generation_logs USING btree (post_id);

CREATE INDEX idx_post_generation_logs_user_id ON public.post_generation_logs USING btree (user_id);

CREATE INDEX idx_post_publications_post_id ON public.post_publications USING btree (post_id);

CREATE INDEX idx_post_publications_sweep_pending_scheduled ON public.post_publications USING btree (status, updated_at, scheduled_for, refresh_attempts) WHERE (status = ANY (ARRAY['pending'::text, 'scheduled'::text]));

CREATE INDEX idx_post_publications_user_id_status ON public.post_publications USING btree (user_id, status);

CREATE INDEX idx_post_slides_post_id ON public.post_slides USING btree (post_id);

CREATE INDEX idx_post_versions_post_id_version ON public.post_versions USING btree (post_id, version_number DESC);

CREATE INDEX idx_posts_expires_at ON public.posts USING btree (expires_at) WHERE (expires_at IS NOT NULL);

CREATE INDEX idx_posts_trashed_at ON public.posts USING btree (trashed_at) WHERE (trashed_at IS NOT NULL);

CREATE INDEX idx_profiles_email_lower ON public.profiles USING btree (lower(email));

CREATE INDEX idx_social_accounts_user_id ON public.social_accounts USING btree (user_id);

CREATE INDEX idx_stripe_events_processed ON public.stripe_events USING btree (processed);

CREATE INDEX idx_stripe_events_type ON public.stripe_events USING btree (event_type);

CREATE INDEX idx_stripe_webhook_events_processed_at ON public.stripe_webhook_events USING btree (processed_at);

CREATE INDEX idx_style_reference_photos_lookup ON public.style_reference_photos USING btree (scope, style_id, "position");

CREATE INDEX idx_usage_events_image_model ON public.usage_events USING btree (image_model);

CREATE INDEX idx_usage_events_text_model ON public.usage_events USING btree (text_model);

CREATE INDEX idx_usage_tracking_user_month ON public.usage_tracking USING btree (user_id, billing_month);

CREATE INDEX idx_user_billing_profiles_subscription_id ON public.user_billing_profiles USING btree (stripe_subscription_id);

CREATE INDEX idx_user_billing_profiles_user_id ON public.user_billing_profiles USING btree (user_id);

CREATE INDEX idx_user_credits_user_id ON public.user_credits USING btree (user_id);

CREATE INDEX idx_version_cleanup_log_cleaned ON public.version_cleanup_log USING btree (cleaned_at) WHERE (cleaned_at IS NULL);

CREATE INDEX mcp_authorizations_expiry_idx ON public.mcp_authorizations USING btree (expires_at);

CREATE INDEX mcp_codes_expiry_idx ON public.mcp_codes USING btree (expires_at);

CREATE INDEX mcp_codes_member_idx ON public.mcp_codes USING btree (workspace_id, user_id);

CREATE INDEX mcp_connections_expiry_idx ON public.mcp_connections USING btree (expires_at);

CREATE INDEX mcp_connections_member_idx ON public.mcp_connections USING btree (workspace_id, user_id);

CREATE INDEX mcp_spent_refresh_tokens_connection_idx ON public.mcp_spent_refresh_tokens USING btree (connection_id);

CREATE INDEX platform_audit_events_created_at_idx ON public.platform_audit_events USING btree (created_at DESC);

CREATE UNIQUE INDEX post_slide_versions_slide_version_unique ON public.post_slide_versions USING btree (post_slide_id, version_number);

CREATE UNIQUE INDEX post_slides_post_id_slide_number_key ON public.post_slides USING btree (post_id, slide_number);

CREATE UNIQUE INDEX post_versions_idempotency_key_unique ON public.post_versions USING btree (idempotency_key) WHERE (idempotency_key IS NOT NULL);

CREATE UNIQUE INDEX post_versions_post_id_version_number_key ON public.post_versions USING btree (post_id, version_number);

CREATE UNIQUE INDEX posts_idempotency_key_unique ON public.posts USING btree (idempotency_key) WHERE (idempotency_key IS NOT NULL);

CREATE INDEX simulagol_editorial_queue ON public.simulagol_editorial_drafts USING btree (user_id, created_at DESC);

CREATE INDEX studio_calendar_user_date_idx ON public.studio_calendar_entries USING btree (user_id, entry_date);

CREATE INDEX studio_documents_user_kind_idx ON public.studio_documents USING btree (user_id, kind, updated_at DESC);

CREATE UNIQUE INDEX translations_source_text_target_language_key ON public.translations USING btree (source_text, target_language);

CREATE UNIQUE INDEX unique_stripe_payment_intent ON public.credit_transactions USING btree (stripe_payment_intent_id) WHERE ((stripe_payment_intent_id IS NOT NULL) AND (type = 'purchase'::text));

CREATE UNIQUE INDEX uq_billing_ledger_invoice_id ON public.billing_ledger USING btree (stripe_invoice_id) WHERE (stripe_invoice_id IS NOT NULL);

CREATE UNIQUE INDEX uq_billing_ledger_payment_intent_id ON public.billing_ledger USING btree (stripe_payment_intent_id) WHERE (stripe_payment_intent_id IS NOT NULL);

CREATE INDEX workspace_autopilot_approved_post ON public.workspace_autopilot_items USING btree (workspace_id, post_id) WHERE (status = ANY (ARRAY['approved'::text, 'publishing'::text]));

CREATE INDEX workspace_autopilot_company_items ON public.workspace_autopilot_items USING btree (workspace_id, scheduled_for DESC);

CREATE INDEX workspace_autopilot_due_items ON public.workspace_autopilot_items USING btree (status, scheduled_for);

CREATE INDEX workspace_autopilot_due_tracks ON public.workspace_autopilot_tracks USING btree (next_slot_at) WHERE is_active;

CREATE INDEX workspace_generation_jobs_quota_idx ON public.workspace_generation_jobs USING btree (workspace_id, source, created_at DESC);

CREATE INDEX workspace_invites_email_idx ON public.workspace_invites USING btree (email) WHERE (accepted_at IS NULL);

CREATE UNIQUE INDEX workspace_invites_one_open_invite ON public.workspace_invites USING btree (workspace_id, email) WHERE (accepted_at IS NULL);

CREATE INDEX workspace_members_user_id_idx ON public.workspace_members USING btree (user_id);

CREATE INDEX workspace_post_publications_scope ON public.workspace_post_publications USING btree (workspace_id, post_id);

CREATE INDEX workspace_posts_gallery_idx ON public.workspace_posts USING btree (workspace_id, created_at DESC, id DESC);

CREATE INDEX workspace_posts_trash_idx ON public.workspace_posts USING btree (workspace_id, trashed_at DESC, id DESC) WHERE (trashed_at IS NOT NULL);

CREATE UNIQUE INDEX workspaces_one_personal_workspace_per_creator ON public.workspaces USING btree (created_by) WHERE (kind = 'personal'::text);

CREATE UNIQUE INDEX workspaces_single_skale_club ON public.workspaces USING btree (is_skale_club) WHERE is_skale_club;

CREATE TRIGGER add_workspace_creator_as_owner_trigger AFTER INSERT ON public.workspaces FOR EACH ROW EXECUTE FUNCTION public.add_workspace_creator_as_owner();

CREATE TRIGGER billing_plans_updated_at BEFORE UPDATE ON public.billing_plans FOR EACH ROW EXECUTE FUNCTION public.update_billing_updated_at();

CREATE TRIGGER enforce_profile_privileged_columns_lock_trigger BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_privileged_columns_lock();

CREATE TRIGGER enforce_role_mutual_exclusion_trigger BEFORE INSERT OR UPDATE OF is_admin, is_affiliate, is_business ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.enforce_role_mutual_exclusion();

CREATE TRIGGER keep_workspace_owner_trigger AFTER DELETE OR UPDATE OF role, workspace_id ON public.workspace_members FOR EACH ROW EXECUTE FUNCTION public.keep_workspace_owner();

CREATE TRIGGER limit_post_versions_trigger AFTER INSERT ON public.post_versions FOR EACH ROW EXECUTE FUNCTION public.limit_post_versions();

CREATE TRIGGER log_enhancement_source_cleanup_trigger BEFORE DELETE ON public.posts FOR EACH ROW EXECUTE FUNCTION public.log_enhancement_source_cleanup();

CREATE TRIGGER log_post_slide_cleanup_trigger BEFORE DELETE ON public.post_slides FOR EACH ROW EXECUTE FUNCTION public.log_post_slide_cleanup();

CREATE TRIGGER prevent_personal_zernio_company_binding BEFORE INSERT OR UPDATE OF zernio_profile_id, global_zernio_profile_id ON public.user_zernio_settings FOR EACH ROW EXECUTE FUNCTION public.prevent_personal_zernio_company_binding();

CREATE TRIGGER simulagol_editorial_draft_updated BEFORE UPDATE ON public.simulagol_editorial_drafts FOR EACH ROW EXECUTE FUNCTION public.touch_simulagol_editorial_draft();

CREATE TRIGGER trigger_landing_page_content_updated_at BEFORE UPDATE ON public.landing_page_content FOR EACH ROW EXECUTE FUNCTION public.update_landing_page_content_updated_at();

CREATE TRIGGER user_billing_profiles_updated_at BEFORE UPDATE ON public.user_billing_profiles FOR EACH ROW EXECUTE FUNCTION public.update_billing_updated_at();

CREATE TRIGGER user_credits_updated_at BEFORE UPDATE ON public.user_credits FOR EACH ROW EXECUTE FUNCTION public.update_user_credits_updated_at();

CREATE TRIGGER workspace_approved_post_immutable BEFORE UPDATE OF caption, image_url, image_urls ON public.workspace_posts FOR EACH ROW EXECUTE FUNCTION public.guard_workspace_approved_post();

CREATE TRIGGER workspace_published_draft_immutable BEFORE UPDATE OF caption, image_url, image_urls ON public.workspace_posts FOR EACH ROW EXECUTE FUNCTION public.guard_workspace_published_draft();

ALTER TABLE ONLY public.affiliate_clicks
    ADD CONSTRAINT affiliate_clicks_affiliate_user_id_fkey FOREIGN KEY (affiliate_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.affiliate_clicks
    ADD CONSTRAINT affiliate_clicks_link_id_fkey FOREIGN KEY (link_id) REFERENCES public.affiliate_links(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.affiliate_links
    ADD CONSTRAINT affiliate_links_affiliate_user_id_fkey FOREIGN KEY (affiliate_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.affiliate_settings
    ADD CONSTRAINT affiliate_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.app_settings
    ADD CONSTRAINT app_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.auto_post_items
    ADD CONSTRAINT auto_post_items_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.auto_post_items
    ADD CONSTRAINT auto_post_items_track_id_fkey FOREIGN KEY (track_id) REFERENCES public.auto_post_tracks(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.auto_post_items
    ADD CONSTRAINT auto_post_items_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.auto_post_tracks
    ADD CONSTRAINT auto_post_tracks_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.billing_ledger
    ADD CONSTRAINT billing_ledger_usage_event_id_fkey FOREIGN KEY (usage_event_id) REFERENCES public.usage_events(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.billing_ledger
    ADD CONSTRAINT billing_ledger_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.billing_settings
    ADD CONSTRAINT billing_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.brand_reference_photos
    ADD CONSTRAINT brand_reference_photos_brand_id_fkey FOREIGN KEY (brand_id) REFERENCES public.brands(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.brand_reference_photos
    ADD CONSTRAINT brand_reference_photos_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.brands
    ADD CONSTRAINT brands_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.brands
    ADD CONSTRAINT brands_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.credit_transactions
    ADD CONSTRAINT credit_transactions_usage_event_id_fkey FOREIGN KEY (usage_event_id) REFERENCES public.usage_events(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.credit_transactions
    ADD CONSTRAINT credit_transactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.generation_logs
    ADD CONSTRAINT generation_logs_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.generation_logs
    ADD CONSTRAINT generation_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.integration_delivery_logs
    ADD CONSTRAINT integration_delivery_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.integration_event_deliveries
    ADD CONSTRAINT integration_event_deliveries_subject_id_fkey FOREIGN KEY (subject_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.landing_content
    ADD CONSTRAINT landing_content_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.landing_page_content
    ADD CONSTRAINT landing_page_content_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.landing_page_content
    ADD CONSTRAINT landing_page_content_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.marketing_events
    ADD CONSTRAINT marketing_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.mcp_authorizations
    ADD CONSTRAINT mcp_authorizations_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.mcp_clients(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.mcp_codes
    ADD CONSTRAINT mcp_codes_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.mcp_clients(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.mcp_codes
    ADD CONSTRAINT mcp_codes_workspace_id_user_id_fkey FOREIGN KEY (workspace_id, user_id) REFERENCES public.workspace_members(workspace_id, user_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.mcp_connections
    ADD CONSTRAINT mcp_connections_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.mcp_clients(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.mcp_connections
    ADD CONSTRAINT mcp_connections_workspace_id_user_id_fkey FOREIGN KEY (workspace_id, user_id) REFERENCES public.workspace_members(workspace_id, user_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.mcp_spent_refresh_tokens
    ADD CONSTRAINT mcp_spent_refresh_tokens_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES public.mcp_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.platform_admins
    ADD CONSTRAINT platform_admins_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.platform_admins
    ADD CONSTRAINT platform_admins_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.platform_audit_events
    ADD CONSTRAINT platform_audit_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.platform_audit_events
    ADD CONSTRAINT platform_audit_events_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.platform_settings
    ADD CONSTRAINT platform_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id);

ALTER TABLE ONLY public.post_generation_logs
    ADD CONSTRAINT post_generation_logs_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.post_generation_logs
    ADD CONSTRAINT post_generation_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.post_publications
    ADD CONSTRAINT post_publications_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.post_publications
    ADD CONSTRAINT post_publications_social_account_id_fkey FOREIGN KEY (social_account_id) REFERENCES public.social_accounts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.post_publications
    ADD CONSTRAINT post_publications_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.post_slide_versions
    ADD CONSTRAINT post_slide_versions_post_slide_id_fkey FOREIGN KEY (post_slide_id) REFERENCES public.post_slides(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.post_slides
    ADD CONSTRAINT post_slides_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.post_versions
    ADD CONSTRAINT post_versions_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_parent_post_id_fkey FOREIGN KEY (parent_post_id) REFERENCES public.posts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_root_post_id_fkey FOREIGN KEY (root_post_id) REFERENCES public.posts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_referred_by_affiliate_id_fkey FOREIGN KEY (referred_by_affiliate_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.simulagol_editorial_drafts
    ADD CONSTRAINT simulagol_editorial_drafts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.simulagol_editorial_settings
    ADD CONSTRAINT simulagol_editorial_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.social_accounts
    ADD CONSTRAINT social_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.studio_calendar_entries
    ADD CONSTRAINT studio_calendar_entries_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.studio_documents(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.studio_calendar_entries
    ADD CONSTRAINT studio_calendar_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.studio_documents
    ADD CONSTRAINT studio_documents_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.style_reference_photos
    ADD CONSTRAINT style_reference_photos_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.usage_events
    ADD CONSTRAINT usage_events_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.usage_events
    ADD CONSTRAINT usage_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.usage_tracking
    ADD CONSTRAINT usage_tracking_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_billing_profiles
    ADD CONSTRAINT user_billing_profiles_billing_plan_id_fkey FOREIGN KEY (billing_plan_id) REFERENCES public.billing_plans(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.user_billing_profiles
    ADD CONSTRAINT user_billing_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_credits
    ADD CONSTRAINT user_credits_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_generation_settings
    ADD CONSTRAINT user_generation_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_zernio_settings
    ADD CONSTRAINT user_zernio_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.workspace_autopilot_items
    ADD CONSTRAINT workspace_autopilot_items_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.workspace_posts(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.workspace_autopilot_items
    ADD CONSTRAINT workspace_autopilot_items_workspace_id_track_id_fkey FOREIGN KEY (workspace_id, track_id) REFERENCES public.workspace_autopilot_tracks(workspace_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.workspace_autopilot_tracks
    ADD CONSTRAINT workspace_autopilot_tracks_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.workspace_autopilot_tracks
    ADD CONSTRAINT workspace_autopilot_tracks_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.workspace_brand_settings
    ADD CONSTRAINT workspace_brand_settings_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.workspace_generation_jobs
    ADD CONSTRAINT workspace_generation_jobs_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.workspace_generation_jobs
    ADD CONSTRAINT workspace_generation_jobs_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.workspace_posts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.workspace_generation_jobs
    ADD CONSTRAINT workspace_generation_jobs_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.workspace_generation_settings
    ADD CONSTRAINT workspace_generation_settings_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.workspace_invites
    ADD CONSTRAINT workspace_invites_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.workspace_invites
    ADD CONSTRAINT workspace_invites_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.workspace_post_publications
    ADD CONSTRAINT workspace_post_publications_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.workspace_posts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.workspace_post_publications
    ADD CONSTRAINT workspace_post_publications_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.workspace_posts
    ADD CONSTRAINT workspace_posts_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.workspace_posts
    ADD CONSTRAINT workspace_posts_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.workspace_zernio_settings
    ADD CONSTRAINT workspace_zernio_settings_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE POLICY "Admins can delete landing content" ON public.landing_page_content FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY "Admins can insert integration delivery logs" ON public.integration_delivery_logs FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY "Admins can insert integration settings" ON public.integration_settings FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY "Admins can insert landing content" ON public.landing_content FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY "Admins can insert landing content" ON public.landing_page_content FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY "Admins can insert marketing events" ON public.marketing_events FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY "Admins can update integration settings" ON public.integration_settings FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY "Admins can update landing content" ON public.landing_content FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY "Admins can update landing content" ON public.landing_page_content FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY "Admins can update marketing events" ON public.marketing_events FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY "Admins can view all generation logs" ON public.generation_logs FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY "Admins can view all landing content" ON public.landing_page_content FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY "Admins can view integration delivery logs" ON public.integration_delivery_logs FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY "Admins can view integration settings" ON public.integration_settings FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY "Admins can view marketing events" ON public.marketing_events FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY "Admins can view stripe webhook events" ON public.stripe_webhook_events FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY "Anyone can view landing content" ON public.landing_content FOR SELECT USING (true);

CREATE POLICY "Anyone can view visible landing content" ON public.landing_page_content FOR SELECT USING ((is_visible = true));

CREATE POLICY "Billing plans are public read" ON public.billing_plans FOR SELECT USING (true);

CREATE POLICY "Members can read the company brand" ON public.workspace_brand_settings FOR SELECT TO authenticated USING (public.is_workspace_member(workspace_id));

CREATE POLICY "Only admins can update billing plans" ON public.billing_plans USING ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY "Only admins can update billing settings" ON public.billing_settings USING ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY "Only admins can update platform settings" ON public.platform_settings FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY "Owners manage their calendar entries" ON public.studio_calendar_entries USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));

CREATE POLICY "Owners manage their studio documents" ON public.studio_documents USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));

CREATE POLICY "Platform staff can view the platform roster" ON public.platform_admins FOR SELECT USING (public.is_platform_admin());

CREATE POLICY "Service role only" ON public.version_cleanup_log USING ((auth.role() = 'service_role'::text));

CREATE POLICY "Users can delete own brands" ON public.brands FOR DELETE USING ((auth.uid() = user_id));

CREATE POLICY "Users can delete own post generation logs" ON public.post_generation_logs FOR DELETE USING ((auth.uid() = user_id));

CREATE POLICY "Users can delete own posts" ON public.posts FOR DELETE USING ((auth.uid() = user_id));

CREATE POLICY "Users can delete own reference photos" ON public.brand_reference_photos FOR DELETE USING ((user_id = auth.uid()));

CREATE POLICY "Users can delete slides of own posts" ON public.post_slides FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.posts
  WHERE ((posts.id = post_slides.post_id) AND (posts.user_id = auth.uid())))));

CREATE POLICY "Users can delete versions of own posts" ON public.post_versions FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.posts
  WHERE ((posts.id = post_versions.post_id) AND (posts.user_id = auth.uid())))));

CREATE POLICY "Users can insert own affiliate links" ON public.affiliate_links FOR INSERT WITH CHECK ((auth.uid() = affiliate_user_id));

CREATE POLICY "Users can insert own brands" ON public.brands FOR INSERT WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users can insert own post generation logs" ON public.post_generation_logs FOR INSERT WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users can insert own posts" ON public.posts FOR INSERT WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users can insert own profile" ON public.profiles FOR INSERT WITH CHECK ((auth.uid() = id));

CREATE POLICY "Users can insert own reference photos" ON public.brand_reference_photos FOR INSERT WITH CHECK ((user_id = auth.uid()));

CREATE POLICY "Users can insert slides of own posts" ON public.post_slides FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.posts
  WHERE ((posts.id = post_slides.post_id) AND (posts.user_id = auth.uid())))));

CREATE POLICY "Users can insert versions of own posts" ON public.post_versions FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.posts
  WHERE ((posts.id = post_versions.post_id) AND (posts.user_id = auth.uid())))));

CREATE POLICY "Users can update own affiliate links" ON public.affiliate_links FOR UPDATE USING ((auth.uid() = affiliate_user_id));

CREATE POLICY "Users can update own affiliate settings" ON public.affiliate_settings FOR UPDATE USING ((auth.uid() = user_id));

CREATE POLICY "Users can update own brands" ON public.brands FOR UPDATE USING ((auth.uid() = user_id));

CREATE POLICY "Users can update own profile" ON public.profiles FOR UPDATE USING ((auth.uid() = id)) WITH CHECK ((auth.uid() = id));

CREATE POLICY "Users can update own reference photos" ON public.brand_reference_photos FOR UPDATE USING ((user_id = auth.uid()));

CREATE POLICY "Users can view own affiliate clicks" ON public.affiliate_clicks FOR SELECT USING ((auth.uid() = affiliate_user_id));

CREATE POLICY "Users can view own affiliate links" ON public.affiliate_links FOR SELECT USING ((auth.uid() = affiliate_user_id));

CREATE POLICY "Users can view own affiliate settings" ON public.affiliate_settings FOR SELECT USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own auto post items" ON public.auto_post_items FOR SELECT USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own auto post tracks" ON public.auto_post_tracks FOR SELECT USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own billing ledger" ON public.billing_ledger FOR SELECT USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own billing profile" ON public.user_billing_profiles FOR SELECT USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own brands" ON public.brands FOR SELECT USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own credit transactions" ON public.credit_transactions FOR SELECT USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own credits" ON public.user_credits FOR SELECT USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own post generation logs" ON public.post_generation_logs FOR SELECT USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own post publications" ON public.post_publications FOR SELECT USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own posts" ON public.posts FOR SELECT USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own profile" ON public.profiles FOR SELECT USING ((auth.uid() = id));

CREATE POLICY "Users can view own reference photos" ON public.brand_reference_photos FOR SELECT USING ((user_id = auth.uid()));

CREATE POLICY "Users can view own social accounts" ON public.social_accounts FOR SELECT USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own usage" ON public.usage_events FOR SELECT USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own usage" ON public.usage_tracking FOR SELECT USING ((auth.uid() = user_id));

CREATE POLICY "Users can view slides of own posts" ON public.post_slides FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.posts
  WHERE ((posts.id = post_slides.post_id) AND (posts.user_id = auth.uid())))));

CREATE POLICY "Users can view versions of own posts" ON public.post_versions FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.posts
  WHERE ((posts.id = post_versions.post_id) AND (posts.user_id = auth.uid())))));

CREATE POLICY "Workspace members can view their own memberships" ON public.workspace_members FOR SELECT USING ((user_id = auth.uid()));

CREATE POLICY "Workspace members can view their workspaces" ON public.workspaces FOR SELECT USING (public.is_workspace_member(id));

CREATE POLICY "Workspace owners can view invites" ON public.workspace_invites FOR SELECT USING (public.is_workspace_owner(workspace_id));

CREATE POLICY "Workspace owners can view workspace members" ON public.workspace_members FOR SELECT USING (public.is_workspace_owner(workspace_id));

ALTER TABLE public.affiliate_clicks ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.affiliate_links ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.affiliate_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY app_settings_select ON public.app_settings FOR SELECT USING (true);

CREATE POLICY app_settings_update ON public.app_settings FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

ALTER TABLE public.auto_post_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.auto_post_tracks ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.billing_ledger ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.billing_plans ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.billing_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.brand_reference_photos ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.brands ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.credit_transactions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.cron_runs ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.generation_logs ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.integration_delivery_logs ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.integration_event_deliveries ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.integration_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.landing_content ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.landing_page_content ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.marketing_events ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.mcp_authorizations ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.mcp_clients ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.mcp_codes ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.mcp_connections ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.mcp_spent_refresh_tokens ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.platform_audit_events ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.platform_secure_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.post_generation_logs ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.post_publications ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.post_slide_versions ENABLE ROW LEVEL SECURITY;

CREATE POLICY post_slide_versions_delete_own ON public.post_slide_versions FOR DELETE USING ((EXISTS ( SELECT 1
   FROM (public.post_slides ps
     JOIN public.posts p ON ((p.id = ps.post_id)))
  WHERE ((ps.id = post_slide_versions.post_slide_id) AND (p.user_id = auth.uid())))));

CREATE POLICY post_slide_versions_insert_own ON public.post_slide_versions FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.post_slides ps
     JOIN public.posts p ON ((p.id = ps.post_id)))
  WHERE ((ps.id = post_slide_versions.post_slide_id) AND (p.user_id = auth.uid())))));

CREATE POLICY post_slide_versions_select_own ON public.post_slide_versions FOR SELECT USING ((EXISTS ( SELECT 1
   FROM (public.post_slides ps
     JOIN public.posts p ON ((p.id = ps.post_id)))
  WHERE ((ps.id = post_slide_versions.post_slide_id) AND (p.user_id = auth.uid())))));

ALTER TABLE public.post_slides ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.post_versions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.simulagol_editorial_drafts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.simulagol_editorial_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.social_accounts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.stripe_events ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.stripe_webhook_events ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.studio_calendar_entries ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.studio_documents ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.style_reference_photos ENABLE ROW LEVEL SECURITY;

CREATE POLICY style_reference_photos_delete ON public.style_reference_photos FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY style_reference_photos_insert ON public.style_reference_photos FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

CREATE POLICY style_reference_photos_select ON public.style_reference_photos FOR SELECT USING (true);

CREATE POLICY style_reference_photos_update ON public.style_reference_photos FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.is_admin = true)))));

ALTER TABLE public.translations ENABLE ROW LEVEL SECURITY;

CREATE POLICY translations_no_client_access ON public.translations TO authenticated, anon USING (false) WITH CHECK (false);

ALTER TABLE public.usage_events ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.usage_tracking ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.user_billing_profiles ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.user_credits ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.user_generation_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.user_zernio_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.version_cleanup_log ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.workspace_autopilot_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.workspace_autopilot_tracks ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.workspace_brand_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.workspace_generation_jobs ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.workspace_generation_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.workspace_invites ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.workspace_post_publications ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.workspace_posts ENABLE ROW LEVEL SECURITY;

CREATE POLICY workspace_posts_create ON public.workspace_posts FOR INSERT TO authenticated WITH CHECK (((created_by = auth.uid()) AND (public.workspace_post_role(workspace_id) = ANY (ARRAY['owner'::text, 'manager'::text, 'creator'::text]))));

CREATE POLICY workspace_posts_edit ON public.workspace_posts FOR UPDATE TO authenticated USING (((trashed_at IS NULL) AND (public.workspace_post_role(workspace_id) = ANY (ARRAY['owner'::text, 'manager'::text, 'creator'::text])))) WITH CHECK (((trashed_at IS NULL) AND (public.workspace_post_role(workspace_id) = ANY (ARRAY['owner'::text, 'manager'::text, 'creator'::text]))));

CREATE POLICY workspace_posts_read ON public.workspace_posts FOR SELECT TO authenticated USING ((public.workspace_post_role(workspace_id) IS NOT NULL));

CREATE POLICY workspace_publications_read ON public.workspace_post_publications FOR SELECT TO authenticated USING ((public.workspace_post_role(workspace_id) IS NOT NULL));

ALTER TABLE public.workspace_zernio_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;

REVOKE ALL ON FUNCTION public.accept_workspace_invites(p_user_id uuid, p_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.accept_workspace_invites(p_user_id uuid, p_email text) TO service_role;

GRANT ALL ON FUNCTION public.add_workspace_creator_as_owner() TO anon;
GRANT ALL ON FUNCTION public.add_workspace_creator_as_owner() TO authenticated;
GRANT ALL ON FUNCTION public.add_workspace_creator_as_owner() TO service_role;

REVOKE ALL ON FUNCTION public.apply_credit_purchase_tx(p_user_id uuid, p_credits_micros bigint, p_payment_intent_id text, p_description text, p_metadata jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.apply_credit_purchase_tx(p_user_id uuid, p_credits_micros bigint, p_payment_intent_id text, p_description text, p_metadata jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.claim_affiliate_payout(p_affiliate_id uuid, p_amount bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_affiliate_payout(p_affiliate_id uuid, p_amount bigint) TO service_role;

REVOKE ALL ON FUNCTION public.claim_auto_recharge(p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_auto_recharge(p_user_id uuid) TO service_role;

GRANT ALL ON TABLE public.simulagol_editorial_drafts TO service_role;

REVOKE ALL ON FUNCTION public.claim_simulagol_editorial(p_user uuid, p_id uuid, p_updated timestamp with time zone, p_auto boolean, p_published timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_simulagol_editorial(p_user uuid, p_id uuid, p_updated timestamp with time zone, p_auto boolean, p_published timestamp with time zone) TO service_role;

REVOKE ALL ON FUNCTION public.claim_workspace_autopilot_item(p_item_id uuid, p_phase text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_workspace_autopilot_item(p_item_id uuid, p_phase text) TO service_role;

REVOKE ALL ON FUNCTION public.delete_expired_posts() FROM PUBLIC;
GRANT ALL ON FUNCTION public.delete_expired_posts() TO service_role;

GRANT ALL ON FUNCTION public.enforce_admin_affiliate_exclusion() TO anon;
GRANT ALL ON FUNCTION public.enforce_admin_affiliate_exclusion() TO authenticated;
GRANT ALL ON FUNCTION public.enforce_admin_affiliate_exclusion() TO service_role;

GRANT ALL ON FUNCTION public.enforce_profile_privileged_columns_lock() TO anon;
GRANT ALL ON FUNCTION public.enforce_profile_privileged_columns_lock() TO authenticated;
GRANT ALL ON FUNCTION public.enforce_profile_privileged_columns_lock() TO service_role;

GRANT ALL ON FUNCTION public.enforce_role_mutual_exclusion() TO anon;
GRANT ALL ON FUNCTION public.enforce_role_mutual_exclusion() TO authenticated;
GRANT ALL ON FUNCTION public.enforce_role_mutual_exclusion() TO service_role;

REVOKE ALL ON FUNCTION public.find_confirmed_workspace_user(p_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.find_confirmed_workspace_user(p_email text) TO service_role;

REVOKE ALL ON FUNCTION public.finish_workspace_autopilot_generation(p_item_id uuid, p_post_id uuid, p_error text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.finish_workspace_autopilot_generation(p_item_id uuid, p_post_id uuid, p_error text) TO service_role;

REVOKE ALL ON FUNCTION public.finish_workspace_generation(p_workspace_id uuid, p_id uuid, p_caption text, p_image_url text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.finish_workspace_generation(p_workspace_id uuid, p_id uuid, p_caption text, p_image_url text) TO service_role;

GRANT ALL ON FUNCTION public.get_current_billing_month() TO anon;
GRANT ALL ON FUNCTION public.get_current_billing_month() TO authenticated;
GRANT ALL ON FUNCTION public.get_current_billing_month() TO service_role;

REVOKE ALL ON FUNCTION public.get_pending_storage_cleanup(limit_count integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_pending_storage_cleanup(limit_count integer) TO service_role;

GRANT ALL ON FUNCTION public.guard_workspace_approved_post() TO anon;
GRANT ALL ON FUNCTION public.guard_workspace_approved_post() TO authenticated;
GRANT ALL ON FUNCTION public.guard_workspace_approved_post() TO service_role;

GRANT ALL ON FUNCTION public.guard_workspace_published_draft() TO anon;
GRANT ALL ON FUNCTION public.guard_workspace_published_draft() TO authenticated;
GRANT ALL ON FUNCTION public.guard_workspace_published_draft() TO service_role;

GRANT ALL ON FUNCTION public.handle_auth_user_email_updated() TO anon;
GRANT ALL ON FUNCTION public.handle_auth_user_email_updated() TO authenticated;
GRANT ALL ON FUNCTION public.handle_auth_user_email_updated() TO service_role;

GRANT ALL ON FUNCTION public.handle_new_user() TO anon;
GRANT ALL ON FUNCTION public.handle_new_user() TO authenticated;
GRANT ALL ON FUNCTION public.handle_new_user() TO service_role;

GRANT ALL ON FUNCTION public.handle_new_user_billing_profile() TO anon;
GRANT ALL ON FUNCTION public.handle_new_user_billing_profile() TO authenticated;
GRANT ALL ON FUNCTION public.handle_new_user_billing_profile() TO service_role;

GRANT ALL ON FUNCTION public.handle_new_user_credits() TO anon;
GRANT ALL ON FUNCTION public.handle_new_user_credits() TO authenticated;
GRANT ALL ON FUNCTION public.handle_new_user_credits() TO service_role;

REVOKE ALL ON FUNCTION public.increment_usage(p_user_id uuid, p_type text, p_count integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.increment_usage(p_user_id uuid, p_type text, p_count integer) TO service_role;

GRANT ALL ON FUNCTION public.is_platform_admin() TO anon;
GRANT ALL ON FUNCTION public.is_platform_admin() TO authenticated;
GRANT ALL ON FUNCTION public.is_platform_admin() TO service_role;

GRANT ALL ON FUNCTION public.is_workspace_member(target_workspace_id uuid) TO anon;
GRANT ALL ON FUNCTION public.is_workspace_member(target_workspace_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.is_workspace_member(target_workspace_id uuid) TO service_role;

GRANT ALL ON FUNCTION public.is_workspace_owner(target_workspace_id uuid) TO anon;
GRANT ALL ON FUNCTION public.is_workspace_owner(target_workspace_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.is_workspace_owner(target_workspace_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.keep_workspace_owner() FROM PUBLIC;
GRANT ALL ON FUNCTION public.keep_workspace_owner() TO service_role;

GRANT ALL ON FUNCTION public.limit_post_versions() TO anon;
GRANT ALL ON FUNCTION public.limit_post_versions() TO authenticated;
GRANT ALL ON FUNCTION public.limit_post_versions() TO service_role;

GRANT ALL ON FUNCTION public.log_enhancement_source_cleanup() TO anon;
GRANT ALL ON FUNCTION public.log_enhancement_source_cleanup() TO authenticated;
GRANT ALL ON FUNCTION public.log_enhancement_source_cleanup() TO service_role;

GRANT ALL ON FUNCTION public.log_post_slide_cleanup() TO anon;
GRANT ALL ON FUNCTION public.log_post_slide_cleanup() TO authenticated;
GRANT ALL ON FUNCTION public.log_post_slide_cleanup() TO service_role;

REVOKE ALL ON FUNCTION public.mark_storage_cleaned(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.mark_storage_cleaned(p_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.materialize_workspace_autopilot(p_workspace_id uuid, p_track_id uuid, p_revision uuid, p_slot timestamp with time zone, p_next_slot timestamp with time zone, p_skip boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.materialize_workspace_autopilot(p_workspace_id uuid, p_track_id uuid, p_revision uuid, p_slot timestamp with time zone, p_next_slot timestamp with time zone, p_skip boolean) TO service_role;

REVOKE ALL ON FUNCTION public.mcp_connection_actor(p_hash text, p_resource text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.mcp_connection_actor(p_hash text, p_resource text) TO service_role;

REVOKE ALL ON FUNCTION public.mcp_decide_authorization(p_request uuid, p_user uuid, p_workspace uuid, p_write boolean, p_code_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.mcp_decide_authorization(p_request uuid, p_user uuid, p_workspace uuid, p_write boolean, p_code_hash text) TO service_role;

REVOKE ALL ON FUNCTION public.mcp_exchange_token(p_client text, p_resource text, p_credential_hash text, p_redirect text, p_challenge text, p_access_hash text, p_refresh_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.mcp_exchange_token(p_client text, p_resource text, p_credential_hash text, p_redirect text, p_challenge text, p_access_hash text, p_refresh_hash text) TO service_role;

REVOKE ALL ON FUNCTION public.mcp_list_posts(p_hash text, p_resource text, p_before timestamp with time zone, p_before_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.mcp_list_posts(p_hash text, p_resource text, p_before timestamp with time zone, p_before_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.mcp_list_posts_v2(p_hash text, p_resource text, p_before timestamp with time zone, p_before_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.mcp_list_posts_v2(p_hash text, p_resource text, p_before timestamp with time zone, p_before_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.mcp_save_draft(p_hash text, p_resource text, p_id uuid, p_action text, p_caption text, p_image_url text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.mcp_save_draft(p_hash text, p_resource text, p_id uuid, p_action text, p_caption text, p_image_url text) TO service_role;

REVOKE ALL ON FUNCTION public.mcp_save_draft_v2(p_hash text, p_resource text, p_id uuid, p_action text, p_caption text, p_image_url text, p_image_urls text[], p_set_image_urls boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.mcp_save_draft_v2(p_hash text, p_resource text, p_id uuid, p_action text, p_caption text, p_image_url text, p_image_urls text[], p_set_image_urls boolean) TO service_role;

REVOKE ALL ON FUNCTION public.prevent_personal_zernio_company_binding() FROM PUBLIC;
GRANT ALL ON FUNCTION public.prevent_personal_zernio_company_binding() TO service_role;

REVOKE ALL ON FUNCTION public.process_usage_deduction_tx(p_user_id uuid, p_usage_event_id uuid, p_base_cost_micros bigint, p_markup_multiplier numeric, p_billing_model text, p_is_admin_or_affiliate boolean, p_affiliate_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.process_usage_deduction_tx(p_user_id uuid, p_usage_event_id uuid, p_base_cost_micros bigint, p_markup_multiplier numeric, p_billing_model text, p_is_admin_or_affiliate boolean, p_affiliate_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.provision_company_workspace(p_actor_id uuid, p_name text, p_slug text, p_language text, p_timezone text, p_owner_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.provision_company_workspace(p_actor_id uuid, p_name text, p_slug text, p_language text, p_timezone text, p_owner_email text) TO service_role;

REVOKE ALL ON FUNCTION public.record_platform_workspace_entry(p_actor_id uuid, p_workspace_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_platform_workspace_entry(p_actor_id uuid, p_workspace_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.refund_affiliate_payout_claim(p_affiliate_id uuid, p_amount bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refund_affiliate_payout_claim(p_affiliate_id uuid, p_amount bigint) TO service_role;

REVOKE ALL ON FUNCTION public.reserve_workspace_autopilot_publication(p_workspace_id uuid, p_actor_id uuid, p_post_id uuid, p_profile_id text, p_item_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reserve_workspace_autopilot_publication(p_workspace_id uuid, p_actor_id uuid, p_post_id uuid, p_profile_id text, p_item_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.reserve_workspace_generation(p_workspace_id uuid, p_actor_id uuid, p_id uuid, p_source text, p_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reserve_workspace_generation(p_workspace_id uuid, p_actor_id uuid, p_id uuid, p_source text, p_hash text) TO service_role;

REVOKE ALL ON FUNCTION public.reserve_workspace_publication(p_workspace_id uuid, p_actor_id uuid, p_post_id uuid, p_profile_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reserve_workspace_publication(p_workspace_id uuid, p_actor_id uuid, p_post_id uuid, p_profile_id text) TO service_role;

REVOKE ALL ON FUNCTION public.review_workspace_autopilot_item(p_workspace_id uuid, p_item_id uuid, p_actor_id uuid, p_approve boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.review_workspace_autopilot_item(p_workspace_id uuid, p_item_id uuid, p_actor_id uuid, p_approve boolean) TO service_role;

REVOKE ALL ON FUNCTION public.save_workspace_generation_key(p_workspace_id uuid, p_actor_id uuid, p_key text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_workspace_generation_key(p_workspace_id uuid, p_actor_id uuid, p_key text) TO service_role;

REVOKE ALL ON FUNCTION public.save_workspace_logo(p_workspace_id uuid, p_actor_id uuid, p_logo_url text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_workspace_logo(p_workspace_id uuid, p_actor_id uuid, p_logo_url text) TO service_role;

REVOKE ALL ON FUNCTION public.save_workspace_zernio_settings(p_workspace_id uuid, p_actor_id uuid, p_api_key_ciphertext text, p_profile_id text, p_profile_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_workspace_zernio_settings(p_workspace_id uuid, p_actor_id uuid, p_api_key_ciphertext text, p_profile_id text, p_profile_name text) TO service_role;

REVOKE ALL ON FUNCTION public.set_simulagol_editorial_mode(p_user uuid, p_mode text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_simulagol_editorial_mode(p_user uuid, p_mode text) TO service_role;

REVOKE ALL ON FUNCTION public.set_workspace_post_trashed(target_workspace_id uuid, target_post_id uuid, to_trash boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_workspace_post_trashed(target_workspace_id uuid, target_post_id uuid, to_trash boolean) TO authenticated;
GRANT ALL ON FUNCTION public.set_workspace_post_trashed(target_workspace_id uuid, target_post_id uuid, to_trash boolean) TO service_role;

GRANT ALL ON FUNCTION public.touch_simulagol_editorial_draft() TO anon;
GRANT ALL ON FUNCTION public.touch_simulagol_editorial_draft() TO authenticated;
GRANT ALL ON FUNCTION public.touch_simulagol_editorial_draft() TO service_role;

GRANT ALL ON FUNCTION public.update_billing_updated_at() TO anon;
GRANT ALL ON FUNCTION public.update_billing_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.update_billing_updated_at() TO service_role;

REVOKE ALL ON FUNCTION public.update_company_workspace_settings(p_workspace_id uuid, p_actor_id uuid, p_name text, p_language text, p_timezone text, p_website_url text, p_company_type text, p_brand_colors text[], p_style_description text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_company_workspace_settings(p_workspace_id uuid, p_actor_id uuid, p_name text, p_language text, p_timezone text, p_website_url text, p_company_type text, p_brand_colors text[], p_style_description text) TO service_role;

GRANT ALL ON FUNCTION public.update_landing_page_content_updated_at() TO anon;
GRANT ALL ON FUNCTION public.update_landing_page_content_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.update_landing_page_content_updated_at() TO service_role;

GRANT ALL ON FUNCTION public.update_subscription_plans_updated_at() TO anon;
GRANT ALL ON FUNCTION public.update_subscription_plans_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.update_subscription_plans_updated_at() TO service_role;

GRANT ALL ON FUNCTION public.update_user_credits_updated_at() TO anon;
GRANT ALL ON FUNCTION public.update_user_credits_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.update_user_credits_updated_at() TO service_role;

REVOKE ALL ON FUNCTION public.workspace_carousel_urls_valid(p_urls text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.workspace_carousel_urls_valid(p_urls text[]) TO authenticated;
GRANT ALL ON FUNCTION public.workspace_carousel_urls_valid(p_urls text[]) TO service_role;

REVOKE ALL ON FUNCTION public.workspace_post_role(target_workspace_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.workspace_post_role(target_workspace_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.workspace_post_role(target_workspace_id uuid) TO service_role;

GRANT ALL ON TABLE public.affiliate_clicks TO anon;
GRANT ALL ON TABLE public.affiliate_clicks TO authenticated;
GRANT ALL ON TABLE public.affiliate_clicks TO service_role;

GRANT ALL ON TABLE public.affiliate_links TO anon;
GRANT ALL ON TABLE public.affiliate_links TO authenticated;
GRANT ALL ON TABLE public.affiliate_links TO service_role;

GRANT ALL ON TABLE public.affiliate_settings TO anon;
GRANT ALL ON TABLE public.affiliate_settings TO authenticated;
GRANT ALL ON TABLE public.affiliate_settings TO service_role;

GRANT ALL ON TABLE public.app_settings TO anon;
GRANT ALL ON TABLE public.app_settings TO authenticated;
GRANT ALL ON TABLE public.app_settings TO service_role;

GRANT ALL ON TABLE public.auto_post_items TO anon;
GRANT ALL ON TABLE public.auto_post_items TO authenticated;
GRANT ALL ON TABLE public.auto_post_items TO service_role;

GRANT ALL ON TABLE public.auto_post_tracks TO anon;
GRANT ALL ON TABLE public.auto_post_tracks TO authenticated;
GRANT ALL ON TABLE public.auto_post_tracks TO service_role;

GRANT ALL ON TABLE public.billing_ledger TO anon;
GRANT ALL ON TABLE public.billing_ledger TO authenticated;
GRANT ALL ON TABLE public.billing_ledger TO service_role;

GRANT ALL ON TABLE public.billing_plans TO anon;
GRANT ALL ON TABLE public.billing_plans TO authenticated;
GRANT ALL ON TABLE public.billing_plans TO service_role;

GRANT ALL ON TABLE public.billing_settings TO anon;
GRANT ALL ON TABLE public.billing_settings TO authenticated;
GRANT ALL ON TABLE public.billing_settings TO service_role;

GRANT ALL ON TABLE public.brand_reference_photos TO anon;
GRANT ALL ON TABLE public.brand_reference_photos TO authenticated;
GRANT ALL ON TABLE public.brand_reference_photos TO service_role;

GRANT ALL ON TABLE public.brands TO anon;
GRANT ALL ON TABLE public.brands TO authenticated;
GRANT ALL ON TABLE public.brands TO service_role;

GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE public.credit_transactions TO anon;
GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE public.credit_transactions TO authenticated;
GRANT ALL ON TABLE public.credit_transactions TO service_role;

GRANT ALL ON TABLE public.cron_runs TO anon;
GRANT ALL ON TABLE public.cron_runs TO authenticated;
GRANT ALL ON TABLE public.cron_runs TO service_role;

GRANT ALL ON TABLE public.generation_logs TO anon;
GRANT ALL ON TABLE public.generation_logs TO authenticated;
GRANT ALL ON TABLE public.generation_logs TO service_role;

GRANT ALL ON TABLE public.integration_delivery_logs TO anon;
GRANT ALL ON TABLE public.integration_delivery_logs TO authenticated;
GRANT ALL ON TABLE public.integration_delivery_logs TO service_role;

GRANT ALL ON TABLE public.integration_event_deliveries TO anon;
GRANT ALL ON TABLE public.integration_event_deliveries TO authenticated;
GRANT ALL ON TABLE public.integration_event_deliveries TO service_role;

GRANT ALL ON TABLE public.integration_settings TO anon;
GRANT ALL ON TABLE public.integration_settings TO authenticated;
GRANT ALL ON TABLE public.integration_settings TO service_role;

GRANT ALL ON TABLE public.landing_content TO anon;
GRANT ALL ON TABLE public.landing_content TO authenticated;
GRANT ALL ON TABLE public.landing_content TO service_role;

GRANT ALL ON TABLE public.landing_page_content TO anon;
GRANT ALL ON TABLE public.landing_page_content TO authenticated;
GRANT ALL ON TABLE public.landing_page_content TO service_role;

GRANT ALL ON TABLE public.marketing_events TO anon;
GRANT ALL ON TABLE public.marketing_events TO authenticated;
GRANT ALL ON TABLE public.marketing_events TO service_role;

GRANT ALL ON TABLE public.mcp_authorizations TO service_role;

GRANT ALL ON TABLE public.mcp_clients TO service_role;

GRANT ALL ON TABLE public.mcp_codes TO service_role;

GRANT ALL ON TABLE public.mcp_connections TO service_role;

GRANT ALL ON TABLE public.mcp_spent_refresh_tokens TO service_role;

GRANT SELECT,MAINTAIN ON TABLE public.platform_admins TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.platform_admins TO authenticated;
GRANT ALL ON TABLE public.platform_admins TO service_role;

GRANT SELECT,MAINTAIN ON TABLE public.platform_audit_events TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.platform_audit_events TO authenticated;
GRANT ALL ON TABLE public.platform_audit_events TO service_role;

GRANT ALL ON TABLE public.platform_secure_settings TO anon;
GRANT ALL ON TABLE public.platform_secure_settings TO authenticated;
GRANT ALL ON TABLE public.platform_secure_settings TO service_role;

GRANT ALL ON TABLE public.platform_settings TO anon;
GRANT ALL ON TABLE public.platform_settings TO authenticated;
GRANT ALL ON TABLE public.platform_settings TO service_role;

GRANT ALL ON TABLE public.post_generation_logs TO anon;
GRANT ALL ON TABLE public.post_generation_logs TO authenticated;
GRANT ALL ON TABLE public.post_generation_logs TO service_role;

GRANT ALL ON TABLE public.post_publications TO anon;
GRANT ALL ON TABLE public.post_publications TO authenticated;
GRANT ALL ON TABLE public.post_publications TO service_role;

GRANT ALL ON TABLE public.post_slide_versions TO anon;
GRANT ALL ON TABLE public.post_slide_versions TO authenticated;
GRANT ALL ON TABLE public.post_slide_versions TO service_role;

GRANT ALL ON TABLE public.post_slides TO anon;
GRANT ALL ON TABLE public.post_slides TO authenticated;
GRANT ALL ON TABLE public.post_slides TO service_role;

GRANT ALL ON TABLE public.post_versions TO anon;
GRANT ALL ON TABLE public.post_versions TO authenticated;
GRANT ALL ON TABLE public.post_versions TO service_role;

GRANT ALL ON TABLE public.posts TO anon;
GRANT ALL ON TABLE public.posts TO authenticated;
GRANT ALL ON TABLE public.posts TO service_role;

GRANT ALL ON TABLE public.profiles TO anon;
GRANT ALL ON TABLE public.profiles TO authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;

GRANT ALL ON TABLE public.simulagol_editorial_settings TO service_role;

GRANT ALL ON TABLE public.social_accounts TO anon;
GRANT ALL ON TABLE public.social_accounts TO authenticated;
GRANT ALL ON TABLE public.social_accounts TO service_role;

GRANT ALL ON TABLE public.stripe_events TO anon;
GRANT ALL ON TABLE public.stripe_events TO authenticated;
GRANT ALL ON TABLE public.stripe_events TO service_role;

GRANT ALL ON TABLE public.stripe_webhook_events TO anon;
GRANT ALL ON TABLE public.stripe_webhook_events TO authenticated;
GRANT ALL ON TABLE public.stripe_webhook_events TO service_role;

GRANT ALL ON TABLE public.studio_calendar_entries TO anon;
GRANT ALL ON TABLE public.studio_calendar_entries TO authenticated;
GRANT ALL ON TABLE public.studio_calendar_entries TO service_role;

GRANT ALL ON TABLE public.studio_documents TO anon;
GRANT ALL ON TABLE public.studio_documents TO authenticated;
GRANT ALL ON TABLE public.studio_documents TO service_role;

GRANT ALL ON TABLE public.style_reference_photos TO anon;
GRANT ALL ON TABLE public.style_reference_photos TO authenticated;
GRANT ALL ON TABLE public.style_reference_photos TO service_role;

GRANT ALL ON TABLE public.translations TO anon;
GRANT ALL ON TABLE public.translations TO authenticated;
GRANT ALL ON TABLE public.translations TO service_role;

GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE public.usage_events TO anon;
GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE public.usage_events TO authenticated;
GRANT ALL ON TABLE public.usage_events TO service_role;

GRANT ALL ON TABLE public.usage_tracking TO anon;
GRANT ALL ON TABLE public.usage_tracking TO authenticated;
GRANT ALL ON TABLE public.usage_tracking TO service_role;

GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE public.user_billing_profiles TO anon;
GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE public.user_billing_profiles TO authenticated;
GRANT ALL ON TABLE public.user_billing_profiles TO service_role;

GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE public.user_credits TO anon;
GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE public.user_credits TO authenticated;
GRANT ALL ON TABLE public.user_credits TO service_role;

GRANT ALL ON TABLE public.user_generation_settings TO service_role;

GRANT ALL ON TABLE public.user_zernio_settings TO anon;
GRANT ALL ON TABLE public.user_zernio_settings TO authenticated;
GRANT ALL ON TABLE public.user_zernio_settings TO service_role;

GRANT ALL ON TABLE public.version_cleanup_log TO anon;
GRANT ALL ON TABLE public.version_cleanup_log TO authenticated;
GRANT ALL ON TABLE public.version_cleanup_log TO service_role;

GRANT ALL ON TABLE public.workspace_autopilot_items TO service_role;

GRANT ALL ON TABLE public.workspace_autopilot_tracks TO service_role;

GRANT ALL ON TABLE public.workspace_brand_settings TO service_role;
GRANT SELECT ON TABLE public.workspace_brand_settings TO authenticated;

GRANT ALL ON TABLE public.workspace_generation_jobs TO service_role;

GRANT ALL ON TABLE public.workspace_generation_settings TO service_role;

GRANT SELECT,MAINTAIN ON TABLE public.workspace_invites TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.workspace_invites TO authenticated;
GRANT ALL ON TABLE public.workspace_invites TO service_role;

GRANT SELECT,MAINTAIN ON TABLE public.workspace_members TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.workspace_members TO authenticated;
GRANT ALL ON TABLE public.workspace_members TO service_role;

GRANT ALL ON TABLE public.workspace_post_publications TO service_role;

GRANT SELECT(post_id) ON TABLE public.workspace_post_publications TO authenticated;

GRANT SELECT(workspace_id) ON TABLE public.workspace_post_publications TO authenticated;

GRANT SELECT(status) ON TABLE public.workspace_post_publications TO authenticated;

GRANT ALL ON TABLE public.workspace_posts TO service_role;
GRANT SELECT ON TABLE public.workspace_posts TO authenticated;

GRANT INSERT(id) ON TABLE public.workspace_posts TO authenticated;

GRANT INSERT(workspace_id) ON TABLE public.workspace_posts TO authenticated;

GRANT INSERT(caption),UPDATE(caption) ON TABLE public.workspace_posts TO authenticated;

GRANT INSERT(image_url),UPDATE(image_url) ON TABLE public.workspace_posts TO authenticated;

GRANT INSERT(image_urls),UPDATE(image_urls) ON TABLE public.workspace_posts TO authenticated;

GRANT ALL ON TABLE public.workspace_zernio_settings TO service_role;

GRANT SELECT,MAINTAIN ON TABLE public.workspaces TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.workspaces TO authenticated;
GRANT ALL ON TABLE public.workspaces TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
