alter table public.workspace_posts add column trashed_at timestamptz;

create index workspace_posts_trash_idx
  on public.workspace_posts (workspace_id, trashed_at desc, id desc)
  where trashed_at is not null;

alter policy workspace_posts_edit on public.workspace_posts
  using (trashed_at is null and public.workspace_post_role(workspace_id) in ('owner', 'manager', 'creator'))
  with check (trashed_at is null and public.workspace_post_role(workspace_id) in ('owner', 'manager', 'creator'));

-- Keep the timestamp server-managed without granting clients write access to
-- the column. Only members who can edit drafts can move or restore them.
create function public.set_workspace_post_trashed(
  target_workspace_id uuid,
  target_post_id uuid,
  to_trash boolean
)
returns boolean
language sql
security definer
set search_path = ''
as $$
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

revoke all on function public.set_workspace_post_trashed(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_workspace_post_trashed(uuid, uuid, boolean) to authenticated;
