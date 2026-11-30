-- Referral accounting is independent of subscription entitlements and never transfers money.
create table private.referral_partners (
 id uuid primary key default gen_random_uuid(),
 account_id uuid not null unique references public.accounts(id) on delete restrict,
 owner_user_id uuid not null unique references auth.users(id) on delete restrict,
 name text not null check (char_length(name) between 1 and 120),
 code text not null unique check (code ~ '^[a-z0-9][a-z0-9_-]{2,39}$'),
 rate_bps integer not null check (rate_bps between 0 and 10000),
 is_active boolean not null default true,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table private.referral_signup_attributions (
 user_id uuid primary key references auth.users(id) on delete restrict,
 partner_id uuid not null references private.referral_partners(id) on delete restrict,
 created_at timestamptz not null default now()
);
create table private.referral_accounts (
 account_id uuid primary key references public.accounts(id) on delete restrict,
 user_id uuid not null unique references auth.users(id) on delete restrict,
 partner_id uuid not null references private.referral_partners(id) on delete restrict,
 created_at timestamptz not null default now()
);
create index referral_accounts_partner_idx on private.referral_accounts(partner_id);
create table private.referral_payments (
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null unique,
 account_id uuid not null references private.referral_accounts(account_id) on delete restrict,
 partner_id uuid not null references private.referral_partners(id) on delete restrict,
 amount_kopeks bigint not null check (amount_kopeks between 1 and 1000000000000),
 rate_bps integer not null check (rate_bps between 0 and 10000),
 commission_kopeks bigint not null check (commission_kopeks >= 0),
 paid_on date not null,
 reference text not null unique check (char_length(reference) between 1 and 120),
 created_by uuid not null references auth.users(id) on delete restrict,
 created_at timestamptz not null default now(),
 voided_at timestamptz, voided_by uuid references auth.users(id) on delete restrict,
 void_reason text,
 check ((voided_at is null and voided_by is null and void_reason is null) or
        (voided_at is not null and voided_by is not null and char_length(void_reason) between 3 and 500))
);
create index referral_payments_partner_month_idx on private.referral_payments(partner_id,paid_on);
create table private.referral_settlements (
 id uuid primary key default gen_random_uuid(),
 partner_id uuid not null references private.referral_partners(id) on delete restrict,
 month date not null check (extract(day from month)=1),
 amount_kopeks bigint not null check (amount_kopeks > 0),
 reference text not null check (char_length(reference) between 1 and 120),
 paid_at timestamptz not null default now(),
 paid_by uuid not null references auth.users(id) on delete restrict,
 unique(partner_id,month)
);

alter table private.referral_partners enable row level security;
alter table private.referral_signup_attributions enable row level security;
alter table private.referral_accounts enable row level security;
alter table private.referral_payments enable row level security;
alter table private.referral_settlements enable row level security;
revoke all on private.referral_partners,private.referral_signup_attributions,private.referral_accounts,
 private.referral_payments,private.referral_settlements from public,anon,authenticated;

-- Metadata is only an attribution hint at INSERT, never an authorization source.
-- A later edit of raw_user_meta_data cannot move a customer between partners.
create function private.capture_referral_signup() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.raw_user_meta_data->>'registration_source' = 'self_service' then
  insert into private.referral_signup_attributions(user_id,partner_id)
  select new.id,p.id from private.referral_partners p
  join public.accounts a on a.id=p.account_id
  where p.code=lower(btrim(new.raw_user_meta_data->>'referral_code'))
    and p.is_active and a.status='active'
    and p.owner_user_id<>new.id and a.owner_user_id<>new.id
  on conflict(user_id) do nothing;
 end if;
 return new;
end; $$;
create trigger capture_referral_signup after insert on auth.users
 for each row execute function private.capture_referral_signup();

create function private.attach_referral_account() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into private.referral_accounts(account_id,user_id,partner_id)
 select new.id,new.owner_user_id,s.partner_id
 from private.referral_signup_attributions s
 join private.referral_partners p on p.id=s.partner_id
 where s.user_id=new.owner_user_id and p.owner_user_id<>new.owner_user_id
   and p.account_id<>new.id
 on conflict(user_id) do nothing;
 return new;
end; $$;
create trigger attach_referral_account after insert on public.accounts
 for each row execute function private.attach_referral_account();

create function private.referral_partner_json(p private.referral_partners) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('id',p.id,'accountId',p.account_id,'name',p.name,'code',p.code,
 'rateBps',p.rate_bps,'isActive',p.is_active,'createdAt',p.created_at,
 'accountName',(select name from public.accounts where id=p.account_id),
 'referralCount',(select count(*) from private.referral_accounts where partner_id=p.id));
$$;
create function private.referral_months(p_partner_id uuid default null) returns jsonb
language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
  'partnerId',m.partner_id,'month',m.month,'revenueKopeks',m.revenue,
  'commissionKopeks',m.commission,'paymentCount',m.payment_count,
  'paidAt',s.paid_at,'payoutReference',s.reference) order by m.month desc,m.partner_id),'[]'::jsonb)
 from (
  select partner_id,date_trunc('month',paid_on)::date as month,
   sum(amount_kopeks) as revenue,sum(commission_kopeks) as commission,count(*) as payment_count
  from private.referral_payments
  where voided_at is null and (p_partner_id is null or partner_id=p_partner_id)
  group by partner_id,date_trunc('month',paid_on)::date
 ) m left join private.referral_settlements s on s.partner_id=m.partner_id and s.month=m.month;
$$;

create function public.admin_get_referrals() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform private.require_admin_mfa();
 return jsonb_build_object(
  'partners',coalesce((select jsonb_agg(private.referral_partner_json(p) order by p.created_at desc) from private.referral_partners p),'[]'::jsonb),
  'referrals',coalesce((select jsonb_agg(jsonb_build_object('accountId',r.account_id,'accountName',a.name,
   'partnerId',r.partner_id,'createdAt',r.created_at) order by r.created_at desc)
   from private.referral_accounts r join public.accounts a on a.id=r.account_id),'[]'::jsonb),
  'payments',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'partnerId',p.partner_id,
   'accountId',p.account_id,'accountName',a.name,'amountKopeks',p.amount_kopeks,
   'commissionKopeks',p.commission_kopeks,'rateBps',p.rate_bps,'paidOn',p.paid_on,
   'reference',p.reference,'voidedAt',p.voided_at) order by p.paid_on desc,p.created_at desc)
   from private.referral_payments p join public.accounts a on a.id=p.account_id),'[]'::jsonb),
  'months',private.referral_months());
end; $$;

create function public.get_my_referrals() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare partner private.referral_partners;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select p.* into partner from private.referral_partners p
 join public.accounts a on a.id=p.account_id
 join public.profiles u on u.id=p.owner_user_id
 where p.owner_user_id=auth.uid() and a.owner_user_id=auth.uid() and a.status='active' and u.is_active;
 if not found then return jsonb_build_object('partner',null,'months','[]'::jsonb); end if;
 return jsonb_build_object('partner',private.referral_partner_json(partner),
  'months',private.referral_months(partner.id));
end; $$;

create function public.admin_upsert_referral_partner(p_account_id uuid,p_name text,p_code text,p_rate_bps integer,p_is_active boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare partner private.referral_partners; account_owner uuid;
begin
 perform private.require_admin_mfa();
 if p_name is null or char_length(btrim(p_name)) not between 1 and 120
  or p_code is null or lower(btrim(p_code)) !~ '^[a-z0-9][a-z0-9_-]{2,39}$'
  or p_rate_bps is null or p_rate_bps not between 0 and 10000 or p_is_active is null then
  raise exception 'Invalid partner details' using errcode='22023';
 end if;
 select owner_user_id into account_owner from public.accounts where id=p_account_id and status='active' for update;
 if not found then raise exception 'Active account required' using errcode='22023'; end if;
 select * into partner from private.referral_partners where account_id=p_account_id for update;
 if found and (partner.code<>lower(btrim(p_code)) or partner.owner_user_id<>account_owner) then
  raise exception 'Existing referral identity cannot be changed' using errcode='23514';
 end if;
 insert into private.referral_partners(account_id,owner_user_id,name,code,rate_bps,is_active)
 values(p_account_id,account_owner,btrim(p_name),lower(btrim(p_code)),p_rate_bps,p_is_active)
 on conflict(account_id) do update set name=excluded.name,rate_bps=excluded.rate_bps,
 is_active=excluded.is_active,updated_at=now() returning * into partner;
 perform private.write_admin_audit(p_account_id,'admin.referral.partner.upsert','referral_partners',partner.id::text,
  'Updated referral partner',jsonb_build_object('rateBps',partner.rate_bps,'isActive',partner.is_active));
 return private.referral_partner_json(partner);
end; $$;

create function public.admin_record_referral_payment(p_account_id uuid,p_amount_kopeks bigint,p_paid_on date,p_reference text,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare partner private.referral_partners; payment private.referral_payments; payment_month date;
begin
 perform private.require_admin_mfa();
 if p_account_id is null or p_request_id is null or p_amount_kopeks is null or p_amount_kopeks not between 1 and 1000000000000
  or p_paid_on is null or p_paid_on>(now() at time zone 'Europe/Moscow')::date
  or p_reference is null or char_length(btrim(p_reference)) not between 1 and 120 then
  raise exception 'Invalid payment details' using errcode='22023';
 end if;
 -- Serialize retries before looking up the existing row, then serialize all partner financial mutations.
 perform pg_advisory_xact_lock(hashtextextended('referral-payment:'||p_request_id::text,0));
 select * into payment from private.referral_payments where request_id=p_request_id;
 if found then
  if payment.account_id<>p_account_id or payment.amount_kopeks<>p_amount_kopeks
   or payment.paid_on<>p_paid_on or payment.reference<>btrim(p_reference) then
   raise exception 'Payment request already used with different details' using errcode='23514';
  end if;
  return jsonb_build_object('id',payment.id);
 end if;
 select p.* into partner from private.referral_partners p
 join private.referral_accounts r on r.partner_id=p.id where r.account_id=p_account_id for update of p;
 if not found then raise exception 'Referred account required' using errcode='22023'; end if;
 if p_paid_on < (select (created_at at time zone 'Europe/Moscow')::date from private.referral_accounts where account_id=p_account_id) then
  raise exception 'Payment predates referral registration' using errcode='23514'; end if;
 payment_month:=date_trunc('month',p_paid_on)::date;
 if exists(select 1 from private.referral_settlements where partner_id=partner.id and month=payment_month) then
  raise exception 'Referral month already settled' using errcode='23514';
 end if;
 insert into private.referral_payments(request_id,account_id,partner_id,amount_kopeks,rate_bps,commission_kopeks,paid_on,reference,created_by)
 values(p_request_id,p_account_id,partner.id,p_amount_kopeks,partner.rate_bps,
  floor(p_amount_kopeks::numeric*partner.rate_bps/10000)::bigint,p_paid_on,btrim(p_reference),auth.uid()) returning * into payment;
 perform private.write_admin_audit(p_account_id,'admin.referral.payment.record','referral_payments',payment.id::text,
  'Recorded manual referral payment',jsonb_build_object('partnerId',partner.id,'amountKopeks',p_amount_kopeks));
 return jsonb_build_object('id',payment.id);
end; $$;

create function public.admin_void_referral_payment(p_payment_id uuid,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare payment private.referral_payments;
begin
 perform private.require_admin_mfa();
 if p_reason is null or char_length(btrim(p_reason)) not between 3 and 500 then
  raise exception 'Correction reason required' using errcode='22023'; end if;
 select * into payment from private.referral_payments where id=p_payment_id;
 if not found then raise exception 'Payment not found' using errcode='22023'; end if;
 perform 1 from private.referral_partners where id=payment.partner_id for update;
 select * into payment from private.referral_payments where id=p_payment_id for update;
 if payment.voided_at is not null then return jsonb_build_object('id',payment.id); end if;
 if exists(select 1 from private.referral_settlements where partner_id=payment.partner_id and month=date_trunc('month',payment.paid_on)::date) then
  raise exception 'Referral month already settled' using errcode='23514'; end if;
 update private.referral_payments set voided_at=now(),voided_by=auth.uid(),void_reason=btrim(p_reason) where id=p_payment_id;
 perform private.write_admin_audit(payment.account_id,'admin.referral.payment.void','referral_payments',payment.id::text,
  'Corrected manual referral payment',jsonb_build_object('partnerId',payment.partner_id));
 return jsonb_build_object('id',payment.id);
end; $$;

create function public.admin_settle_referral_month(p_partner_id uuid,p_month date,p_reference text,p_expected_amount_kopeks bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare settlement private.referral_settlements; due bigint;
begin
 perform private.require_admin_mfa();
 if p_expected_amount_kopeks is null or p_expected_amount_kopeks<=0 then
  raise exception 'Expected payout amount required' using errcode='22023'; end if;
 if p_month is null or extract(day from p_month)<>1 or p_month>=date_trunc('month',now() at time zone 'Europe/Moscow')::date
  or p_reference is null or char_length(btrim(p_reference)) not between 1 and 120 then
  raise exception 'Closed month and payout reference required' using errcode='22023'; end if;
 perform 1 from private.referral_partners where id=p_partner_id for update;
 if not found then raise exception 'Partner not found' using errcode='22023'; end if;
 select * into settlement from private.referral_settlements where partner_id=p_partner_id and month=p_month;
 if found then
  if settlement.amount_kopeks<>p_expected_amount_kopeks then
   raise exception 'Referral payout amount changed; refresh and review again' using errcode='23514'; end if;
  if settlement.reference<>btrim(p_reference) then raise exception 'Referral month already settled' using errcode='23514'; end if;
  return jsonb_build_object('id',settlement.id);
 end if;
 select coalesce(sum(commission_kopeks),0) into due from private.referral_payments
 where partner_id=p_partner_id and paid_on>=p_month and paid_on<(p_month+interval '1 month')::date and voided_at is null;
 if due<>p_expected_amount_kopeks then
  raise exception 'Referral payout amount changed; refresh and review again' using errcode='23514'; end if;
 if due<=0 then raise exception 'No commission payable for this month' using errcode='23514'; end if;
 insert into private.referral_settlements(partner_id,month,amount_kopeks,reference,paid_by)
 values(p_partner_id,p_month,due,btrim(p_reference),auth.uid()) returning * into settlement;
 perform private.write_admin_audit(null,'admin.referral.month.settle','referral_settlements',settlement.id::text,
  'Marked monthly referral payout',jsonb_build_object('partnerId',p_partner_id,'month',p_month,'amountKopeks',due));
 return jsonb_build_object('id',settlement.id);
end; $$;

revoke all on function private.capture_referral_signup(),private.attach_referral_account(),
 private.referral_partner_json(private.referral_partners),private.referral_months(uuid) from public,anon,authenticated;
revoke all on function public.admin_get_referrals(),public.get_my_referrals(),
 public.admin_upsert_referral_partner(uuid,text,text,integer,boolean),
 public.admin_record_referral_payment(uuid,bigint,date,text,uuid),public.admin_void_referral_payment(uuid,text),
 public.admin_settle_referral_month(uuid,date,text,bigint) from public,anon,authenticated;
grant execute on function public.admin_get_referrals(),public.get_my_referrals(),
 public.admin_upsert_referral_partner(uuid,text,text,integer,boolean),
 public.admin_record_referral_payment(uuid,bigint,date,text,uuid),public.admin_void_referral_payment(uuid,text),
 public.admin_settle_referral_month(uuid,date,text,bigint) to authenticated;
