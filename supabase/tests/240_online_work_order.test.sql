begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(3);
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
-- Paid works on an existing trial must never be classified as its one free work.
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at)
values ('d42f0000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','trial-purchases@example.test','',now());
set local role authenticated;
select set_config('request.jwt.claim.sub','d42f0000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('test.paid_workspace',public.bootstrap_quick_start_workspace()::text,true);
reset role;
do $$
declare
 workspace jsonb:=current_setting('test.paid_workspace')::jsonb;
 a uuid:=(workspace->>'accountId')::uuid; ord uuid; work public.ar_items;
begin
 update public.subscriptions set status='expired' where account_id=a;
 for n in 1..2 loop
   ord:=gen_random_uuid();
   insert into private.online_work_orders(id,account_id,sandbox,sku,quantity,total) values(ord,a,false,'single',1,20000);
   perform public.online_work_record(ord,gen_random_uuid(),'succeeded',20000,false);
   work:=public.create_ar_item_draft(a,(workspace->>'projectId')::uuid,(workspace->>'groupId')::uuid,'Paid work',null,gen_random_uuid());
   if not private.work_allows_video(a,work.id) or private.subscription_allows_write(a)
      or (select ar_item_id from private.public_demo_trials where account_id=a) is not null then
     raise exception 'Demo and standalone entitlements overlapped'; end if;
 end loop;
end; $$;
select pass('Two independent purchases on an expired demo create exactly two paid works');
select * from finish();
rollback;
