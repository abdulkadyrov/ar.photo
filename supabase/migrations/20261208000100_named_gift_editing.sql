CREATE OR REPLACE FUNCTION public.postcard_buyer_claim(p_public_token text, p_shop_code text, p_edit_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
 elsif p_shop_code = '' and b.quantity = 1 and c.ar_item_id is not null
   and starts_with(b.product_type, 'Именной подарок · ') then
   -- The holder of this unique printed QR may claim an unclaimed, already issued gift.
   -- All subsequent edits still require its original private edit token.
   null;
 elsif not exists(select 1 from private.postcard_shop_secrets where shop_id=c.shop_id and
   (activation_pin=trim(p_shop_code) or activation_code=regexp_replace(upper(trim(p_shop_code)),'[[:space:]·-]','','g'))) then
   return jsonb_build_object('error','invalid_card');
 end if;
 if not private.work_allows_video(c.account_id,c.ar_item_id) then return jsonb_build_object('error','activation_unavailable'); end if;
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
end; $function$;

CREATE OR REPLACE FUNCTION public.postcard_buyer_complete_upload(p_public_token text, p_edit_hash text, p_upload_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.postcard_cards; x private.postcard_buyer_uploads; v public.media_assets; metadata jsonb; frame jsonb;
begin
 perform private.require_postcard_service();
 select * into c from public.postcard_cards where public_token=p_public_token for update;
 if not found or not exists(select 1 from private.postcard_claims where card_id=c.id and edit_token_hash=p_edit_hash) then return jsonb_build_object('error','invalid_card'); end if;
 if exists(select 1 from public.ar_items a where a.id=c.ar_item_id and a.account_id=c.account_id and a.published_at is not null) then
   return jsonb_build_object('error','postcard_locked');
 end if;
 perform private.require_active_postcard_work(c);
 if not private.work_allows_video(c.account_id,c.ar_item_id) then return jsonb_build_object('error','activation_unavailable'); end if;
 select * into x from private.postcard_buyer_uploads where id=p_upload_id and card_id=c.id for update;
 if not found then return jsonb_build_object('error','invalid_upload'); end if;
 if x.completed_at is not null then return public.postcard_buyer_state(p_public_token,p_edit_hash); end if;
 if not exists(select 1 from private.postcard_claims where card_id=c.id and latest_upload_id=x.id) then return jsonb_build_object('error','upload_superseded'); end if;
 metadata := jsonb_build_object('width',(x.video_metadata->>'width')::integer,'height',(x.video_metadata->>'height')::integer,
   'durationSeconds',(x.video_metadata->>'durationSeconds')::numeric,'videoCodec','source','audioCodec','source','serverTranscodeRequired',true,
   'optimization',jsonb_build_object('strategy','server-transcode','originalBytes',(x.video_metadata->>'sizeBytes')::bigint,'uploadBytes',(x.video_metadata->>'sizeBytes')::bigint,'savedBytes',0,'reductionPercent',0,'optimized',false));
 v := private.postcard_finalize_media_upload(x.session_id,x.sha256,metadata);
 perform private.postcard_prepare_ar_item_processing(c.account_id,c.ar_item_id,c.print_marker_asset_id,v.id,true,true,'pause_hide','user_enabled',true);
 select l.frame into frame from private.postcard_template_layouts l join public.postcard_batches b on b.template_code=l.template_code where b.id=c.batch_id;
 update public.postcard_cards set display_mode=x.display_mode,video_viewport=case
   when x.display_mode='full' and x.video_metadata ? 'viewport'
     and exists(select from public.postcard_batches b where b.id=c.batch_id and b.quantity=1
       and starts_with(b.product_type,'Именной подарок · ')) then x.video_metadata->'viewport'
   when x.display_mode='full' then '{"x":0,"y":0,"width":1,"height":1}'::jsonb else frame end where id=c.id;
 update private.postcard_buyer_uploads set completed_at=statement_timestamp() where id=x.id;
 insert into public.audit_logs(account_id,actor_user_id,action,entity_type,entity_id,metadata)
 values(c.account_id,null,'postcard.buyer.video_submitted','postcard_cards',c.id,jsonb_build_object('actor','purchaser','mode',x.display_mode));
 return public.postcard_buyer_state(p_public_token,p_edit_hash);
end; $function$;
notify pgrst,'reload schema';
