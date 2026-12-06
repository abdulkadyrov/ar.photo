create table private.single_work_offers (
  account_id uuid primary key references public.accounts(id),
  expires_at timestamptz not null,
  claimed_order uuid
);
alter table private.single_work_offers enable row level security;
revoke all on private.single_work_offers from public, anon, authenticated, service_role;

create function public.single_work_price(p_account uuid) returns integer
language sql stable security definer set search_path='' as $$
 select case when private.has_account_role(p_account,array['owner','manager']::public.member_role[])
 and exists(select from private.single_work_offers where account_id=p_account and expires_at>now() and claimed_order is null)
 then 10 else 200 end
$$;
revoke all on function public.single_work_price(uuid) from public,anon;
grant execute on function public.single_work_price(uuid) to authenticated;
create function private.apply_single_work_offer() returns trigger language plpgsql set search_path='' as $$
begin
 update private.single_work_offers set claimed_order=new.id
 where account_id=new.account_id and expires_at>now() and claimed_order is null;
 if found then new.total:=1000; end if;
 return new;
end;
$$;
create trigger apply_single_work_offer before insert on private.online_work_orders
for each row when (new.sku='single' and new.quantity=1 and not new.sandbox)
execute function private.apply_single_work_offer();
