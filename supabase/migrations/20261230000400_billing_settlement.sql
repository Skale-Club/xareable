-- One durable snapshot per customer. Retries resume the same Stripe draft.
create table public.overage_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  customer_id text not null,
  amount_micros bigint not null check (amount_micros > 0 and amount_micros % 10000 = 0),
  invoice_id text unique,
  created_at timestamptz not null default now(),
  settled_at timestamptz
);
create unique index one_open_overage on public.overage_attempts (user_id) where settled_at is null;
alter table public.overage_attempts enable row level security;
revoke all on public.overage_attempts from public, anon, authenticated;
grant select, update(invoice_id) on public.overage_attempts to service_role;

create function public.reserve_overage(p_user uuid, p_days int, p_minimum bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  profile public.user_billing_profiles%rowtype;
  attempt public.overage_attempts%rowtype;
  amount bigint;
begin
  select * into strict profile from public.user_billing_profiles where user_id=p_user for update;
  if profile.stripe_customer_id is null or coalesce(profile.subscription_status,'') not in ('active','trialing') then return null; end if;
  select * into attempt from public.overage_attempts where user_id=p_user and settled_at is null;
  if found then
    if attempt.customer_id <> profile.stripe_customer_id then raise exception 'Customer changed during settlement'; end if;
    return to_jsonb(attempt);
  end if;
  -- Carry fractional cents forward. Never round up a charge.
  amount := (profile.pending_overage_micros / 10000) * 10000;
  if amount < greatest(10000,p_minimum) or profile.overage_last_billed_at > now()-make_interval(days=>greatest(p_days,1)) then return null; end if;
  insert into public.overage_attempts(user_id,customer_id,amount_micros)
    values (p_user,profile.stripe_customer_id,amount) returning * into attempt;
  return to_jsonb(attempt);
end $$;

create function public.settle_overage(p_attempt uuid, p_invoice text, p_customer text, p_cents bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  attempt public.overage_attempts%rowtype;
  remaining bigint;
begin
  -- Same lock order as reserve_overage.
  perform 1 from public.user_billing_profiles where user_id=(select user_id from public.overage_attempts where id=p_attempt) for update;
  select * into strict attempt from public.overage_attempts where id=p_attempt for update;
  if p_invoice is null or attempt.invoice_id is distinct from p_invoice or attempt.customer_id is distinct from p_customer
      or attempt.amount_micros is distinct from p_cents*10000 then raise exception 'Settlement mismatch'; end if;
  if attempt.settled_at is not null then return false; end if;
  update public.user_billing_profiles set pending_overage_micros=pending_overage_micros-attempt.amount_micros, overage_last_billed_at=now()
    where user_id=attempt.user_id and stripe_customer_id=p_customer and pending_overage_micros>=attempt.amount_micros
    returning pending_overage_micros into strict remaining;
  insert into public.billing_ledger(user_id,entry_type,amount_micros,pending_overage_after_micros,stripe_invoice_id,metadata)
    values (attempt.user_id,'overage_invoice',attempt.amount_micros,remaining,p_invoice,jsonb_build_object('attempt',attempt.id)),
           (attempt.user_id,'overage_payment',-attempt.amount_micros,remaining,null,jsonb_build_object('attempt',attempt.id,'invoice',p_invoice));
  update public.overage_attempts set settled_at=now() where id=attempt.id;
  return true;
end $$;

-- A failed or out-of-order renewal remains visible for retries. Persist only the fields needed to resume.
create function public.apply_paid_renewal(p_event text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  event public.stripe_webhook_events%rowtype;
  profile public.user_billing_profiles%rowtype;
  plan public.billing_plans%rowtype;
  invoice text;
begin
  select * into strict event from public.stripe_webhook_events where event_id=p_event and event_type='invoice.paid' for update;
  if event.processed_at is not null then return false; end if;
  invoice := event.payload->>'id';
  if coalesce(invoice,'')='' or coalesce(event.payload->>'billing_reason','') not in ('subscription_create','subscription_cycle')
     or event.payload->>'status' is distinct from 'paid' then raise exception 'Invalid renewal'; end if;
  select * into strict profile from public.user_billing_profiles where stripe_customer_id=event.payload->>'customer'
    and stripe_subscription_id=event.payload->>'subscription' for update;
  select * into strict plan from public.billing_plans where id=profile.billing_plan_id;
  if not exists(select 1 from public.billing_ledger where stripe_invoice_id=invoice and user_id=profile.user_id and entry_type='included_credit_grant') then
    if exists (select 1 from public.billing_ledger where user_id=profile.user_id and entry_type='included_credit_grant'
      and metadata->>'subscription'=profile.stripe_subscription_id
      and (metadata->>'period_end')::bigint >= (event.payload->>'period_end')::bigint) then
      -- An older invoice must not refill credits in a later cycle.
      update public.stripe_webhook_events set processed_at=now() where event_id=p_event;
      return false;
    end if;
    update public.user_billing_profiles set included_credits_remaining_micros=plan.included_credits_micros where user_id=profile.user_id;
    insert into public.billing_ledger(user_id,entry_type,amount_micros,balance_included_after_micros,pending_overage_after_micros,stripe_invoice_id,metadata)
      values(profile.user_id,'included_credit_grant',plan.included_credits_micros,plan.included_credits_micros,
             profile.pending_overage_micros,invoice,jsonb_build_object('plan_key',plan.plan_key,'subscription',profile.stripe_subscription_id,
             'period_end',event.payload->>'period_end','reason',event.payload->>'billing_reason'));
  end if;
  update public.stripe_webhook_events set processed_at=now() where event_id=p_event;
  return true;
end $$;
revoke all on function public.reserve_overage(uuid,int,bigint), public.settle_overage(uuid,text,text,bigint), public.apply_paid_renewal(text) from public,anon,authenticated;
grant execute on function public.reserve_overage(uuid,int,bigint), public.settle_overage(uuid,text,text,bigint), public.apply_paid_renewal(text) to service_role;
notify pgrst, 'reload schema';
