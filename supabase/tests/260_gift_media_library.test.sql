begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(1);
insert into auth.users(id,instance_id,aud,role,email,encrypted_password)
values('75a5764e-e538-4811-b1e2-90da97b409dc','00000000-0000-0000-0000-000000000000','authenticated','authenticated','gift-media-library@example.test','');
select set_config('request.jwt.claim.sub','75a5764e-e538-4811-b1e2-90da97b409dc',true);
select set_config('request.jwt.claims','{"sub":"75a5764e-e538-4811-b1e2-90da97b409dc","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
do $$ begin
  begin
    insert into storage.objects(bucket_id,name) values ('gift-library','278acdae-c263-439b-82a4-572e26187b89/source.mp4');
    raise exception 'Partner wrote a template';
  exception when insufficient_privilege then null; end;
end; $$;
reset role;
update public.profiles set role='superadmin' where id='75a5764e-e538-4811-b1e2-90da97b409dc';
set local role authenticated;
insert into storage.objects(bucket_id,name) values ('gift-library','278acdae-c263-439b-82a4-572e26187b89/source.mp4');
insert into public.gift_library(id,title,kind,path) values ('278acdae-c263-439b-82a4-572e26187b89','Тест','video','278acdae-c263-439b-82a4-572e26187b89/source.mp4');
set local role anon;
do $$ begin
 if not exists(select from public.gift_library where id='278acdae-c263-439b-82a4-572e26187b89') then raise exception 'Template missing for recipient'; end if;
 if has_table_privilege('anon','public.gift_library','DELETE') then raise exception 'Public deletion'; end if;
end; $$;
set local role authenticated;
delete from public.gift_library where id='278acdae-c263-439b-82a4-572e26187b89';
reset role;
select pass('Only the platform administrator publishes files and visitors can read published templates');
select * from finish();
rollback;
