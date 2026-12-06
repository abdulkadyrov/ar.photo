-- Platform-owned, reusable artwork only. Partner photos stay in private media storage.
create table private.gift_catalog (
  format text primary key check (length(format) between 1 and 44 and format = btrim(format)),
  category text not null check (length(category) between 1 and 40),
  title text not null check (length(title) between 1 and 80),
  featured boolean not null default false,
  cover text not null check (octet_length(cover) between 1 and 70000),
  reference text not null check (octet_length(reference) between 1 and 2000000),
  mockup text not null check (octet_length(mockup) between 1 and 2000000),
  prompt text not null check (length(prompt) between 1 and 8000),
  version integer not null default 1
);
alter table private.gift_catalog enable row level security;
revoke all on private.gift_catalog from public,anon,authenticated;

insert into private.gift_catalog(format,category,title,featured,cover,reference,mockup,prompt)
select format,category,title,true,'gift-catalog/'||slug||'-cover.webp','gift-catalog/'||slug||'-reference.webp',
 'gift-catalog/'||slug||'-mockup.webp',
 'Создай плоский печатный макет именной наклейки «'||format||'». Первое изображение — референс оформления, второе — мокап готового подарка, третье — портрет человека. Сохрани узнаваемые черты, возраст и выражение лица с третьего изображения. Используй цвета, композицию и мотивы референса. Имя для надписи: [впишите имя]. Верни только развёрнутый макет наклейки, сохрани соотношение сторон референса, без упаковки в перспективе, без QR-кода и водяных знаков. Оставь место в нижнем правом углу для QR.'
from (values ('Kinder','Шоколад','Kinder с именной наклейкой','kinder'),
 ('Coca-Cola','Напитки','Именная Coca-Cola','cola'),('Alpen Gold','Шоколад','Именной Alpen Gold','alpen'),
 ('Алёнка','Шоколад','Именная «Алёнка»','alenka')) s(format,category,title,slug);

create function public.gift_catalog_list() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('format',format,'category',category,'title',title,'cover',cover,
  'featured',featured,'version',version) order by case format when 'Kinder' then 1 when 'Coca-Cola' then 2 when 'Alpen Gold' then 3 when 'Алёнка' then 4 else 5 end,format),'[]'::jsonb)
 from private.gift_catalog;
$$;
create function public.gift_catalog_materials(p_format text) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('reference',reference,'mockup',mockup,'prompt',prompt,'version',version) from private.gift_catalog where format=p_format;
$$;
create function public.admin_save_gift_catalog(p_format text,p_category text,p_title text,p_featured boolean,
 p_cover text,p_reference text,p_mockup text,p_prompt text,p_version integer) returns integer
language plpgsql security definer set search_path='' as $$
declare f text:=btrim(p_format); ver integer; item text;
begin
 perform private.require_admin_mfa();
 foreach item in array array[p_reference,p_mockup,p_cover] loop
   if item is null or not (item ~ '^gift-catalog/(kinder|cola|alpen|alenka)-(reference|mockup|cover)\.webp$' or
      (starts_with(item,'data:image/webp;base64,UklGR') and length(item)<=2000000))
   then raise exception 'Invalid catalogue image' using errcode='22023'; end if;
 end loop;
 if p_version = 0 then
   insert into private.gift_catalog(format,category,title,featured,cover,reference,mockup,prompt)
   values(f,btrim(p_category),btrim(p_title),p_featured,p_cover,p_reference,p_mockup,btrim(p_prompt))
   on conflict do nothing returning version into ver;
 else
   update private.gift_catalog set category=btrim(p_category),title=btrim(p_title),featured=p_featured,cover=p_cover,
    reference=p_reference,mockup=p_mockup,prompt=btrim(p_prompt),version=version+1 where format=f and version=p_version returning version into ver;
 end if;
 if ver is null then raise exception 'Catalogue revision changed' using errcode='40001'; end if;
 perform private.write_admin_audit(null,'gift.catalog.saved','gift_catalog',f,'Обновлены материалы каталога подарков',jsonb_build_object('version',ver));
 return ver;
end; $$;
revoke all on function public.gift_catalog_list(),public.gift_catalog_materials(text),public.admin_save_gift_catalog(text,text,text,boolean,text,text,text,text,integer) from public,anon;
grant execute on function public.gift_catalog_list(),public.gift_catalog_materials(text),public.admin_save_gift_catalog(text,text,text,boolean,text,text,text,text,integer) to authenticated;

CREATE OR REPLACE FUNCTION public.postcard_buyer_state(p_public_token text, p_edit_hash text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.postcard_cards; b public.postcard_batches; i public.ar_items; owned boolean; frame jsonb; state text; jobs jsonb;
begin
 perform private.require_postcard_service();
 select * into c from public.postcard_cards where public_token=p_public_token;
 if not found then return jsonb_build_object('error','invalid_card'); end if;
 select * into b from public.postcard_batches where id=c.batch_id;
 select l.frame into frame from private.postcard_template_layouts l where l.template_code=b.template_code;
 owned := exists(select 1 from private.postcard_claims where card_id=c.id and edit_token_hash=p_edit_hash);
 if c.ar_item_id is not null then select * into i from public.ar_items where id=c.ar_item_id and account_id=c.account_id; end if;
 state := case
   when i.status='published' and i.deleted_at is null then 'published'
   when c.print_marker_asset_id is null or b.group_id is null or not private.work_allows_video(c.account_id,c.ar_item_id) then 'unavailable'
   when c.ar_item_id is null then 'available'
   when i.deleted_at is not null or i.status in ('archived','suspended') then 'unavailable'
   when c.activated_at is null then 'available'
   when i.status='processing' then 'processing'
   when i.status='ready' then 'ready'
   else 'claimed' end;
 if owned and i.id is not null then
   select coalesce(jsonb_agg(jsonb_build_object('stage',j.type,'status',j.status,'progress',j.progress,'errorCode',j.error_code) order by j.id),'[]'::jsonb)
   into jobs from public.processing_jobs j where j.ar_item_id=i.id and j.account_id=c.account_id and j.input_metadata->>'revision'=i.version::text;
 end if;
 return jsonb_build_object(
   'card',jsonb_build_object('publicToken',c.public_token,'giftFormat',case when starts_with(b.product_type,'Именной подарок · ') then substr(b.product_type,length('Именной подарок · ')+1) end,'templateCode',b.template_code,'title',b.name,'state',state,'mode',c.display_mode,'frame',frame,'videoViewport',c.video_viewport,
     'publicSlug',case when i.status='published' and i.deleted_at is null then i.public_slug else null end),
   'limits',jsonb_build_object('maxVideoBytes',least(104857600::bigint,coalesce(private.effective_limit(c.account_id,'max_video_size_bytes'),104857600)),
     'maxVideoSeconds',least(120::bigint,coalesce(private.effective_limit(c.account_id,'video_duration_limit_seconds'),120))),
   'owned',owned,'jobs',coalesce(jobs,'[]'::jsonb),
   '_previewAssetId',c.print_marker_asset_id,
   '_videoAssetId',case when owned then i.video_asset_id else null end
 );
end; $function$;

CREATE OR REPLACE FUNCTION public.postcard_attach_print_marker(p_account_id uuid, p_card_id uuid, p_asset_id uuid)
 RETURNS postcard_cards
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.postcard_cards; b public.postcard_batches; m public.media_assets; work_id uuid; is_gift boolean; w integer; h integer;
begin
 perform private.require_postcard_manager(p_account_id);
 select * into c from public.postcard_cards where id=p_card_id and account_id=p_account_id for update;
 if not found then raise exception 'Card not found' using errcode='P0002'; end if;
 if c.print_marker_asset_id=p_asset_id then return c; end if;
 if c.print_marker_asset_id is not null or c.activated_at is not null then
   raise exception 'Printed artwork is immutable' using errcode='55000';
 end if;
 select * into b from public.postcard_batches where id=c.batch_id and account_id=p_account_id;
 select * into m from public.media_assets where id=p_asset_id and account_id=p_account_id and deleted_at is null;
 if not found or m.kind<>'marker' or m.project_id is distinct from b.project_id or m.group_id is distinct from b.group_id
   or m.ar_item_id is not null or m.mime_type<>'image/png' or m.sha256 is null
   or coalesce(m.metadata->>'width','') !~ '^[0-9]{1,4}$' or coalesce(m.metadata->>'height','') !~ '^[0-9]{1,4}$' then
   raise exception 'Canonical postcard marker required' using errcode='22023';
 end if;
 w := (m.metadata->>'width')::integer;
 h := (m.metadata->>'height')::integer;
 is_gift := b.quantity=1 and coalesce(starts_with(b.product_type,'Именной подарок · '),false);
 if (is_gift and (greatest(w,h)<>1800 or least(w,h)<180))
    or (not is_gift and (w<>1200 or h<>1800)) then
   raise exception 'Invalid print dimensions' using errcode='22023';
 end if;
 if is_gift then
   if not private.subscription_allows_write(c.account_id) then
     raise exception 'Active subscription required' using errcode='42501';
   end if;
   -- The existing insert trigger locks the wallet and spends exactly one credit.
   insert into public.ar_items(account_id,project_id,group_id,title,idempotency_key,created_by,
     marker_asset_id,marker_image_path,marker_width,marker_height)
   values(c.account_id,b.project_id,b.group_id,b.name,c.id,auth.uid(),m.id,m.storage_path,w,h)
   returning id into work_id;
   update public.media_assets set ar_item_id=work_id where id=m.id;
 end if;
 update public.postcard_cards set ar_item_id=work_id,print_marker_asset_id=m.id,printed_at=statement_timestamp() where id=c.id returning * into c;
 insert into public.audit_logs(account_id,actor_user_id,action,entity_type,entity_id,metadata)
 values(p_account_id,auth.uid(),'postcard.print.registered','postcard_cards',c.id,jsonb_build_object('assetId',m.id));
 return c;
end; $function$;
notify pgrst,'reload schema';
