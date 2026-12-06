create function private.apply_account_package(p_target_account_id uuid, p_plan_id uuid, p_request_id uuid, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare
  product public.subscription_plans;
  sub public.subscriptions;
  days integer;
  previous private.package_grants;
begin
  perform 1 from private.photo_credit_wallets where account_id=p_target_account_id for update;
  if not found then raise exception 'Account not found' using errcode='23503'; end if;
  select * into previous from private.package_grants where request_id=p_request_id;
  if found then
    if previous.account_id <> p_target_account_id or previous.plan_id <> p_plan_id then
      raise exception 'Idempotency key conflict' using errcode='22023';
    end if;
    return;
  end if;
  select * into strict product from public.subscription_plans where id=p_plan_id and is_active for share;
  select * into strict sub from public.subscriptions where account_id=p_target_account_id for update;
  if exists(select 1 from public.accounts where id=p_target_account_id and status <> 'active') then
    raise exception 'Restore account before granting a package' using errcode='22023';
  end if;
  if sub.status='suspended' then raise exception 'Restore subscription before granting a package' using errcode='22023'; end if;
  if product.product_kind='addon' and product.ar_item_limit>0 and
    (sub.status not in ('active','trial','grace_period') or (sub.expires_at <= now())) and coalesce(product.duration_days,0)=0 then
    raise exception 'Extend subscription before adding photos' using errcode='22023';
  end if;
  update private.photo_credit_wallets set allowance=case
    when product.product_kind='subscription' and product.ar_item_limit is null then null
    when product.product_kind='subscription' and allowance is null then spent+product.ar_item_limit
    when allowance is null then null
    else allowance+coalesce(product.ar_item_limit,0) end
  where account_id=p_target_account_id;
  days:=coalesce(product.duration_days,0);
  update public.subscriptions set
    plan_id=case when product.product_kind='subscription' then product.id else plan_id end,
    status=case when product.product_kind='subscription' or days>0 then 'active'::public.subscription_status else status end,
    expires_at=case
      when product.product_kind='subscription' and product.duration_days is null then null
      when product.product_kind='addon' and sub.expires_at is null and sub.status in ('active','trial') then null
      when days>0 then greatest(coalesce(sub.expires_at,now()),now())+make_interval(days=>days)
      else expires_at end,
    grace_period_ends_at=case when days>0 or product.product_kind='subscription' then null else grace_period_ends_at end
  where account_id=p_target_account_id;
  insert into private.package_grants(request_id,account_id,plan_id,product_snapshot)
  values(p_request_id,p_target_account_id,p_plan_id,to_jsonb(product));
  if p_reason is not null then
    perform private.write_admin_audit(p_target_account_id,'admin.package.grant','subscription_plans',p_plan_id::text,p_reason,
    jsonb_build_object('requestId',p_request_id,'name',product.name,'photoCredits',product.ar_item_limit,'durationDays',product.duration_days,'priceKopecks',product.price_kopecks));
  end if;
end; $$;
revoke all on function private.apply_account_package(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;

create or replace function public.admin_apply_package(p_target_account_id uuid, p_plan_id uuid, p_request_id uuid, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.require_admin_mfa();
  if p_reason is null then raise exception 'Grant reason required'; end if;
  perform private.apply_account_package(p_target_account_id,p_plan_id,p_request_id,p_reason);
end; $$;

create table private.yookassa_test_partners (
  account_id uuid primary key references public.accounts(id) on delete cascade
);
create table private.yookassa_test_orders (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references private.yookassa_test_partners(account_id),
  plan_id uuid not null references public.subscription_plans(id),
  payment_id uuid unique,
  state text not null default 'pending' check(state in ('pending','succeeded','canceled')),
  created_at timestamptz not null default now()
);
create unique index yookassa_test_pending on private.yookassa_test_orders(account_id) where state='pending';
alter table private.yookassa_test_partners enable row level security;
alter table private.yookassa_test_orders enable row level security;
revoke all on private.yookassa_test_partners,private.yookassa_test_orders from public,anon,authenticated,service_role;

create function public.yookassa_test_status(p_account uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select case when private.has_account_role(p_account,array['owner','manager']::public.member_role[])
    and exists(select from private.yookassa_test_partners where account_id=p_account)
    then jsonb_build_object('enabled',true,'order',(select jsonb_build_object('id',id,'state',state,'payment',payment_id)
      from private.yookassa_test_orders where account_id=p_account order by created_at desc limit 1))
    else '{"enabled":false}'::jsonb end;
$$;

create function public.yookassa_test_checkout(p_account uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare ord private.yookassa_test_orders; product uuid;
begin
  if (public.yookassa_test_status(p_account)->>'enabled')::boolean is not true then raise insufficient_privilege; end if;
  select id into strict product from public.subscription_plans where is_active and code='gift_monthly_25'
    and ar_item_limit=25 and duration_days=30 and price_kopecks=250000;
  insert into private.yookassa_test_orders(account_id,plan_id) values(p_account,product)
    on conflict(account_id) where state='pending' do update set account_id=excluded.account_id returning * into ord;
  return jsonb_build_object('id',ord.id,'payment',ord.payment_id);
end; $$;

-- Only the server invokes this after authenticating the payment with the test shop.
create function public.yookassa_test_record(p_order uuid,p_payment uuid,p_state text) returns void
language plpgsql security definer set search_path='' as $$
declare ord private.yookassa_test_orders;
begin
  if p_payment is null or p_state is null or p_state not in ('pending','succeeded','canceled') then raise exception 'Invalid payment'; end if;
  select * into strict ord from private.yookassa_test_orders where id=p_order for update;
  if ord.payment_id is not null and ord.payment_id<>p_payment then raise exception 'Payment mismatch'; end if;
  if ord.state<>'pending' then return; end if;
  if p_state='succeeded' then
    perform 1 from public.subscription_plans where id=ord.plan_id and is_active and code='gift_monthly_25'
      and ar_item_limit=25 and duration_days=30 and price_kopecks=250000 for share;
    if not found then raise exception 'Test package changed'; end if;
    perform private.apply_account_package(ord.account_id,ord.plan_id,ord.id,null);
  end if;
  update private.yookassa_test_orders set state=p_state,payment_id=p_payment where id=p_order;
end; $$;
revoke all on function public.yookassa_test_record(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.yookassa_test_record(uuid,uuid,text) to service_role;
revoke all on function public.yookassa_test_checkout(uuid),public.yookassa_test_status(uuid) from public,anon;
grant execute on function public.yookassa_test_checkout(uuid),public.yookassa_test_status(uuid) to authenticated;
notify pgrst,'reload schema';
