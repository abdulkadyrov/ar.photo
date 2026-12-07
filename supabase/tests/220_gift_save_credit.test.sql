begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(1);
insert into auth.users(id,instance_id,aud,role,email,encrypted_password)
values('c1000000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','credit-admin@example.test','');
update public.profiles set role='superadmin' where id='c1000000-0000-4000-8000-000000000001';
insert into public.subscription_plans(id,code,name,ar_item_limit,duration_days,price_kopecks)
values('c0000000-0000-4000-8000-000000000001','credit_test','Credit test',25,30,100000);
insert into public.subscription_plans(id,code,name,ar_item_limit,duration_days,price_kopecks,product_kind)
values('c0000000-0000-4000-8000-000000000002','credit_extra','Extra test',3,15,50000,'addon');
insert into public.accounts(id,name,slug,owner_user_id)
values('c2000000-0000-4000-8000-000000000001','Credit QA','credit-qa','c1000000-0000-4000-8000-000000000001');
insert into public.subscriptions(account_id,plan_id,status,expires_at)
values('c2000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','active',now()+interval '30 days');
set local role authenticated;
select set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"c1000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}',true);
do $$
declare a uuid='c2000000-0000-4000-8000-000000000001'; b public.postcard_batches; g uuid; t text; t2 text;
begin
perform public.postcard_create_shop(a,'Именные подарки','',a);
for i in 1..2 loop
b:=public.gift_create_product_batch(a,'milka-gift','Gift test',1,gen_random_uuid(),'Именной подарок · Kinder');
b:=public.postcard_prepare_batch(a,b.id);
select public_token into strict t2 from public.postcard_cards where batch_id=b.id;
if b.group_id is null or (i=2 and (b.group_id<>g or t2=t)) then raise exception 'gift groups or tokens invalid'; end if;
g:=b.group_id; t:=t2;
end loop; end; $$;

reset role;
do $$
declare a uuid='c2000000-0000-4000-8000-000000000001'; u uuid='c1000000-0000-4000-8000-000000000001'; b public.postcard_batches; c public.postcard_cards; n integer := 0; marker uuid; upload_id uuid := gen_random_uuid(); rect jsonb := '{"x":0.2,"y":0.1,"width":0.6,"height":0.7}'; response jsonb; debit bigint;
begin
select spent into debit from private.photo_credit_wallets where account_id=a;
for b in select * from public.postcard_batches where account_id=a loop
  select * into strict c from public.postcard_cards where batch_id=b.id;
  perform public.postcard_move_cards(a,'assign',a,array[c.id],c.id);
  insert into public.media_assets(id,account_id,project_id,group_id,kind,storage_bucket,storage_path,original_file_name,mime_type,size_bytes,sha256,version,metadata,created_by)
    values(gen_random_uuid(),a,b.project_id,b.group_id,'marker','markers-private','gift-qa/'||b.id::text,'gift.png','image/png',2048,repeat('b',64),1,jsonb_build_object('width',case when n=0 then 1800 else 1200 end,'height',case when n=0 then 720 else 1800 end,'exifStripped',true),u) returning id into marker;
  perform public.postcard_attach_print_marker(a,c.id,marker);
  perform public.postcard_attach_print_marker(a,c.id,marker);
  n:=n+1;
  if (select allowance-spent from private.photo_credit_wallets where account_id=a)<>25-n then
    raise exception 'incorrect remaining after gift save or retry'; end if;
  if not exists(select 1 from public.postcard_cards card join public.ar_items item on card.ar_item_id=item.id
    where card.id=c.id and card.activated_at is null and item.marker_asset_id=marker and item.video_asset_id is null
    and item.marker_width=case when n=1 then 1800 else 1200 end and item.marker_height=case when n=1 then 720 else 1800 end)
    then raise exception 'missing draft before activation'; end if;
end loop;
update private.photo_credit_wallets set allowance=spent where account_id=a;
perform set_config('request.jwt.claim.role','service_role',true);
perform set_config('request.jwt.claims','{"role":"service_role"}',true);
if public.postcard_buyer_state(c.public_token,null)->'card'->>'state' is distinct from 'available' then raise exception 'paid gift cannot be claimed'; end if;
if public.postcard_buyer_state(c.public_token,null)->'card'->>'giftFormat' is distinct from 'Kinder' then raise exception 'First scan lost the partner format'; end if;
response:=public.postcard_buyer_claim(c.public_token,'',repeat('2',64));
if response->>'owned' is distinct from 'true' then raise exception 'claim failed %',response->>'error'; end if;
response:=public.postcard_buyer_claim(c.public_token,'',repeat('2',64));
if public.postcard_buyer_claim(c.public_token,'',repeat('3',64))->>'error' is distinct from 'invalid_card' then
 raise exception 'second device reclaimed an activated gift'; end if;
response:=public.postcard_buyer_start_upload(c.public_token,repeat('2',64),upload_id,'full',
  jsonb_build_object('name','video.mp4','mimeType','video/mp4','sizeBytes',1000,'width',100,'height',100,'durationSeconds',1,'viewport',rect,'sha256',repeat('a',64)));
if response->>'uploadId' is null then raise exception 'video upload did not start %',response->>'error'; end if;
insert into storage.objects(bucket_id,name,metadata)
 select u.storage_bucket,u.storage_path,jsonb_build_object('size',u.size_bytes,'mimetype',u.mime_type)
 from private.postcard_buyer_uploads x join public.upload_sessions u on u.id=x.session_id where x.id=upload_id;
response:=public.postcard_buyer_complete_upload(c.public_token,repeat('2',64),upload_id);
if response->'card'->'videoViewport' is distinct from rect then raise exception 'Gift frame lost on upload'; end if;
if (select spent from private.photo_credit_wallets where account_id=a) is distinct from debit+2 then raise exception 'bad debit'; end if;
end; $$;
select pass('Saving a gift spends one credit; a retry and a buyer claim at zero remaining reuse the paid draft');
select * from finish();
rollback;
