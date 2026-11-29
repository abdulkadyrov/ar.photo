begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

select ok(not has_table_privilege('authenticated', 'private.public_demo_trials', 'UPDATE'), 'browser cannot rewrite trial clock');
select ok(not has_function_privilege('anon', 'public.get_account_demo_status(uuid)', 'EXECUTE'), 'trial owner status requires authentication');
select ok(not has_function_privilege('authenticated', 'public.get_public_demo_metadata(text)', 'EXECUTE'), 'public demo metadata is resolved only by the trusted endpoint');
select ok(has_function_privilege('service_role', 'public.get_public_demo_metadata(text)', 'EXECUTE'), 'trusted endpoint can resolve demo metadata');
select is((select ar_item_limit from public.subscription_plans where code='demo_72h'), 1, 'new demo plan grants one creation');
select is((select ar_item_limit from public.subscription_plans where code='trial'), 100, 'historical trial plan is not rewritten');

insert into auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at)
values ('d1000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'public-demo-owner@example.test', '', now()),
 ('d1000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'public-demo-outsider@example.test', '', now());
set local role authenticated;
select set_config('request.jwt.claim.sub', 'd1000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('test.demo_workspace', public.bootstrap_quick_start_workspace()::text, true);
select set_config('test.demo_account', current_setting('test.demo_workspace')::jsonb ->> 'accountId', true);
select set_config('test.demo_project', current_setting('test.demo_workspace')::jsonb ->> 'projectId', true);
select set_config('test.demo_group', current_setting('test.demo_workspace')::jsonb ->> 'groupId', true);
select is((public.get_account_demo_status(current_setting('test.demo_account')::uuid)->>'eligible')::boolean, true, 'new owner is eligible');
select is(public.get_account_demo_status(current_setting('test.demo_account')::uuid)->>'readyAt', null, 'registration does not start the clock');
select lives_ok($$select public.bootstrap_self_service_account()$$, 'bootstrap retry returns the same account');
select set_config('test.demo_item', (public.create_ar_item_draft(
 current_setting('test.demo_account')::uuid,current_setting('test.demo_project')::uuid,current_setting('test.demo_group')::uuid,
 'My demo',null,'d2000000-0000-4000-8000-000000000001')).id::text, true);
select is((public.create_ar_item_draft(
 current_setting('test.demo_account')::uuid,current_setting('test.demo_project')::uuid,current_setting('test.demo_group')::uuid,
 'My demo',null,'d2000000-0000-4000-8000-000000000001')).id::text,current_setting('test.demo_item'), 'retry uses same work without a second credit');
select throws_ok($$select public.create_ar_item_draft(
 current_setting('test.demo_account')::uuid,current_setting('test.demo_project')::uuid,current_setting('test.demo_group')::uuid,
 'Second demo',null,'d2000000-0000-4000-8000-000000000002')$$, '23514', 'AR item limit reached', 'second creation is rejected');
select throws_ok($$update public.ar_items set expires_at=null where id=current_setting('test.demo_item')::uuid$$,
 '42501', 'permission denied for table ar_items', 'browser cannot clear the expiry');
select is(public.get_account_demo_status(current_setting('test.demo_account')::uuid)->>'readyAt', null, 'draft upload time does not consume the 72 hours');
select set_config('request.jwt.claim.sub','d1000000-0000-4000-8000-000000000002',true);
select throws_ok($$select public.get_account_demo_status(current_setting('test.demo_account')::uuid)$$,
 '42501','Account access required','another user cannot inspect the trial');
reset role;
select set_config('request.jwt.claim.sub','',true);

-- Successful processing, normally performed by the existing service worker.
update public.ar_items set status='ready' where id=current_setting('test.demo_item')::uuid;
select set_config('test.demo_ready', (select ready_at::text from private.public_demo_trials where account_id=current_setting('test.demo_account')::uuid), true);
select is((select expires_at-ready_at from private.public_demo_trials where account_id=current_setting('test.demo_account')::uuid),
 interval '72 hours', 'clock starts with exactly 72 hours on first ready');
select is((select expires_at from public.subscriptions where account_id=current_setting('test.demo_account')::uuid),
 (select expires_at from private.public_demo_trials where account_id=current_setting('test.demo_account')::uuid), 'subscription uses the same deadline without grace extension');
update public.ar_items set status='processing' where id=current_setting('test.demo_item')::uuid;
update public.ar_items set status='ready', expires_at=now()+interval '100 days' where id=current_setting('test.demo_item')::uuid;
select is((select ready_at::text from private.public_demo_trials where account_id=current_setting('test.demo_account')::uuid),
 current_setting('test.demo_ready'), 'reprocessing never restarts the trial clock');
select is((select expires_at from public.ar_items where id=current_setting('test.demo_item')::uuid),
 (select expires_at from private.public_demo_trials where account_id=current_setting('test.demo_account')::uuid), 'server clamps requested expiry to private deadline');

insert into public.media_assets(id,account_id,project_id,group_id,ar_item_id,kind,storage_bucket,storage_path,
 original_file_name,mime_type,size_bytes,sha256,created_by)
values ('d3000000-0000-4000-8000-000000000001',current_setting('test.demo_account')::uuid,
 current_setting('test.demo_project')::uuid,current_setting('test.demo_group')::uuid,current_setting('test.demo_item')::uuid,
 'video','videos-private','demo-test/video.mp4','demo.mp4','video/mp4',4096,repeat('a',64),'d1000000-0000-4000-8000-000000000001');
update public.ar_items set status='published',visibility='public',published_at=now(),tracking_status='ready',
 tracking_dataset_path='demo-test/target.mind',video_thumbnail_path='demo-test/poster.webp',marker_width=600,marker_height=900,
 video_asset_id='d3000000-0000-4000-8000-000000000001'
where id=current_setting('test.demo_item')::uuid;
select set_config('test.demo_slug',(select public_slug from public.ar_items where id=current_setting('test.demo_item')::uuid),true);
select is((select count(*) from public.get_public_ar_manifest_source(current_setting('test.demo_slug'))),1::bigint,'unexpired ready demo resolves a playback source');
select is((public.get_public_demo_metadata(current_setting('test.demo_slug'))->>'isDemo')::boolean,true,'manifest receives mandatory demo branding metadata');
select is(public.get_public_demo_metadata(repeat('f',36)),'{}'::jsonb,'unknown link reveals no trial metadata');

-- Simulate time passage; even a manually extended subscription cannot bypass trial expiry.
update private.public_demo_trials set ready_at=now()-interval '73 hours',expires_at=now()-interval '1 hour'
where account_id=current_setting('test.demo_account')::uuid;
update public.subscriptions set expires_at=now()+interval '10 days',grace_period_ends_at=now()+interval '20 days'
where account_id=current_setting('test.demo_account')::uuid;
select is((select count(*) from public.get_public_ar_manifest_source(current_setting('test.demo_slug'))),0::bigint,'expired private clock denies playback despite a longer subscription');
select is((public.get_public_demo_metadata(current_setting('test.demo_slug'))->>'expired')::boolean,true,'expired public link can return 410 instead of a generic missing error');
update public.ar_items set expires_at=null where id=current_setting('test.demo_item')::uuid;
select is((select expires_at from public.ar_items where id=current_setting('test.demo_item')::uuid),
 (select expires_at from private.public_demo_trials where account_id=current_setting('test.demo_account')::uuid),'even maintenance updates cannot accidentally clear demo expiry');

insert into public.subscription_plans(id,code,name,ar_item_limit,duration_days,price_kopecks)
values('d4000000-0000-4000-8000-000000000001','demo_test_paid','Paid test',10,30,10000);
-- This update is the same trusted boundary used by admin_apply_package; browsers have no UPDATE grant.
update public.subscriptions set plan_id='d4000000-0000-4000-8000-000000000001',status='active',expires_at=now()+interval '30 days',
 grace_period_ends_at=null
where account_id=current_setting('test.demo_account')::uuid;
select is((select public_slug from public.ar_items where id=current_setting('test.demo_item')::uuid),current_setting('test.demo_slug'),'upgrade preserves the printed QR slug');
select is((select expires_at from public.ar_items where id=current_setting('test.demo_item')::uuid),null,'upgrade removes the enforced trial deadline');
select is((public.get_public_demo_metadata(current_setting('test.demo_slug'))->>'isDemo')::boolean,false,'upgrade removes demo branding metadata');
select is((select count(*) from public.get_public_ar_manifest_source(current_setting('test.demo_slug'))),1::bigint,'same expired QR resumes playback after upgrade');

-- A second owner's deletion cannot be used to obtain another free work.
set local role authenticated;
select set_config('request.jwt.claim.sub','d1000000-0000-4000-8000-000000000002',true);
select set_config('test.deleted_demo_workspace',public.bootstrap_quick_start_workspace()::text,true);
select set_config('test.deleted_demo_account',current_setting('test.deleted_demo_workspace')::jsonb->>'accountId',true);
select set_config('test.deleted_demo_item',(public.create_ar_item_draft(
 current_setting('test.deleted_demo_account')::uuid,(current_setting('test.deleted_demo_workspace')::jsonb->>'projectId')::uuid,
 (current_setting('test.deleted_demo_workspace')::jsonb->>'groupId')::uuid,'Deleted demo',null,'d2000000-0000-4000-8000-000000000003')).id::text,true);
reset role;
select set_config('request.jwt.claim.sub','',true);
delete from public.ar_items where id=current_setting('test.deleted_demo_item')::uuid;
select is((select ar_item_id::text from private.public_demo_trials where account_id=current_setting('test.deleted_demo_account')::uuid),current_setting('test.deleted_demo_item'),'deletion retains the consumed demo ID');
set local role authenticated;
select set_config('request.jwt.claim.sub','d1000000-0000-4000-8000-000000000002',true);
select throws_ok($$select public.create_ar_item_draft(
 current_setting('test.deleted_demo_account')::uuid,(current_setting('test.deleted_demo_workspace')::jsonb->>'projectId')::uuid,
 (current_setting('test.deleted_demo_workspace')::jsonb->>'groupId')::uuid,'Replacement demo',null,'d2000000-0000-4000-8000-000000000004')$$,
 '23514','Free demo has already been used','hard deletion cannot allocate a replacement demo');
reset role;
select set_config('request.jwt.claim.sub','',true);
update public.accounts set status='closed',closed_at=now() where id=current_setting('test.deleted_demo_account')::uuid;
set local role authenticated;
select set_config('request.jwt.claim.sub','d1000000-0000-4000-8000-000000000002',true);
select throws_ok($$select public.bootstrap_self_service_account()$$,'23514','Free demo has already been allocated','closing account does not reset free eligibility');
select * from finish();
rollback;
