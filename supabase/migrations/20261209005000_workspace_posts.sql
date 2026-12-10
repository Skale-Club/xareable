create table public.workspace_posts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  caption text not null check (char_length(caption) <= 2200 and caption ~ '[^[:space:]]'),
  image_url text check (image_url is null or (char_length(image_url) <= 2048 and image_url like 'https://%')),
  created_at timestamptz not null default now()
);

create index workspace_posts_gallery_idx
  on public.workspace_posts (workspace_id, created_at desc, id desc);

-- Resolve only the caller's membership. Platform administration does not grant
-- access to company content. The function uses the existing membership RLS.
create function public.workspace_post_role(target_workspace_id uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select membership.role
  from public.workspace_members membership
  join public.workspaces workspace on workspace.id = membership.workspace_id
  where membership.workspace_id = target_workspace_id
    and membership.user_id = auth.uid()
    and workspace.kind = 'company'
$$;

revoke all on function public.workspace_post_role(uuid) from public, anon;
grant execute on function public.workspace_post_role(uuid) to authenticated;

alter table public.workspace_posts enable row level security;
revoke all on public.workspace_posts from public, anon, authenticated;
grant select on public.workspace_posts to authenticated;
grant insert (id, workspace_id, caption, image_url) on public.workspace_posts to authenticated;
grant update (caption, image_url) on public.workspace_posts to authenticated;
grant all on public.workspace_posts to service_role;

create policy workspace_posts_read on public.workspace_posts
  for select to authenticated
  using (public.workspace_post_role(workspace_id) is not null);

create policy workspace_posts_create on public.workspace_posts
  for insert to authenticated
  with check (
    created_by = auth.uid()
    and public.workspace_post_role(workspace_id) in ('owner', 'manager', 'creator')
  );

create policy workspace_posts_edit on public.workspace_posts
  for update to authenticated
  using (public.workspace_post_role(workspace_id) in ('owner', 'manager', 'creator'))
  with check (public.workspace_post_role(workspace_id) in ('owner', 'manager', 'creator'));
