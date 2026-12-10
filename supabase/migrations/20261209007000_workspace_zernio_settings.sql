create table public.workspace_zernio_settings (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  api_key_ciphertext text not null check (api_key_ciphertext like 'enc:v1:%'),
  profile_id text not null unique check (char_length(profile_id) between 1 and 128),
  profile_name text not null check (char_length(profile_name) between 1 and 200)
);

alter table public.workspace_zernio_settings enable row level security;
revoke all on public.workspace_zernio_settings from public, anon, authenticated;
grant select on public.workspace_zernio_settings to service_role;

create function public.save_workspace_zernio_settings(
  p_workspace_id uuid,
  p_actor_id uuid,
  p_api_key_ciphertext text,
  p_profile_id text,
  p_profile_name text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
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

revoke all on function public.save_workspace_zernio_settings(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.save_workspace_zernio_settings(uuid, uuid, text, text, text) to service_role;

-- Serialize both binding paths for the same provider profile. Existing
-- personal rows stay as they are.
create function public.prevent_personal_zernio_company_binding()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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

revoke all on function public.prevent_personal_zernio_company_binding() from public, anon, authenticated;
create trigger prevent_personal_zernio_company_binding
before insert or update of zernio_profile_id, global_zernio_profile_id on public.user_zernio_settings
for each row execute function public.prevent_personal_zernio_company_binding();
