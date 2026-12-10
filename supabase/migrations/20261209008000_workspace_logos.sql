alter table public.workspace_brand_settings
  add column logo_url text check (char_length(logo_url) <= 2048 and logo_url like 'https://%');

create function public.save_workspace_logo(p_workspace_id uuid, p_actor_id uuid, p_logo_url text)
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

  insert into public.workspace_brand_settings (workspace_id, logo_url)
  values (p_workspace_id, p_logo_url)
  on conflict (workspace_id) do update set logo_url = excluded.logo_url;
  return true;
end;
$$;

revoke all on function public.save_workspace_logo(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.save_workspace_logo(uuid, uuid, text) to service_role;
