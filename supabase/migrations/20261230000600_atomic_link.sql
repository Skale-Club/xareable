-- identity_resolve holds a transaction-scoped lock through both writes.
create function public.link_verified_contact(p_issuer text,p_subject text,p_provider text,p_phone text,p_email text,p_current uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare target uuid;
begin
  if p_current is null then raise exception 'account_disabled'; end if;
  target := public.identity_resolve(p_issuer,p_subject,p_provider,p_phone,p_email,p_current);
  if target is distinct from p_current then raise exception 'identity_conflict'; end if;
  perform 1 from auth.users where id=target and deleted_at is null for update;
  if not found then raise exception 'account_disabled'; end if;
  if p_provider='phone' then
    update auth.users set phone=ltrim(p_phone,'+'),phone_confirmed_at=now(),updated_at=now() where id=target;
  elsif p_provider='google.com' and nullif(trim(p_email),'') is not null then
    update auth.users set email=lower(trim(p_email)),email_confirmed_at=now(),updated_at=now()
      where id=target and nullif(trim(email),'') is null;
  else
    raise exception 'invalid_identity';
  end if;
  return target;
exception when unique_violation then raise exception 'identity_conflict';
end $$;
revoke all on function public.link_verified_contact(text,text,text,text,text,uuid) from public, anon, authenticated;
grant execute on function public.link_verified_contact(text,text,text,text,text,uuid) to service_role;
create table public.recovery_checks (
  kind text primary key check (kind in ('backup','restore')),
  succeeded_at timestamptz not null,
  duration_seconds integer not null check (duration_seconds>=0)
);
alter table public.recovery_checks enable row level security;
revoke all on public.recovery_checks from public, anon, authenticated;
grant select on public.recovery_checks to service_role;
notify pgrst, 'reload schema';
