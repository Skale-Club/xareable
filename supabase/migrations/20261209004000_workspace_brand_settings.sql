create table if not exists public.workspace_brand_settings (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  website_url text not null default '' check (char_length(website_url) <= 500 and (website_url = '' or website_url ~ '^https?://')),
  company_type text not null default '' check (char_length(company_type) <= 120),
  brand_colors text[] not null default '{}' check (
    cardinality(brand_colors) <= 4
    and array_position(brand_colors, null) is null
    and array_to_string(brand_colors, ',') ~ '^(#[a-fA-F0-9]{6}(,#[a-fA-F0-9]{6})*)?$'
  ),
  style_description text not null default '' check (char_length(style_description) <= 1400)
);

alter table public.workspace_brand_settings enable row level security;
revoke all on public.workspace_brand_settings from public, anon, authenticated;
grant select on public.workspace_brand_settings to authenticated;
grant select, insert, update, delete on public.workspace_brand_settings to service_role;

drop policy if exists "Members can read the company brand" on public.workspace_brand_settings;
create policy "Members can read the company brand" on public.workspace_brand_settings
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

create or replace function public.update_company_workspace_settings(
  p_workspace_id uuid,
  p_actor_id uuid,
  p_name text,
  p_language text,
  p_timezone text,
  p_website_url text,
  p_company_type text,
  p_brand_colors text[],
  p_style_description text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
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

revoke all on function public.update_company_workspace_settings(
  uuid, uuid, text, text, text, text, text, text[], text
) from public, anon, authenticated;
grant execute on function public.update_company_workspace_settings(
  uuid, uuid, text, text, text, text, text, text[], text
) to service_role;
