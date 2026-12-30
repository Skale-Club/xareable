alter table public.workspace_posts add column revision integer not null default 1;

create function public.advance_workspace_post_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.revision := old.revision + 1;
  return new;
end;
$$;

create trigger workspace_post_revision
before update of caption, image_url, image_urls, format, video_url, trashed_at on public.workspace_posts
for each row execute function public.advance_workspace_post_revision();
