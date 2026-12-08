begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(6);
select ok(not has_function_privilege('anon','public.postcard_buyer_claim_from_network(text,text,text,text)','execute'), 'anonymous clients cannot supply the network bucket');
select ok(not has_function_privilege('authenticated','public.postcard_buyer_claim_from_network(text,text,text,text)','execute'), 'authenticated browsers cannot supply the network bucket');

select set_config('request.jwt.claims','{"role":"service_role"}',true);
select is(public.postcard_buyer_claim_from_network(repeat('0',32), '', repeat('1',64), 'ip:'||repeat('a',64))->>'error','invalid_card','an invalid claim is recorded');
select is((select request_count from private.public_manifest_rate_limits where bucket_key='ip:'||repeat('a',64)),1,'each invalid claim consumes one attempt');
update private.public_manifest_rate_limits set request_count=10 where bucket_key='ip:'||repeat('a',64);
select is(public.postcard_buyer_claim_from_network(repeat('0',32), '', repeat('1',64), 'ip:'||repeat('a',64))->>'error','rate_limited','the failure limit applies across cards');
update private.public_manifest_rate_limits set window_started_at=now()-interval '11 minutes' where bucket_key='ip:'||repeat('a',64);
select is(public.postcard_buyer_claim_from_network(repeat('0',32), '', repeat('1',64), 'ip:'||repeat('a',64))->>'error','invalid_card','the failure window expires');
select * from finish();
rollback;
