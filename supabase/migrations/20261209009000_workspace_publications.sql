create table public.workspace_post_publications (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null unique references public.workspace_posts(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  profile_id text not null,
  provider_post_id text,
  status text not null default 'sending' check (status in ('sending','submitted','published','partial','failed','unknown')),
  created_at timestamptz not null default now()
);

create index workspace_post_publications_scope on public.workspace_post_publications(workspace_id, post_id);
alter table public.workspace_post_publications enable row level security;
revoke all on public.workspace_post_publications from public, anon, authenticated;
grant select (post_id, workspace_id, status) on public.workspace_post_publications to authenticated;
grant select, update on public.workspace_post_publications to service_role;
create policy workspace_publications_read on public.workspace_post_publications
  for select to authenticated using (public.workspace_post_role(workspace_id) is not null);

-- Reserve one submission per draft before calling the network. A timeout
-- cannot cause a second outbound call for the same draft.
create function public.reserve_workspace_publication(p_workspace_id uuid, p_actor_id uuid, p_post_id uuid, p_profile_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
  return jsonb_build_object('reserved', true, 'id', publication.id, 'caption', draft.caption, 'image_url', draft.image_url);
end;
$$;

revoke all on function public.reserve_workspace_publication(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.reserve_workspace_publication(uuid, uuid, uuid, text) to service_role;

create function public.guard_workspace_published_draft()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.caption, new.image_url) is distinct from (old.caption, old.image_url)
    and exists (select 1 from public.workspace_post_publications where post_id = old.id) then
    raise exception using errcode = '23514', message = 'Publication has already started.';
  end if;
  return new;
end;
$$;

create trigger workspace_published_draft_immutable
before update of caption, image_url on public.workspace_posts
for each row execute function public.guard_workspace_published_draft();
