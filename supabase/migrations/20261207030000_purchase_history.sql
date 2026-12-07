create or replace function public.online_work_order(p_account uuid,p_order uuid,p_sku text,p_quantity integer,p_sandbox boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ord private.online_work_orders; total_price bigint;
begin
 if not private.has_account_role(p_account,array['owner','manager']::public.member_role[])
   or not exists(select from public.accounts a join public.subscriptions s on s.account_id=a.id where a.id=p_account and a.status='active' and s.status<>'suspended')
   or p_sandbox is distinct from exists(select from private.yookassa_test_partners where account_id=p_account)
 then raise insufficient_privilege; end if;
 if p_sku not in ('single','extra','monthly') or p_quantity not between 1 and 999999 or (p_sku in ('monthly','single') and p_quantity<>1) then raise exception 'Invalid product'; end if;
 total_price:=case p_sku when 'single' then 20000 when 'monthly' then 250000 else (case when p_quantity>=100 then 9000 when p_quantity>=50 then 10000 when p_quantity>=20 then 11000 when p_quantity>=10 then 12000 else 13000 end)::bigint*p_quantity end;
 select * into ord from private.online_work_orders where id=p_order;
 if not found then
   if p_sku='extra' and not exists(select from public.subscriptions s join public.subscription_plans p on p.id=s.plan_id where s.account_id=p_account and s.status='active' and s.expires_at>now() and p.code in ('gift_monthly_25','gift_network','gift_showcase','gift_workshop')) then
     raise exception 'Active partner subscription required'; end if;
   insert into private.online_work_orders(id,account_id,sandbox,sku,quantity,total)
   values(p_order,p_account,p_sandbox,p_sku,p_quantity,total_price) on conflict do nothing;
   select * into strict ord from private.online_work_orders where id=p_order;
 end if;
 if (ord.account_id,ord.sandbox,ord.sku,ord.quantity) is distinct from (p_account,p_sandbox,p_sku,p_quantity) then raise insufficient_privilege; end if;
 return jsonb_build_object('id',ord.id,'payment',ord.payment_id,'state',ord.state,'total',ord.total);
end; $$;

create function public.purchase_history(p_account uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not private.has_account_role(p_account,array['owner','manager']::public.member_role[]) then
   raise insufficient_privilege;
 end if;
 return coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
 select id,created_at,
 case sku when 'monthly' then 'Подписка на 30 дней' when 'single' then 'Разовая работа' else 'Докупка фото' end as title,
 case when sku='monthly' then 25 else quantity end as quantity,total,state,sandbox,'online' as source
 from private.online_work_orders where account_id=p_account
 union all
 select id,created_at,coalesce(plan_snapshot->>'name','Пакет'),
 coalesce((plan_snapshot->>'ar_item_limit')::integer,0),
 coalesce((plan_snapshot->>'price_kopecks')::bigint,0),
 case state when 'applied' then 'succeeded' when 'declined' then 'canceled' else state end,
 false,'manual' from private.gift_package_requests where account_id=p_account
 ) x),'[]'::jsonb);
end;
$$;
revoke all on function public.purchase_history(uuid) from public,anon;
grant execute on function public.purchase_history(uuid) to authenticated;
