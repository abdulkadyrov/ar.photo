create or replace function public.postcard_prepare_batch(p_account_id uuid,p_batch_id uuid) returns public.postcard_batches
language plpgsql security definer set search_path='' as $$
declare b public.postcard_batches; p public.projects; g public.groups;
begin
 perform private.require_postcard_manager(p_account_id);
 select * into b from public.postcard_batches where id=p_batch_id and account_id=p_account_id for update;
 if not found then raise exception 'Batch not found' using errcode='P0002'; end if;
 if b.group_id is not null then return b; end if;
 p := public.create_project(p_account_id,'AR-открытки','Тиражи печатных AR-открыток','other','7a000000-0000-4000-8000-000000000001');
 if b.quantity = 1 and starts_with(b.product_type,'Именной подарок · ') then
   g := public.create_group(p_account_id,p.id,'Именные подарки','Поштучные заказы','7a000000-0000-4000-8000-000000000002');
 else
   g := public.create_group(p_account_id,p.id,b.name,'Печатный тираж '||b.id::text,b.id);
 end if;
 update public.postcard_batches set project_id=p.id,group_id=g.id,issued_by=auth.uid() where id=b.id returning * into b;
 return b;
end; $$;
