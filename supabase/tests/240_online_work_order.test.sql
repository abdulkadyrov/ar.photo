begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(2);
select ok(not has_function_privilege('authenticated','public.online_work_record(uuid,uuid,text,bigint,boolean)','execute'),'only the server can confirm a payment');
do $$
declare
 partner uuid:=gen_random_uuid(); account uuid; plan uuid; ord uuid:=gen_random_uuid(); payment uuid:=gen_random_uuid();
 before_allowance bigint; rejected boolean:=false;
begin
 insert into auth.users(id,instance_id,aud,role,email,encrypted_password) values(partner,'00000000-0000-0000-0000-000000000000','authenticated','authenticated','single-work@example.test','');
 insert into public.accounts(name,slug,owner_user_id) values('Single work','single-work-fixture',partner) returning id into account;
 select id into strict plan from public.subscription_plans where code='gift_monthly_25';
 insert into public.subscriptions(account_id,plan_id,status) values(account,plan,'expired');
 select allowance into before_allowance from private.photo_credit_wallets where account_id=account;
 insert into private.online_work_orders(id,account_id,sandbox,sku,quantity,total) values(ord,account,false,'single',1,20000);
 begin
  perform public.online_work_record(ord,payment,'succeeded',20000,true);
 exception when raise_exception then rejected:=true;
 end;
 if not rejected then raise exception 'Sandbox payment accepted for live order'; end if;
 rejected:=false;
 begin
  perform public.online_work_record(ord,payment,'succeeded',10000,false);
 exception when raise_exception then rejected:=true;
 end;
 if not rejected then raise exception 'Incorrect payment amount accepted'; end if;
 perform public.online_work_record(ord,payment,'pending',20000,false);
 if private.single_access(account) then raise exception 'Unpaid work usable'; end if;
 perform public.online_work_record(ord,payment,'succeeded',20000,false);
 perform public.online_work_record(ord,payment,'succeeded',20000,false);
 if not private.single_access(account) or private.subscription_is_current(account)
 or private.effective_limit(account,'ar_item_limit')<>1
 or (select allowance from private.photo_credit_wallets where account_id=account) is distinct from before_allowance
 then raise exception 'Wrong standalone credit or subscription state'; end if;
end; $$;
select pass('One settled 200 RUB payment unlocks one work while subscription credits remain frozen');
select * from finish();
rollback;
