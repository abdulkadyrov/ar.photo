begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
select ok(not has_function_privilege('authenticated','public.yookassa_test_record(uuid,uuid,text)','execute'),'partners cannot confirm their own payments');
select ok(not has_function_privilege('anon','public.yookassa_test_record(uuid,uuid,text)','execute'),'anonymous requests cannot grant packages');
do $$
declare a uuid; p uuid; ord uuid; payment uuid:=gen_random_uuid(); before_credits bigint; after_expiry timestamptz;
begin
  insert into auth.users(id,instance_id,aud,role,email,encrypted_password) values
    ('c1400000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','checkout@example.test','');
  insert into public.accounts(name,slug,owner_user_id) values('Checkout fixture','checkout-fixture','c1400000-0000-4000-8000-000000000001') returning id into a;
  select id into strict p from public.subscription_plans where code='gift_monthly_25';
  insert into public.subscriptions(account_id,plan_id,status,expires_at) values(a,p,'active',now()+interval '1 day');
  insert into private.yookassa_test_partners values(a);
  insert into private.yookassa_test_orders(account_id,plan_id) values(a,p) returning id into ord;
  select allowance into strict before_credits from private.photo_credit_wallets where account_id=a;
  perform public.yookassa_test_record(ord,payment,'pending');
  perform public.yookassa_test_record(ord,payment,'canceled');
  if (select allowance from private.photo_credit_wallets where account_id=a) is distinct from before_credits then raise exception 'Canceled payment credited'; end if;
  insert into private.yookassa_test_orders(account_id,plan_id) values(a,p) returning id into ord;
  payment:=gen_random_uuid();
  perform public.yookassa_test_record(ord,payment,'succeeded');
  select expires_at into after_expiry from public.subscriptions where account_id=a;
  perform public.yookassa_test_record(ord,payment,'succeeded');
  if (select allowance from private.photo_credit_wallets where account_id=a) is distinct from before_credits+25
    or after_expiry is distinct from now()+interval '31 days'
    or after_expiry is distinct from (select expires_at from public.subscriptions where account_id=a)
    then raise exception 'Incorrect subscription grant'; end if;
end; $$;
select pass('Success adds 25 credits and 30 days once; cancellation adds nothing');
select * from finish();
rollback;
