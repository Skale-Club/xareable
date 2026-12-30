alter table public.workspace_post_publications
  add column next_receipt_check_at timestamptz not null default (now() + interval '2 minutes'),
  add column receipt_check_attempts integer not null default 0,
  add column receipt_alerted_at timestamptz;

create index workspace_publications_due_receipts
  on public.workspace_post_publications (next_receipt_check_at, id)
  where status in ('sending', 'submitted', 'unknown');

-- Mirror checked receipts onto their scheduled items, including later recovery
-- from an unknown result. Limit the update to items whose status actually changed.
create function public.sync_workspace_autopilot_receipts(p_before timestamptz)
returns void
language sql
set search_path = ''
as $$
  with changed as (
    select item.id,
      case when publication.status = 'sending' then 'submitted'
        else coalesce(publication.status, 'unknown') end as status
    from public.workspace_autopilot_items item
    left join public.workspace_post_publications publication
      on publication.workspace_id = item.workspace_id and publication.post_id = item.post_id
    where item.status in ('publishing', 'submitted', 'unknown')
      and (item.status <> 'publishing' or item.updated_at < p_before)
      and item.status <> case when publication.status = 'sending' then 'submitted'
        else coalesce(publication.status, 'unknown') end
    order by item.updated_at, item.id
    limit 10
    for update of item skip locked
  )
  update public.workspace_autopilot_items item
    set status = changed.status, error_message = null, updated_at = now()
    from changed where item.id = changed.id;
$$;

revoke all on function public.sync_workspace_autopilot_receipts(timestamptz) from public, anon, authenticated;
grant execute on function public.sync_workspace_autopilot_receipts(timestamptz) to service_role;
