-- Run only in the ephemeral PostgreSQL container started by scripts/test-rehearsal.sh.
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
 select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid
$$;
create function auth.role() returns text language sql stable as $$
 select nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role'
$$;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (
 id uuid primary key default gen_random_uuid(), instance_id uuid, aud text, role text,
 email text unique, phone text unique, email_confirmed_at timestamptz, phone_confirmed_at timestamptz,
 confirmed_at timestamptz, raw_app_meta_data jsonb, raw_user_meta_data jsonb,
 created_at timestamptz default now(), updated_at timestamptz default now(),
 last_sign_in_at timestamptz, is_anonymous boolean default false, is_sso_user boolean default false,
 banned_until timestamptz, deleted_at timestamptz
);
