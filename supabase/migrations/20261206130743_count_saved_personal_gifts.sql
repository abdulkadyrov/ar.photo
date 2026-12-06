-- A paid draft can exist before a buyer claims the printed gift.
alter table public.postcard_cards drop constraint postcard_cards_check1,
  add constraint postcard_cards_activation_requires_work check (activated_at is null or ar_item_id is not null);

create or replace function public.postcard_attach_print_marker(p_account_id uuid,p_card_id uuid,p_asset_id uuid) returns public.postcard_cards
language plpgsql security definer set search_path='' as $$
declare c public.postcard_cards; b public.postcard_batches; m public.media_assets; work_id uuid;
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
   or m.metadata->>'width'<>'1200' or m.metadata->>'height'<>'1800' then
   raise exception 'Canonical postcard marker required' using errcode='22023';
 end if;
 if b.quantity=1 and starts_with(b.product_type,'Именной подарок · ') then
   if not private.subscription_allows_write(c.account_id) then
     raise exception 'Active subscription required' using errcode='42501';
   end if;
   -- The existing insert trigger locks the wallet and spends exactly one credit.
   insert into public.ar_items(account_id,project_id,group_id,title,idempotency_key,created_by,
     marker_asset_id,marker_image_path,marker_width,marker_height)
   values(c.account_id,b.project_id,b.group_id,b.name,c.id,auth.uid(),m.id,m.storage_path,1200,1800)
   returning id into work_id;
   update public.media_assets set ar_item_id=work_id where id=m.id;
 end if;
 update public.postcard_cards set ar_item_id=work_id,print_marker_asset_id=m.id,printed_at=statement_timestamp() where id=c.id returning * into c;
 insert into public.audit_logs(account_id,actor_user_id,action,entity_type,entity_id,metadata)
 values(p_account_id,auth.uid(),'postcard.print.registered','postcard_cards',c.id,jsonb_build_object('assetId',m.id));
 return c;
end; $$;

create or replace function public.postcard_buyer_state(p_public_token text,p_edit_hash text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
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
   when c.print_marker_asset_id is null or b.group_id is null or not private.subscription_allows_write(c.account_id) then 'unavailable'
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
   'card',jsonb_build_object('publicToken',c.public_token,'templateCode',b.template_code,'title',b.name,'state',state,'mode',c.display_mode,'frame',frame,'videoViewport',c.video_viewport,
     'publicSlug',case when i.status='published' and i.deleted_at is null then i.public_slug else null end),
   'limits',jsonb_build_object('maxVideoBytes',least(104857600::bigint,coalesce(private.effective_limit(c.account_id,'max_video_size_bytes'),104857600)),
     'maxVideoSeconds',least(120::bigint,coalesce(private.effective_limit(c.account_id,'video_duration_limit_seconds'),120))),
   'owned',owned,'jobs',coalesce(jobs,'[]'::jsonb),
   '_previewAssetId',c.print_marker_asset_id,
   '_videoAssetId',case when owned then i.video_asset_id else null end
 );
end; $$;

create or replace function public.postcard_buyer_claim(p_public_token text,p_shop_code text,p_edit_hash text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c public.postcard_cards; b public.postcard_batches; i public.ar_items; existing_hash text; item_limit bigint; claim_account uuid; target_shop uuid; matching_shops uuid[]; auto_assigned boolean; movement_id uuid;
begin
 perform private.require_postcard_service();
 if p_edit_hash is null or p_edit_hash !~ '^[a-f0-9]{64}$' then return jsonb_build_object('error','invalid_card'); end if;
 select account_id into claim_account from public.postcard_cards where public_token=p_public_token;
 if not found then return jsonb_build_object('error','invalid_card'); end if;
 -- Same lock order as manager transfers: inventory, card, quota/wallet.
 perform pg_advisory_xact_lock(hashtextextended('postcard-inventory:'||claim_account::text,0));
 select * into c from public.postcard_cards where public_token=p_public_token for update;
 if not found then return jsonb_build_object('error','invalid_card'); end if;
 select edit_token_hash into existing_hash from private.postcard_claims where card_id=c.id;
 if found then
   if existing_hash=p_edit_hash then return public.postcard_buyer_state(p_public_token,p_edit_hash); end if;
   return jsonb_build_object('error','invalid_card');
 end if;
 select * into b from public.postcard_batches where id=c.batch_id;
 if c.print_marker_asset_id is null or b.group_id is null then
   return jsonb_build_object('error','invalid_card');
 end if;
 auto_assigned:=c.shop_id is null;
 target_shop:=c.shop_id;
 if auto_assigned then
   select array_agg(shop.id) into matching_shops from public.postcard_shops shop
   join private.postcard_shop_secrets secret on secret.shop_id=shop.id
   where shop.account_id=c.account_id and
    (secret.activation_pin=trim(p_shop_code) or secret.activation_code=regexp_replace(upper(trim(p_shop_code)),'[[:space:]·-]','','g'));
   -- Existing duplicate codes are preserved, but never route an unassigned card ambiguously.
   if coalesce(cardinality(matching_shops),0)<>1 then return jsonb_build_object('error','invalid_card'); end if;
   target_shop:=matching_shops[1];
 elsif not exists(select 1 from private.postcard_shop_secrets where shop_id=c.shop_id and
   (activation_pin=trim(p_shop_code) or activation_code=regexp_replace(upper(trim(p_shop_code)),'[[:space:]·-]','','g'))) then
   return jsonb_build_object('error','invalid_card');
 end if;
 if not private.subscription_allows_write(c.account_id) then return jsonb_build_object('error','activation_unavailable'); end if;
 if not exists(select 1 from public.groups g join public.projects p on p.id=g.project_id and p.account_id=g.account_id
    where g.id=b.group_id and g.account_id=c.account_id and g.archived_at is null and g.deleted_at is null and p.deleted_at is null and p.status<>'archived') then
   return jsonb_build_object('error','activation_unavailable');
 end if;
 if c.ar_item_id is not null then
   select * into i from public.ar_items where id=c.ar_item_id and account_id=c.account_id
     and deleted_at is null and status not in ('archived','suspended') for update;
   if not found then return jsonb_build_object('error','activation_unavailable'); end if;
 else
   perform pg_advisory_xact_lock(hashtextextended('ar-item-quota:'||c.account_id::text,0));
   item_limit := private.effective_limit(c.account_id,'ar_item_limit');
   if item_limit is not null and (select count(*) from public.ar_items where account_id=c.account_id and deleted_at is null)>=item_limit then
     return jsonb_build_object('error','activation_unavailable');
   end if;
   -- Existing credit-spend trigger is authoritative and runs exactly once here.
   insert into public.ar_items(account_id,project_id,group_id,title,description,idempotency_key,created_by)
   values(c.account_id,b.project_id,b.group_id,left(b.name||' № '||c.ordinal,160),'AR-открытка: самостоятельная активация покупателем',c.id,b.issued_by) returning * into i;
 end if;
 insert into private.postcard_claims(card_id,edit_token_hash) values(c.id,p_edit_hash);
 update public.postcard_cards set shop_id=target_shop,ar_item_id=i.id,activated_at=statement_timestamp() where id=c.id;
 if auto_assigned then
   insert into public.postcard_movements(account_id,request_id,kind,shop_id,card_ids,actor_user_id,origin)
   values(c.account_id,gen_random_uuid(),'assign',target_shop,array[c.id],null,'buyer_code') returning id into movement_id;
   insert into public.audit_logs(account_id,actor_user_id,action,entity_type,entity_id,metadata)
   values(c.account_id,null,'postcard.cards.auto_assigned','postcard_movements',movement_id,
     jsonb_build_object('shopId',target_shop,'quantity',1,'actor','purchaser'));
 end if;
 insert into public.audit_logs(account_id,actor_user_id,action,entity_type,entity_id,metadata)
 values(c.account_id,null,'postcard.buyer.claimed' ,'postcard_cards',c.id,jsonb_build_object('arItemId',i.id,'actor','purchaser'));
 return public.postcard_buyer_state(p_public_token,p_edit_hash);
end; $$;
