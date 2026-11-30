begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at)
select ('e1000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 '00000000-0000-0000-0000-000000000000','authenticated','authenticated',
 'referral-test-'||n||'@example.test','',now() from generate_series(1,3) n;
update public.profiles set role='superadmin' where id='e1000000-0000-4000-8000-000000000001';
insert into public.accounts(id,name,slug,owner_user_id) values
 ('e2000000-0000-4000-8000-000000000002','Referral partner','referral-test-partner','e1000000-0000-4000-8000-000000000002'),
 ('e2000000-0000-4000-8000-000000000003','Unrelated owner','referral-test-outsider','e1000000-0000-4000-8000-000000000003');
update private.system_settings set value='true'::jsonb where key='admin_mfa_required';
select ok(not has_table_privilege('authenticated','private.referral_partners','SELECT'),'raw partner records are private');
select ok(not has_table_privilege('authenticated','private.referral_payments','INSERT'),'browser cannot forge a payment');
select ok(not has_table_privilege('authenticated','private.referral_settlements','UPDATE'),'browser cannot rewrite a payout');
select ok(not has_function_privilege('anon','public.admin_get_referrals()','EXECUTE'),'anonymous cannot call admin report');
select ok(not has_function_privilege('anon','public.get_my_referrals()','EXECUTE'),'anonymous cannot inspect partner report');
select ok(not has_function_privilege('authenticated','private.capture_referral_signup()','EXECUTE'),'capture trigger is not callable by browser');
select is((select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='private' and c.relname in ('referral_partners','referral_signup_attributions','referral_accounts','referral_payments','referral_settlements') and c.relrowsecurity),5::bigint,'all referral tables have defense-in-depth RLS');

set local role authenticated;
select set_config('request.jwt.claim.sub','e1000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"e1000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}',true);
select throws_ok($$select public.admin_get_referrals()$$,'42501','MFA verification required','admin reads require MFA');
select throws_ok($$select public.admin_upsert_referral_partner('e2000000-0000-4000-8000-000000000002','Blogger','blogger-test',1500,true)$$,'42501','MFA verification required','admin writes require MFA');
select set_config('request.jwt.claims','{"sub":"e1000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}',true);
select set_config('test.referral.partner',public.admin_upsert_referral_partner('e2000000-0000-4000-8000-000000000002','Blogger','BLOGGER-test',1500,true)->>'id',true);
select is((public.admin_get_referrals()->'partners'->0->>'code'),'blogger-test','code normalized for stable links');
select throws_ok($$select public.admin_upsert_referral_partner('e2000000-0000-4000-8000-000000000002','Blogger','changed-link',1500,true)$$,'23514','Existing referral identity cannot be changed','editing preserves published referral link');
select set_config('request.jwt.claim.sub','e1000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"e1000000-0000-4000-8000-000000000003","role":"authenticated","aal":"aal2"}',true);
select throws_ok($$select public.admin_get_referrals()$$,'42501','Superadmin access required','customer cannot read admin report');
select throws_ok($$select public.admin_record_referral_payment('e2000000-0000-4000-8000-000000000003',10000,current_date,'fake','e3000000-0000-4000-8000-000000000001')$$,'42501','Superadmin access required','customer cannot record payment');
select is(public.get_my_referrals()->'partner','null'::jsonb,'unrelated owner sees no partner details');
reset role;

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,raw_user_meta_data)
values ('e1000000-0000-4000-8000-000000000004','00000000-0000-0000-0000-000000000000','authenticated','authenticated','referred@example.test','',now(),'{"registration_source":"self_service","referral_code":"BLOGGER-TEST"}'),
 ('e1000000-0000-4000-8000-000000000005','00000000-0000-0000-0000-000000000000','authenticated','authenticated','invalid-referral@example.test','',now(),'{"registration_source":"self_service","referral_code":"missing-code"}');
select is((select count(*) from private.referral_signup_attributions where user_id='e1000000-0000-4000-8000-000000000004'),1::bigint,'valid first signup captures referral');
update auth.users set raw_user_meta_data='{"registration_source":"self_service","referral_code":"blogger-test"}' where id in ('e1000000-0000-4000-8000-000000000003','e1000000-0000-4000-8000-000000000005','e1000000-0000-4000-8000-000000000002');
select is((select count(*) from private.referral_signup_attributions where user_id in ('e1000000-0000-4000-8000-000000000003','e1000000-0000-4000-8000-000000000005','e1000000-0000-4000-8000-000000000002')),0::bigint,'metadata edits cannot retroactively refer existing users or self-refer');
update auth.users set raw_user_meta_data='{"referral_code":"missing-code"}' where id='e1000000-0000-4000-8000-000000000004';
insert into public.accounts(id,name,slug,owner_user_id,status,closed_at) values
 ('e2000000-0000-4000-8000-000000000004','Referred customer','referral-test-customer','e1000000-0000-4000-8000-000000000004','active',null),
 ('e2000000-0000-4000-8000-000000000005','Second workspace','referral-test-second','e1000000-0000-4000-8000-000000000004','closed',now());
select is((select partner_id::text from private.referral_accounts where account_id='e2000000-0000-4000-8000-000000000004'),current_setting('test.referral.partner'),'attribution survives subsequent metadata edits');
select is((select count(*) from private.referral_accounts where user_id='e1000000-0000-4000-8000-000000000004'),1::bigint,'one user cannot generate duplicate attributed workspaces');
-- Rehearse an actual previous-month signup so closed-month settlement is testable year-round.
update private.referral_accounts set created_at=date_trunc('month',now() at time zone 'Europe/Moscow')-interval '1 month' where account_id='e2000000-0000-4000-8000-000000000004';
select set_config('test.referral.month',(date_trunc('month',now() at time zone 'Europe/Moscow')-interval '1 month')::date::text,true);
set local role authenticated;
select set_config('request.jwt.claim.sub','e1000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"e1000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}',true);
select throws_ok($$select public.admin_record_referral_payment('e2000000-0000-4000-8000-000000000004',10001,(current_setting('test.referral.month')::date-1),'too-early','e3000000-0000-4000-8000-000000000000')$$,'23514','Payment predates referral registration','no commission before signup');
select set_config('test.referral.payment',public.admin_record_referral_payment('e2000000-0000-4000-8000-000000000004',10001,current_setting('test.referral.month')::date,'receipt-one','e3000000-0000-4000-8000-000000000001')->>'id',true);
select is(public.admin_record_referral_payment('e2000000-0000-4000-8000-000000000004',10001,current_setting('test.referral.month')::date,'receipt-one','e3000000-0000-4000-8000-000000000001')->>'id',current_setting('test.referral.payment'),'network retry returns same payment');
select throws_ok($$select public.admin_record_referral_payment('e2000000-0000-4000-8000-000000000004',99999,current_setting('test.referral.month')::date,'receipt-one','e3000000-0000-4000-8000-000000000001')$$,'23514','Payment request already used with different details','idempotency key cannot be reused for another amount');
select throws_ok($$select public.admin_record_referral_payment('e2000000-0000-4000-8000-000000000004',10001,current_setting('test.referral.month')::date,'receipt-one','e3000000-0000-4000-8000-000000000010')$$,'23505',null,'same receipt cannot be recorded again with a new request key');
select throws_ok($$select public.admin_record_referral_payment('e2000000-0000-4000-8000-000000000004',0,current_setting('test.referral.month')::date,'zero','e3000000-0000-4000-8000-000000000011')$$,'22023','Invalid payment details','zero payment is invalid');
select throws_ok($$select public.admin_record_referral_payment('e2000000-0000-4000-8000-000000000004',10000,(now() at time zone 'Europe/Moscow')::date+1,'future','e3000000-0000-4000-8000-000000000012')$$,'22023','Invalid payment details','future payment is invalid');
select throws_ok($$select public.admin_record_referral_payment(null,10001,current_setting('test.referral.month')::date,'receipt-one','e3000000-0000-4000-8000-000000000001')$$,'22023','Invalid payment details','retry still validates account identifier');
select lives_ok($$select public.admin_upsert_referral_partner('e2000000-0000-4000-8000-000000000002','Blogger', 'blogger-test',2000,true)$$,'commission rate can change for future payments');
select set_config('test.referral.void',public.admin_record_referral_payment('e2000000-0000-4000-8000-000000000004',20000,current_setting('test.referral.month')::date,'receipt-void','e3000000-0000-4000-8000-000000000002')->>'id',true);
select lives_ok($$select public.admin_void_referral_payment(current_setting('test.referral.void')::uuid,'Wrong receipt')$$,'unsettled payment can be voided with reason');
select is((public.admin_get_referrals()->'months'->0->>'commissionKopeks')::bigint,1500::bigint,'old rate is frozen and voided amount is excluded; fractional kopeks rounded down');
select throws_ok($$select public.admin_settle_referral_month(current_setting('test.referral.partner')::uuid,date_trunc('month',now() at time zone 'Europe/Moscow')::date,'early payout',1500)$$,'22023','Closed month and payout reference required','current month cannot be settled early');
select set_config('test.referral.concurrent',public.admin_record_referral_payment('e2000000-0000-4000-8000-000000000004',10000,current_setting('test.referral.month')::date,'additional-payment','e3000000-0000-4000-8000-000000000030')->>'id',true);
select throws_ok($$select public.admin_settle_referral_month(current_setting('test.referral.partner')::uuid,current_setting('test.referral.month')::date,'payout-stale',1500)$$,'23514','Referral payout amount changed; refresh and review again','payment added after preview cannot increase marked payout silently');
select lives_ok($$select public.admin_void_referral_payment(current_setting('test.referral.concurrent')::uuid,'Correction after preview')$$,'correction changes current amount under same partner lock');
select throws_ok($$select public.admin_settle_referral_month(current_setting('test.referral.partner')::uuid,current_setting('test.referral.month')::date,'payout-stale',3500)$$,'23514','Referral payout amount changed; refresh and review again','voided payment after preview cannot reduce marked payout silently');
select set_config('test.referral.settlement',public.admin_settle_referral_month(current_setting('test.referral.partner')::uuid,current_setting('test.referral.month')::date,'payout-one',1500)->>'id',true);
select is(public.admin_settle_referral_month(current_setting('test.referral.partner')::uuid,current_setting('test.referral.month')::date,'payout-one',1500)->>'id',current_setting('test.referral.settlement'),'settlement retry cannot double-pay');
select throws_ok($$select public.admin_settle_referral_month(current_setting('test.referral.partner')::uuid,current_setting('test.referral.month')::date,'payout-one',3500)$$,'23514','Referral payout amount changed; refresh and review again','settlement retry verifies original amount as well as reference');
select throws_ok($$select public.admin_record_referral_payment('e2000000-0000-4000-8000-000000000004',20000,current_setting('test.referral.month')::date,'late-entry','e3000000-0000-4000-8000-000000000003')$$,'23514','Referral month already settled','late entries cannot silently change a settled amount');
select throws_ok($$select public.admin_void_referral_payment(current_setting('test.referral.payment')::uuid,'Change after payment')$$,'23514','Referral month already settled','paid commission cannot be removed');
select set_config('request.jwt.claim.sub','e1000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"e1000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal1"}',true);
select is((public.get_my_referrals()->'partner'->>'referralCount')::integer,1,'partner sees own referral count without admin role');
select is((public.get_my_referrals()->'months'->0->>'commissionKopeks')::bigint,1500::bigint,'partner sees real aggregate commission');
select ok(not (public.get_my_referrals() ? 'referrals') and not (public.get_my_referrals() ? 'payments'),'partner does not receive referred customer identities or receipts');
reset role;
select is((select count(*) from private.admin_audit_logs where entity_id=current_setting('test.referral.payment') and action='admin.referral.payment.record'),1::bigint,'idempotent payment creates one audit record');
select is((select count(*) from private.admin_audit_logs where entity_id=current_setting('test.referral.settlement') and action='admin.referral.month.settle'),1::bigint,'idempotent payout creates one audit record');
select set_config('request.jwt.claim.sub','e1000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"e1000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}',true);
select lives_ok($$select public.admin_upsert_referral_partner('e2000000-0000-4000-8000-000000000002','Blogger','blogger-test',2000,false)$$,'partner can be paused without deleting existing attribution');
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,raw_user_meta_data)
values ('e1000000-0000-4000-8000-000000000006','00000000-0000-0000-0000-000000000000','authenticated','authenticated','paused-referral@example.test','',now(),'{"registration_source":"self_service","referral_code":"blogger-test"}');
select is((select count(*) from private.referral_signup_attributions where user_id='e1000000-0000-4000-8000-000000000006'),0::bigint,'paused link does not attribute new signups');
select is((select count(*) from private.referral_accounts where partner_id=current_setting('test.referral.partner')::uuid),1::bigint,'pausing preserves prior referrals');
select lives_ok($$select public.admin_record_referral_payment('e2000000-0000-4000-8000-000000000004',10000,(now() at time zone 'Europe/Moscow')::date,'existing-customer-after-pause','e3000000-0000-4000-8000-000000000020')$$,'paused partner still receives accounting for existing referred customers');
update auth.users set raw_user_meta_data=jsonb_build_object('whatsapp_phone','+79000000000')
where id='e1000000-0000-4000-8000-000000000002';
select is(public.admin_get_referrals()->'partners'->0->>'whatsappPhone','+79000000000','partner uses the number supplied during account setup');
select throws_ok($$select public.admin_save_referral_partner('e2000000-0000-4000-8000-000000000002','Blogger','blogger-test',2000,false,'123')$$,'22023','Invalid WhatsApp phone','reject noninternational contacts');
select is(public.admin_save_referral_partner('e2000000-0000-4000-8000-000000000002','Blogger','blogger-test',2000,false,'+79000000001')->>'whatsappPhone','+79000000001','admin can update an existing partner contact');
select ok(not has_function_privilege('anon','public.admin_save_referral_partner(uuid,text,text,integer,boolean,text)','execute'),'anonymous cannot set a partner contact');
select * from finish();
rollback;
