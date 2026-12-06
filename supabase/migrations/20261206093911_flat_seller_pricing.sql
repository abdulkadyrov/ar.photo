insert into public.subscription_plans(code,name,product_kind,ar_item_limit,price_kopecks,duration_days,storage_limit_bytes,project_limit,group_limit,video_duration_limit_seconds,max_video_size_bytes,team_limit)
select v.code,v.name,v.kind,v.qty,v.price,v.days,t.storage_limit_bytes,t.project_limit,t.group_limit,t.video_duration_limit_seconds,t.max_video_size_bytes,t.team_limit
from public.subscription_plans t cross join (values
 ('gift_monthly_25','Подписка на 25 фото','subscription',25,250000,30),
 ('gift_extra_photo','Дополнительные фото','addon',1,10000,0)
) v(code,name,kind,qty,price,days) where t.code='trial';

create or replace function public.gift_request_package(p_account_id uuid,p_plan_id uuid,p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare product public.subscription_plans;
begin
  if not private.has_account_role(p_account_id,array['owner','manager']::public.member_role[]) then
    raise exception 'Account manager required' using errcode='42501';
  end if;
  select * into strict product from public.subscription_plans where id=p_plan_id and code='gift_monthly_25' and is_active and price_kopecks>0 and ar_item_limit>0 for share;
  insert into private.gift_package_requests(id,account_id,plan_id,plan_snapshot)
    values(p_id,p_account_id,p_plan_id,to_jsonb(product)) on conflict do nothing;
end; $$;

create or replace function public.gift_request_volume(p_account_id uuid,p_quantity integer,p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare product public.subscription_plans;
begin
 if not private.has_account_role(p_account_id,array['owner','manager']::public.member_role[]) then raise exception 'Account manager required' using errcode='42501'; end if;
 if p_quantity is null or p_quantity<1 then raise exception 'Invalid quantity'; end if;
 select * into strict product from public.subscription_plans where code='gift_extra_photo' and is_active for share;
 insert into private.gift_package_requests(id,account_id,plan_id,plan_snapshot)
 values(p_id,p_account_id,product.id,to_jsonb(product)||jsonb_build_object('ar_item_limit',p_quantity,'price_kopecks',product.price_kopecks::bigint*p_quantity,'volume_order',true)) on conflict do nothing;
end; $$;
create or replace function public.gift_review_request(p_id uuid,p_paid boolean) returns void
language plpgsql security definer set search_path='' as $$
declare req private.gift_package_requests; product public.subscription_plans;
begin
  perform private.require_admin_mfa();
  select * into strict req from private.gift_package_requests where id=p_id for update;
  if req.state <> 'pending' then return; end if;
  if p_paid then
    select * into strict product from public.subscription_plans where id=req.plan_id and is_active for share;
    if product.code in ('gift_volume','gift_extra_photo') and req.plan_snapshot->>'volume_order'='true' then
      update private.photo_credit_wallets set allowance=allowance+(req.plan_snapshot->>'ar_item_limit')::bigint where account_id=req.account_id;
      if not found then raise exception 'Missing credit wallet'; end if;
      insert into private.package_grants(request_id,account_id,plan_id,product_snapshot) values(req.grant_id,req.account_id,req.plan_id,req.plan_snapshot);
      perform private.write_admin_audit(req.account_id,'admin.package.grant','subscription_plans',req.plan_id::text,'Доплата за оживления подтверждена',req.plan_snapshot);
    else
    if to_jsonb(product) <> req.plan_snapshot then raise exception 'Package changed since request'; end if;
    perform public.admin_apply_package(req.account_id,req.plan_id,req.grant_id,'Ручная оплата подарочного пакета подтверждена');
    end if;
  end if;
  update private.gift_package_requests set state=case when p_paid then 'applied' else 'declined' end where id=p_id;
end; $$;

notify pgrst,'reload schema';
create or replace function private.check_gift_subscription() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.subscriptions s join public.subscription_plans p on p.id=s.plan_id
   where s.account_id=new.account_id and p.code in ('gift_workshop','gift_showcase','gift_network','gift_monthly_25')
   and (s.status <> 'active' or s.expires_at is null or s.expires_at <= statement_timestamp())) then
   raise exception 'Для создания нужна действующая подписка' using errcode='23514';
 end if;
 return new;
end; $$;
revoke all on function private.check_gift_subscription() from public,anon,authenticated;
