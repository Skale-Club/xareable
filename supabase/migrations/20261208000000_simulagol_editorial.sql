create table public.simulagol_editorial_settings (
  user_id uuid primary key references auth.users on delete cascade,
  mode text not null default 'off' check (mode in ('off', 'review', 'auto')),
  tracking_since timestamptz not null default clock_timestamp(),
  auto_since timestamptz
);

create table public.simulagol_editorial_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  source_key text not null,
  article_id text not null,
  revision integer not null check (revision > 0),
  category text not null check (category in ('champion', 'news')),
  competition text not null,
  headline text not null,
  caption text not null,
  artwork_url text,
  custom_artwork_url text,
  allow_auto boolean not null default false,
  state text not null default 'review' check (state in ('review', 'dismissed', 'sending', 'submitted')),
  error_message text,
  updated_at timestamptz not null default clock_timestamp(),
  created_at timestamptz not null default clock_timestamp(),
  unique (user_id, source_key)
);

create index simulagol_editorial_queue on public.simulagol_editorial_drafts (user_id, created_at desc);

alter table public.simulagol_editorial_settings enable row level security;
alter table public.simulagol_editorial_drafts enable row level security;
revoke all on public.simulagol_editorial_settings, public.simulagol_editorial_drafts from anon, authenticated;
grant select, insert, update on public.simulagol_editorial_settings, public.simulagol_editorial_drafts to service_role;

create function public.touch_simulagol_editorial_draft()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

create trigger simulagol_editorial_draft_updated before update on public.simulagol_editorial_drafts
  for each row execute function public.touch_simulagol_editorial_draft();

create function public.set_simulagol_editorial_mode(p_user uuid, p_mode text)
returns void language plpgsql set search_path = '' as $$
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

create function public.claim_simulagol_editorial(p_user uuid, p_id uuid, p_updated timestamptz, p_auto boolean, p_published timestamptz)
returns setof public.simulagol_editorial_drafts language plpgsql set search_path = '' as $$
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

revoke execute on function public.set_simulagol_editorial_mode(uuid, text) from public, anon, authenticated;
revoke execute on function public.claim_simulagol_editorial(uuid, uuid, timestamptz, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.set_simulagol_editorial_mode(uuid, text) to service_role;
grant execute on function public.claim_simulagol_editorial(uuid, uuid, timestamptz, boolean, timestamptz) to service_role;
