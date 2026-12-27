-- Sign-in through Google Identity Platform with sessions owned by the app
-- (docs/google-identity.md). Additive: nothing here is read while AUTH_PROVIDER is not "google".
--
-- auth.users stays the account record, so user ids, foreign keys, row-level security and the
-- signup triggers keep working. Only how a person proves who they are, and the session, change.

create table public.identity_bindings (
  issuer text not null,
  subject text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('phone', 'google.com')),
  email text,
  created_at timestamptz not null default now(),
  primary key (issuer, subject)
);
create index identity_bindings_user on public.identity_bindings (user_id);

create table public.identity_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  auth_time timestamptz not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index identity_sessions_user on public.identity_sessions (user_id);
create index identity_sessions_expiry on public.identity_sessions (expires_at);

-- Finds the account a verified identity opens and links them. The arguments come only from claims
-- the server verified. Returns null when no account exists yet.
--   p_current: the signed-in account that is adding this identity, or null for a sign-in.
create function public.identity_resolve(
  p_issuer text, p_subject text, p_provider text, p_phone text, p_email text, p_current uuid default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  linked uuid;
  owner_id uuid;
  target uuid;
  digits text := ltrim(p_phone, '+');
  matches uuid[];
  confirmed boolean;
begin
  if p_provider not in ('phone', 'google.com') or coalesce(p_subject, '') = '' or coalesce(p_issuer, '') = ''
    or (p_provider = 'phone' and coalesce(digits, '') !~ '^[1-9][0-9]{7,14}$') then
    raise exception 'invalid_identity';
  end if;
  -- One lock for every link: sign-in volume is small and it rules out crossed links.
  perform pg_advisory_xact_lock(720261227);

  select user_id into linked from public.identity_bindings where issuer = p_issuer and subject = p_subject;

  if p_provider = 'phone' then
    -- A number opens an account only while it is that account's current number.
    if linked is not null and not exists (select 1 from auth.users where id = linked and phone = digits) then
      delete from public.identity_bindings where issuer = p_issuer and subject = p_subject;
      linked := null;
    end if;
    select id into owner_id from auth.users where phone = digits and phone_confirmed_at is not null;
  elsif p_email is not null then
    select array_agg(id), bool_and(email_confirmed_at is not null) into matches, confirmed
      from auth.users where lower(btrim(email)) = lower(btrim(p_email));
    if cardinality(matches) = 1 and confirmed then
      owner_id := matches[1];
    elsif matches is not null and linked is null and p_current is null then
      -- An address nobody confirmed proves nothing about who created that account.
      raise exception 'account_recovery_required';
    end if;
  end if;

  if p_current is not null then
    if (linked is not null and linked <> p_current) or (owner_id is not null and owner_id <> p_current) then
      raise exception 'identity_conflict';
    end if;
    target := p_current;
  else
    target := coalesce(linked, owner_id);
  end if;
  if target is null then return null; end if;

  if not exists (select 1 from auth.users where id = target and deleted_at is null
    and (banned_until is null or banned_until <= now())) then
    raise exception 'account_disabled';
  end if;

  if p_provider = 'phone' then
    delete from public.identity_bindings where user_id = target and provider = 'phone' and (issuer, subject) <> (p_issuer, p_subject);
  end if;
  insert into public.identity_bindings (issuer, subject, user_id, provider, email)
    values (p_issuer, p_subject, target, p_provider, lower(btrim(p_email)))
    on conflict (issuer, subject) do update set email = coalesce(excluded.email, identity_bindings.email);
  return target;
end;
$$;

-- The live session behind a cookie (p_token_hash) or a data token (p_session), with its account.
create function public.identity_session(p_token_hash text default null, p_session uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', s.id, 'user_id', s.user_id, 'auth_time', s.auth_time, 'created_at', s.created_at, 'expires_at', s.expires_at,
    'user', jsonb_build_object(
      'id', u.id, 'email', u.email, 'email_confirmed_at', u.email_confirmed_at,
      'phone', u.phone, 'phone_confirmed_at', u.phone_confirmed_at,
      'user_metadata', coalesce(u.raw_user_meta_data, '{}'::jsonb), 'created_at', u.created_at, 'updated_at', u.updated_at))
  from public.identity_sessions s
  join auth.users u on u.id = s.user_id
  where (s.token_hash = p_token_hash or s.id = p_session) and s.expires_at > now()
    and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now());
$$;

-- Server only. Supabase grants new objects to the browser roles by default.
do $$
declare item text;
begin
  foreach item in array array['identity_bindings', 'identity_sessions'] loop
    execute format('alter table public.%I enable row level security', item);
    execute format('revoke all on public.%I from public, anon, authenticated', item);
    execute format('grant select, insert, update, delete on public.%I to service_role', item);
  end loop;
  foreach item in array array['identity_resolve(text,text,text,text,text,uuid)', 'identity_session(text,uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', item);
    execute format('grant execute on function public.%s to service_role', item);
  end loop;
end $$;

notify pgrst, 'reload schema';
