begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(1);
insert into auth.users(id,instance_id,aud,role,email,encrypted_password)
values('97141593-9f03-44aa-a993-b7212d7852b1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','gift-catalog-qa@example.test','');
select set_config('request.jwt.claim.sub','97141593-9f03-44aa-a993-b7212d7852b1',true);
select set_config('request.jwt.claims','{"sub":"97141593-9f03-44aa-a993-b7212d7852b1","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
do $$
begin
 if not exists(select 1 from jsonb_array_elements(public.gift_catalog_list()) p where p->>'format'='Kinder'
   and not p ? 'reference') then raise exception 'Light catalog unavailable'; end if;
 if public.gift_catalog_materials('Kinder')->>'prompt' is null then raise exception 'Missing source package'; end if;
 begin
   perform public.admin_save_gift_catalog('QA','QA','QA',false,'','','','',0);
   raise exception 'Partner edited the shared catalog';
 exception when insufficient_privilege then null; end;
end; $$;
reset role;
update public.profiles set role='superadmin' where id='97141593-9f03-44aa-a993-b7212d7852b1';
set local role authenticated;
do $$
declare k text:='gift-catalog/kinder-cover.webp'; a text:='gift-catalog/kinder-reference.webp'; b text:='gift-catalog/kinder-mockup.webp';
begin
 if public.admin_save_gift_catalog('QA gift','Test','Example',false,k,a,b,'First prompt',0)<>1 then raise exception 'Creation failed'; end if;
 if public.admin_save_gift_catalog('QA gift','Test','Example',false,k,a,b,'Changed prompt',1)<>2 then raise exception 'Edit failed'; end if;
 begin
   perform public.admin_save_gift_catalog('QA gift','Test','Example',true,k,a,b,'Stale prompt',1);
   raise exception 'Stale edit accepted';
 exception when serialization_failure then null; end;
 if public.gift_catalog_materials('QA gift')->>'prompt'<>'Changed prompt' then raise exception 'Prompt lost'; end if;
end; $$;
reset role;
do $$ begin
 if has_function_privilege('anon','public.gift_catalog_materials(text)','execute') then raise exception 'Anonymous access to partner assets'; end if;
end; $$;
select pass('Partner assets, admin-only catalog edits and stale-revision protection');
select * from finish();
rollback;
