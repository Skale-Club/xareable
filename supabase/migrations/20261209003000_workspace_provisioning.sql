-- Provision companies through trusted server APIs and enforce membership invariants.

drop policy if exists "Users can create their own workspaces" on public.workspaces;
drop policy if exists "Users can create their own personal workspace" on public.workspaces;
drop policy if exists "Workspace owners can update workspaces" on public.workspaces;
drop policy if exists "Workspace owners can delete workspaces" on public.workspaces;
drop policy if exists "Workspace owners can add members" on public.workspace_members;
drop policy if exists "Workspace owners can update members" on public.workspace_members;
drop policy if exists "Workspace owners can remove members" on public.workspace_members;
drop policy if exists "Workspace owners can create invites" on public.workspace_invites;
drop policy if exists "Workspace owners can cancel invites" on public.workspace_invites;

revoke insert, update, delete, truncate, references, trigger on
  public.workspaces, public.workspace_members, public.workspace_invites,
  public.platform_admins, public.platform_audit_events
  from public, anon, authenticated;

grant select on public.workspaces, public.workspace_members, public.workspace_invites
  to authenticated;

grant select, insert, update, delete on public.workspaces, public.workspace_members, public.workspace_invites
  to service_role;
grant select on public.platform_admins to service_role;
grant select, insert on public.platform_audit_events to service_role;

-- A creator is historical attribution, independent of the current owners.
alter table public.workspaces
  alter column created_by drop not null,
  drop constraint workspaces_created_by_fkey,
  add constraint workspaces_created_by_fkey
    foreign key (created_by) references auth.users(id) on delete set null;

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.platform_admins
    where user_id = auth.uid() and role = 'platform_admin'
  );
$$;

-- Reject ambiguity even if only one of the matching accounts is confirmed.
create or replace function public.find_confirmed_workspace_user(p_email text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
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
revoke execute on function public.find_confirmed_workspace_user(text) from public, anon, authenticated;
grant execute on function public.find_confirmed_workspace_user(text) to service_role;

create or replace function public.provision_company_workspace(
  p_actor_id uuid,
  p_name text,
  p_slug text,
  p_language text,
  p_timezone text,
  p_owner_email text
)
returns table (workspace jsonb, created boolean)
language plpgsql
security definer
set search_path = ''
as $$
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
revoke execute on function public.provision_company_workspace(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.provision_company_workspace(uuid, text, text, text, text, text) to service_role;

-- Verifies current authority and membership without granting access to any company.
create or replace function public.record_platform_workspace_entry(p_actor_id uuid, p_workspace_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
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
revoke execute on function public.record_platform_workspace_entry(uuid, uuid) from public, anon, authenticated;
grant execute on function public.record_platform_workspace_entry(uuid, uuid) to service_role;

create or replace function public.accept_workspace_invites(p_user_id uuid, p_email text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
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
revoke execute on function public.accept_workspace_invites(uuid, text) from public, anon, authenticated;
grant execute on function public.accept_workspace_invites(uuid, text) to service_role;

-- Serialize owner removal per workspace so overlapping transactions cannot both
-- see the other owner before committing. Updating the parent also forces a
-- serialization error under repeatable-read isolation if its snapshot is stale.
create or replace function public.keep_workspace_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
revoke execute on function public.keep_workspace_owner() from public, anon, authenticated;

create trigger keep_workspace_owner_trigger
  after update of role, workspace_id or delete on public.workspace_members
  for each row execute function public.keep_workspace_owner();
