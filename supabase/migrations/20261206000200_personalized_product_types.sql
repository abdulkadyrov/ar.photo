alter table public.postcard_batches add column product_type text
  check (char_length(product_type) between 1 and 64);

create function public.gift_create_product_batch(p_account_id uuid,p_template_code text,p_name text,p_quantity integer,p_request_id uuid,p_product_type text)
returns public.postcard_batches language plpgsql security definer set search_path='' as $$
declare saved public.postcard_batches; kind text := nullif(trim(p_product_type),'');
begin
  perform private.require_postcard_manager(p_account_id);
  if kind is null or char_length(kind)>64 then raise exception 'Invalid product type' using errcode='22023'; end if;
  saved := public.postcard_create_batch(p_account_id,p_template_code,p_name,p_quantity,p_request_id);
  if saved.product_type is not null and saved.product_type <> kind then raise exception 'Request ID conflict' using errcode='22023'; end if;
  update public.postcard_batches set product_type=kind where id=saved.id returning * into saved;
  return saved;
end; $$;
revoke all on function public.gift_create_product_batch(uuid,text,text,integer,uuid,text) from public,anon;
grant execute on function public.gift_create_product_batch(uuid,text,text,integer,uuid,text) to authenticated;
notify pgrst,'reload schema';
