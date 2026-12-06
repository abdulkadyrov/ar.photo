create table private.gift_package_requests (
  id uuid primary key,
  grant_id uuid not null default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  plan_id uuid not null references public.subscription_plans(id),
  plan_snapshot jsonb not null,
  state text not null default 'pending' check (state in ('pending','applied','declined')),
  created_at timestamptz not null default now()
);
create unique index gift_package_one_pending on private.gift_package_requests(account_id) where state='pending';
alter table private.gift_package_requests enable row level security;
revoke all on private.gift_package_requests from public, anon, authenticated;

create function public.gift_request_package(p_account_id uuid,p_plan_id uuid,p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare product public.subscription_plans;
begin
  if not private.has_account_role(p_account_id,array['owner','manager']::public.member_role[]) then
    raise exception 'Account manager required' using errcode='42501';
  end if;
  select * into strict product from public.subscription_plans where id=p_plan_id and is_active and price_kopecks>0 and ar_item_limit>0 for share;
  insert into private.gift_package_requests(id,account_id,plan_id,plan_snapshot)
    values(p_id,p_account_id,p_plan_id,to_jsonb(product)) on conflict do nothing;
end; $$;

create function public.gift_list_requests(p_account_id uuid default null)
returns table(id uuid, account_name text, plan_name text, credits integer, price bigint, state text)
language plpgsql stable security definer set search_path='' as $$
begin
  if p_account_id is null then perform private.require_admin_mfa();
  elsif not private.has_account_role(p_account_id,array['owner','manager']::public.member_role[]) then
    raise exception 'Account manager required' using errcode='42501';
  end if;
  return query select r.id,a.name,r.plan_snapshot->>'name',(r.plan_snapshot->>'ar_item_limit')::int,
    (r.plan_snapshot->>'price_kopecks')::bigint,r.state
    from private.gift_package_requests r join public.accounts a on a.id=r.account_id
    where (p_account_id is null and r.state='pending') or r.account_id=p_account_id
    order by case when p_account_id is null then r.created_at end asc, r.created_at desc limit 100;
end; $$;

create function public.gift_review_request(p_id uuid,p_paid boolean) returns void
language plpgsql security definer set search_path='' as $$
declare req private.gift_package_requests; product public.subscription_plans;
begin
  perform private.require_admin_mfa();
  select * into strict req from private.gift_package_requests where id=p_id for update;
  if req.state <> 'pending' then return; end if;
  if p_paid then
    select * into strict product from public.subscription_plans where id=req.plan_id and is_active for share;
    if to_jsonb(product) <> req.plan_snapshot then raise exception 'Package changed since request'; end if;
    perform public.admin_apply_package(req.account_id,req.plan_id,req.grant_id,'Ручная оплата подарочного пакета подтверждена');
  end if;
  update private.gift_package_requests set state=case when p_paid then 'applied' else 'declined' end where id=p_id;
end; $$;

revoke all on function public.gift_request_package(uuid,uuid,uuid), public.gift_list_requests(uuid), public.gift_review_request(uuid,boolean) from public,anon;
grant execute on function public.gift_request_package(uuid,uuid,uuid), public.gift_list_requests(uuid), public.gift_review_request(uuid,boolean) to authenticated;
notify pgrst,'reload schema';
