-- One-off purchases remain separate from the allowance retained on an expired plan.
alter table private.photo_credit_wallets add column single_remaining bigint not null default 0 check(single_remaining>=0);
alter table private.photo_credit_spends add column single_purchase boolean not null default false;
create table private.online_work_orders (
 id uuid primary key,
 account_id uuid not null references public.accounts(id),
 sandbox boolean not null,
 sku text not null check(sku in ('single','monthly','extra')),
 quantity integer not null check(quantity>0),
 total bigint not null check(total>0),
 payment_id uuid unique,
 state text not null default 'pending' check(state in ('pending','succeeded','canceled')),
 created_at timestamptz not null default now()
);
alter table private.online_work_orders enable row level security;
revoke all on private.online_work_orders from public,anon,authenticated,service_role;

alter function private.subscription_allows_write(uuid) rename to subscription_is_current;
create function private.single_access(p_account uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from private.photo_credit_wallets w join public.accounts a on a.id=w.account_id
 join public.subscriptions s on s.account_id=w.account_id where w.account_id=p_account
 and a.status='active' and s.status<>'suspended' and w.single_remaining>0)
$$;
create function private.subscription_allows_write(target_account_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select private.subscription_is_current(target_account_id) or private.single_access(target_account_id)
$$;
revoke all on function private.single_access(uuid),private.subscription_allows_write(uuid) from public,anon;
grant execute on function private.subscription_allows_write(uuid) to authenticated;

create function private.work_allows_video(p_account uuid,p_item uuid) returns boolean language sql stable security definer set search_path='' as $$
 select private.subscription_is_current(p_account) or exists(select from private.photo_credit_spends sp
 join public.accounts a on a.id=sp.account_id join public.subscriptions s on s.account_id=a.id
 where sp.ar_item_id=p_item and sp.account_id=p_account and sp.single_purchase and a.status='active' and s.status<>'suspended')
$$;
revoke all on function private.work_allows_video(uuid,uuid) from public,anon,authenticated;

create or replace function private.spend_photo_credit() returns trigger language plpgsql security definer set search_path='' as $$
declare wallet private.photo_credit_wallets; single_work boolean;
begin
 select * into strict wallet from private.photo_credit_wallets where account_id=new.account_id for update;
 single_work:=wallet.single_remaining>0 and private.single_access(new.account_id);
 if single_work then
   update private.photo_credit_wallets set single_remaining=single_remaining-1,spent=spent+1,allowance=allowance+1 where account_id=new.account_id;
 else
   if (wallet.allowance is not null and wallet.spent>=wallet.allowance)
      or (not private.subscription_is_current(new.account_id) and exists(select from private.photo_credit_spends sp where sp.account_id=new.account_id and sp.single_purchase)) then
     raise exception 'Photo creation limit reached' using errcode='23514',detail='photo_credits_exhausted';
   end if;
   update private.photo_credit_wallets set spent=spent+1 where account_id=new.account_id;
 end if;
 insert into private.photo_credit_spends(ar_item_id,account_id,single_purchase) values(new.id,new.account_id,single_work);
 return new;
end; $$;

create function public.online_work_order(p_account uuid,p_order uuid,p_sku text,p_quantity integer,p_sandbox boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ord private.online_work_orders; total_price bigint;
begin
 if not private.has_account_role(p_account,array['owner','manager']::public.member_role[])
   or not exists(select from public.accounts a join public.subscriptions s on s.account_id=a.id where a.id=p_account and a.status='active' and s.status<>'suspended')
   or p_sandbox is distinct from exists(select from private.yookassa_test_partners where account_id=p_account)
 then raise insufficient_privilege; end if;
 if p_sku not in ('single','extra','monthly') or p_quantity not between 1 and 999999 or (p_sku in ('monthly','single') and p_quantity<>1) then raise exception 'Invalid product'; end if;
 total_price:=case p_sku when 'single' then 20000 when 'monthly' then 250000 else 10000::bigint*p_quantity end;
 select * into ord from private.online_work_orders where id=p_order;
 if not found then
   if p_sku='extra' and not exists(select from public.subscriptions s join public.subscription_plans p on p.id=s.plan_id where s.account_id=p_account and s.status='active' and s.expires_at>now() and p.code in ('gift_monthly_25','gift_network','gift_showcase','gift_workshop')) then
     raise exception 'Active partner subscription required'; end if;
   insert into private.online_work_orders(id,account_id,sandbox,sku,quantity,total)
   values(p_order,p_account,p_sandbox,p_sku,p_quantity,total_price) on conflict do nothing;
   select * into strict ord from private.online_work_orders where id=p_order;
 end if;
 if (ord.account_id,ord.sandbox,ord.sku,ord.quantity) is distinct from (p_account,p_sandbox,p_sku,p_quantity) then raise insufficient_privilege; end if;
 return jsonb_build_object('id',ord.id,'payment',ord.payment_id,'state',ord.state,'total',ord.total);
end; $$;
revoke all on function public.online_work_order(uuid,uuid,text,integer,boolean) from public,anon;
grant execute on function public.online_work_order(uuid,uuid,text,integer,boolean) to authenticated;

create function public.online_work_record(p_order uuid,p_payment uuid,p_state text,p_total bigint,p_sandbox boolean) returns void
language plpgsql security definer set search_path='' as $$
declare ord private.online_work_orders; plan uuid;
begin
 select * into strict ord from private.online_work_orders where id=p_order for update;
 if p_payment is null or p_state not in ('succeeded','pending','canceled') or p_total is distinct from ord.total
 or p_sandbox is distinct from ord.sandbox or (ord.payment_id is not null and ord.payment_id<>p_payment) then raise exception 'Payment mismatch'; end if;
 if ord.state<>'pending' then return; end if;
 if p_state='succeeded' then
   if ord.sku='monthly' then
     select id into strict plan from public.subscription_plans where code='gift_monthly_25' and ar_item_limit=25 and duration_days=30 and price_kopecks=250000;
     perform private.apply_account_package(ord.account_id,plan,ord.id,null);
   elsif ord.sku='single' then
     update private.photo_credit_wallets set single_remaining=single_remaining+1 where account_id=ord.account_id;
     if not found then raise exception 'Missing wallet'; end if;
   else
     update private.photo_credit_wallets set allowance=allowance+ord.quantity where account_id=ord.account_id;
     if not found then raise exception 'Missing wallet'; end if;
   end if;
 end if;
 update private.online_work_orders set payment_id=p_payment,state=p_state where id=ord.id;
end; $$;
revoke all on function public.online_work_record(uuid,uuid,text,bigint,boolean) from public,anon,authenticated;
grant execute on function public.online_work_record(uuid,uuid,text,bigint,boolean) to service_role;

CREATE OR REPLACE FUNCTION private.check_gift_subscription()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not exists(select from private.photo_credit_spends where ar_item_id=new.id and single_purchase) and exists(select 1 from public.subscriptions s join public.subscription_plans p on p.id=s.plan_id
   where s.account_id=new.account_id and p.code in ('gift_workshop','gift_showcase','gift_network','gift_monthly_25')
   and (s.status <> 'active' or s.expires_at is null or s.expires_at <= statement_timestamp())) then
   raise exception 'Для создания нужна действующая подписка' using errcode='23514';
 end if;
 return new;
end; $function$;

CREATE OR REPLACE FUNCTION private.effective_limit(target_account_id uuid, limit_name text)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when limit_name = 'ar_item_limit' then
    (select case when (w.single_remaining>0 or exists(select from private.photo_credit_spends sp where sp.account_id=target_account_id and sp.single_purchase)) and not private.subscription_is_current(target_account_id) then w.spent+w.single_remaining else w.allowance+w.single_remaining end from private.photo_credit_wallets w where w.account_id=target_account_id)
  else coalesce(
    case
      when s.custom_limits ? limit_name
        and jsonb_typeof(s.custom_limits -> limit_name) = 'number'
      then greatest(0, (s.custom_limits ->> limit_name)::bigint)
    end,
    case limit_name
      when 'storage_limit_bytes' then p.storage_limit_bytes
      when 'project_limit' then p.project_limit::bigint
      when 'group_limit' then p.group_limit::bigint
      when 'ar_item_limit' then p.ar_item_limit::bigint
      when 'video_duration_limit_seconds' then p.video_duration_limit_seconds::bigint
      when 'max_video_size_bytes' then p.max_video_size_bytes
      when 'team_limit' then p.team_limit::bigint
    end
  ) end
  from public.subscriptions s
  join public.subscription_plans p on p.id = s.plan_id
  where s.account_id = target_account_id;
$function$;

CREATE OR REPLACE FUNCTION public.update_team_member(p_target_account_id uuid, p_member_id uuid, p_role member_role, p_permissions jsonb)
 RETURNS account_members
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor_role public.member_role;
  target_member public.account_members;
  updated_member public.account_members;
  normalized_permissions jsonb;
begin
  if (select auth.uid()) is null
    or not (select private.member_has_permission(p_target_account_id, 'manage_team'))
    or not (select private.subscription_is_current(p_target_account_id)) then
    raise exception 'Team management access required' using errcode = '42501';
  end if;
  if p_role = 'owner'::public.member_role then
    raise exception 'Account ownership cannot be reassigned here' using errcode = '22023';
  end if;
  normalized_permissions := private.normalize_member_permissions(p_role, p_permissions);

  select member.* into target_member
  from public.account_members member
  where member.id = p_member_id and member.account_id = p_target_account_id
  for update;
  if not found then raise exception 'Team member not found' using errcode = '23503'; end if;
  if target_member.role = 'owner'::public.member_role or target_member.user_id = (select auth.uid()) then
    raise exception 'Protected team member' using errcode = '42501';
  end if;

  select member.role into actor_role
  from public.account_members member
  where member.account_id = p_target_account_id
    and member.user_id = (select auth.uid())
    and member.is_active;
  if actor_role <> 'owner'::public.member_role and target_member.role = 'manager'::public.member_role then
    raise exception 'Only the owner can manage managers' using errcode = '42501';
  end if;

  update public.account_members
  set role = p_role, permissions = normalized_permissions
  where id = target_member.id
  returning * into updated_member;
  return updated_member;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_team_invitation(p_target_account_id uuid, p_email text, p_role member_role, p_permissions jsonb DEFAULT '{}'::jsonb, p_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS team_invitations
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  normalized_email text := lower(trim(coalesce(p_email, '')));
  normalized_permissions jsonb;
  invitation_expiry timestamptz := coalesce(p_expires_at, statement_timestamp() + interval '7 days');
  team_limit bigint;
  existing_invitation public.team_invitations;
  created_invitation public.team_invitations;
begin
  if (select auth.uid()) is null
    or not (select private.member_has_permission(p_target_account_id, 'manage_team'))
    or not (select private.subscription_is_current(p_target_account_id)) then
    raise exception 'Team management access required' using errcode = '42501';
  end if;
  if p_role = 'owner'::public.member_role
    or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or char_length(normalized_email) not between 3 and 320
    or invitation_expiry <= statement_timestamp() + interval '10 minutes'
    or invitation_expiry > statement_timestamp() + interval '30 days'
  then
    raise exception 'Invalid team invitation' using errcode = '22023';
  end if;
  normalized_permissions := private.normalize_member_permissions(p_role, p_permissions);

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('team-quota:' || p_target_account_id::text, 0));

  select invitation.* into existing_invitation
  from public.team_invitations invitation
  where invitation.account_id = p_target_account_id
    and invitation.email = normalized_email
    and invitation.status = 'pending'
  for update;
  if found then
    update public.team_invitations
    set role = p_role,
        permissions = normalized_permissions,
        expires_at = invitation_expiry
    where id = existing_invitation.id
    returning * into existing_invitation;
    return existing_invitation;
  end if;

  if exists (
    select 1
    from public.account_members member
    join auth.users user_record on user_record.id = member.user_id
    where member.account_id = p_target_account_id
      and member.is_active
      and lower(user_record.email) = normalized_email
  ) then
    raise exception 'User is already an active team member' using errcode = '23505';
  end if;

  team_limit := private.effective_limit(p_target_account_id, 'team_limit');
  if team_limit is not null and (
    (select count(*) from public.account_members member where member.account_id = p_target_account_id and member.is_active)
    +
    (select count(*) from public.team_invitations invitation
      where invitation.account_id = p_target_account_id
        and invitation.status = 'pending'
        and invitation.expires_at > statement_timestamp())
  ) >= team_limit then
    raise exception 'Team member limit reached' using errcode = '23514';
  end if;

  insert into public.team_invitations (
    account_id, email, role, permissions, invited_by, expires_at
  ) values (
    p_target_account_id, normalized_email, p_role, normalized_permissions, (select auth.uid()), invitation_expiry
  ) returning * into created_invitation;
  return created_invitation;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_team_member_active(p_target_account_id uuid, p_member_id uuid, p_is_active boolean)
 RETURNS account_members
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor_role public.member_role;
  target_member public.account_members;
  team_limit bigint;
  updated_member public.account_members;
begin
  if (select auth.uid()) is null
    or not (select private.member_has_permission(p_target_account_id, 'manage_team')) then
    raise exception 'Team management access required' using errcode = '42501';
  end if;
  if p_is_active and not (select private.subscription_is_current(p_target_account_id)) then
    raise exception 'Active subscription required' using errcode = '42501';
  end if;

  select member.* into target_member
  from public.account_members member
  where member.id = p_member_id and member.account_id = p_target_account_id
  for update;
  if not found then raise exception 'Team member not found' using errcode = '23503'; end if;
  if target_member.role = 'owner'::public.member_role or target_member.user_id = (select auth.uid()) then
    raise exception 'Protected team member' using errcode = '42501';
  end if;

  select member.role into actor_role
  from public.account_members member
  where member.account_id = p_target_account_id
    and member.user_id = (select auth.uid())
    and member.is_active;
  if actor_role <> 'owner'::public.member_role and target_member.role = 'manager'::public.member_role then
    raise exception 'Only the owner can manage managers' using errcode = '42501';
  end if;

  if p_is_active and not target_member.is_active then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('team-quota:' || p_target_account_id::text, 0));
    team_limit := private.effective_limit(p_target_account_id, 'team_limit');
    if team_limit is not null and (
      select count(*) from public.account_members member
      where member.account_id = p_target_account_id and member.is_active
    ) >= team_limit then
      raise exception 'Team member limit reached' using errcode = '23514';
    end if;
  end if;

  update public.account_members set is_active = p_is_active where id = target_member.id
  returning * into updated_member;
  return updated_member;
end;
$function$;

CREATE OR REPLACE FUNCTION public.postcard_buyer_start_upload(p_public_token text, p_edit_hash text, p_request_id uuid, p_mode text, p_video jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.postcard_cards; b public.postcard_batches; old private.postcard_buyer_uploads; u public.upload_sessions;
 size_bytes bigint; size_limit bigint; duration_limit bigint; storage_limit bigint; reserved bigint; next_version integer; ext text;
begin
 perform private.require_postcard_service();
 select * into c from public.postcard_cards where public_token=p_public_token for update;
 if not found or not exists(select 1 from private.postcard_claims where card_id=c.id and edit_token_hash=p_edit_hash) then
   return jsonb_build_object('error','invalid_card');
 end if;
 if exists(select 1 from public.ar_items a where a.id=c.ar_item_id and a.account_id=c.account_id and a.published_at is not null) then
   return jsonb_build_object('error','postcard_locked');
 end if;
 perform private.require_active_postcard_work(c);
 if not private.work_allows_video(c.account_id,c.ar_item_id) or c.ar_item_id is null then return jsonb_build_object('error','activation_unavailable'); end if;
 if not exists(select 1 from public.ar_items where id=c.ar_item_id and deleted_at is null and status not in ('archived','suspended')) then
   return jsonb_build_object('error','activation_unavailable');
 end if;
 select * into b from public.postcard_batches where id=c.batch_id;
 if p_request_id is null or p_mode is null or p_mode not in ('frame','full') or jsonb_typeof(p_video) is distinct from 'object'
   or coalesce(p_video->>'name','')='' or char_length(p_video->>'name')>255
   or coalesce(p_video->>'mimeType','') not in ('video/mp4','video/quicktime','video/webm')
   or coalesce(p_video->>'sha256','') !~ '^[a-f0-9]{64}$'
   or jsonb_typeof(p_video->'sizeBytes') is distinct from 'number'
   or jsonb_typeof(p_video->'width') is distinct from 'number'
   or jsonb_typeof(p_video->'height') is distinct from 'number'
   or jsonb_typeof(p_video->'durationSeconds') is distinct from 'number'
   or (p_video->>'width')::numeric not between 1 and 16384 or (p_video->>'height')::numeric not between 1 and 16384 then
   return jsonb_build_object('error','invalid_upload');
 end if;
 size_bytes := (p_video->>'sizeBytes')::bigint;
 size_limit := least(104857600::bigint,coalesce(private.effective_limit(c.account_id,'max_video_size_bytes'),104857600));
 duration_limit := least(120::bigint,coalesce(private.effective_limit(c.account_id,'video_duration_limit_seconds'),120));
 if size_bytes not between 1 and size_limit or (p_video->>'durationSeconds')::numeric <= 0 or (p_video->>'durationSeconds')::numeric > duration_limit then
   return jsonb_build_object('error','media_limit_reached');
 end if;
 select * into old from private.postcard_buyer_uploads where id=p_request_id;
 if found then
   if old.card_id<>c.id or old.display_mode<>p_mode or old.video_metadata<>p_video then return jsonb_build_object('error','request_conflict'); end if;
   select * into u from public.upload_sessions where id=old.session_id;
   if u.expires_at <= statement_timestamp() then return jsonb_build_object('error','upload_expired'); end if;
   return jsonb_build_object('uploadId',old.id,'bucket',u.storage_bucket,'path',u.storage_path,'sizeBytes',u.size_bytes);
 end if;
 if (select count(*) from private.postcard_buyer_uploads x join public.upload_sessions s on s.id=x.session_id
    where x.card_id=c.id and x.completed_at is null and s.expires_at>statement_timestamp())>=2 then
   return jsonb_build_object('error','too_many_uploads');
 end if;
 perform pg_advisory_xact_lock(hashtextextended('media-quota:'||c.account_id::text,0));
 select coalesce(sum(s.size_bytes),0) into reserved from public.upload_sessions s where s.account_id=c.account_id and s.status in ('pending','uploading','failed') and s.expires_at>statement_timestamp();
 storage_limit := private.effective_limit(c.account_id,'storage_limit_bytes');
 if storage_limit is not null and (select storage_used_bytes+reserved+size_bytes>storage_limit from public.accounts where id=c.account_id) then
   return jsonb_build_object('error','storage_limit_reached');
 end if;
 select coalesce(max(v),0)+1 into next_version from (
   select version v from public.media_assets where account_id=c.account_id and group_id=b.group_id and kind='video' and deleted_at is null
   union all select version v from public.upload_sessions where account_id=c.account_id and group_id=b.group_id and kind='video'
 ) versions;
 ext := case p_video->>'mimeType' when 'video/quicktime' then 'mov' when 'video/webm' then 'webm' else 'mp4' end;
 insert into public.upload_sessions(account_id,project_id,group_id,ar_item_id,kind,status,storage_bucket,storage_path,original_file_name,mime_type,size_bytes,version,idempotency_key,created_by,expires_at)
 values(c.account_id,b.project_id,b.group_id,c.ar_item_id,'video','uploading','videos-private',
   'accounts/'||c.account_id::text||'/projects/'||b.project_id::text||'/groups/'||b.group_id::text||'/uploads/'||p_request_id::text||'/v'||next_version::text||'/video.'||ext,
   p_video->>'name',p_video->>'mimeType',size_bytes,next_version,p_request_id,b.issued_by,statement_timestamp()+interval '2 hours') returning * into u;
 insert into private.postcard_buyer_uploads(id,card_id,session_id,display_mode,video_metadata,sha256)
 values(p_request_id,c.id,u.id,p_mode,p_video,p_video->>'sha256');
 update private.postcard_claims set latest_upload_id=p_request_id where card_id=c.id;
 return jsonb_build_object('uploadId',p_request_id,'bucket',u.storage_bucket,'path',u.storage_path,'sizeBytes',u.size_bytes);
end; $function$;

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
   'card',jsonb_build_object('publicToken',c.public_token,'templateCode',b.template_code,'title',b.name,'state',state,'mode',c.display_mode,'frame',frame,'videoViewport',c.video_viewport,
     'publicSlug',case when i.status='published' and i.deleted_at is null then i.public_slug else null end),
   'limits',jsonb_build_object('maxVideoBytes',least(104857600::bigint,coalesce(private.effective_limit(c.account_id,'max_video_size_bytes'),104857600)),
     'maxVideoSeconds',least(120::bigint,coalesce(private.effective_limit(c.account_id,'video_duration_limit_seconds'),120))),
   'owned',owned,'jobs',coalesce(jobs,'[]'::jsonb),
   '_previewAssetId',c.print_marker_asset_id,
   '_videoAssetId',case when owned then i.video_asset_id else null end
 );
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
 update public.postcard_cards set display_mode=x.display_mode,video_viewport=case when x.display_mode='full' then '{"x":0,"y":0,"width":1,"height":1}'::jsonb else frame end where id=c.id;
 update private.postcard_buyer_uploads set completed_at=statement_timestamp() where id=x.id;
 insert into public.audit_logs(account_id,actor_user_id,action,entity_type,entity_id,metadata)
 values(c.account_id,null,'postcard.buyer.video_submitted','postcard_cards',c.id,jsonb_build_object('actor','purchaser','mode',x.display_mode));
 return public.postcard_buyer_state(p_public_token,p_edit_hash);
end; $function$;

CREATE OR REPLACE FUNCTION public.postcard_buyer_publish(p_public_token text, p_edit_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.postcard_cards;
begin
 perform private.require_postcard_service();
 select * into c from public.postcard_cards where public_token=p_public_token for update;
 if not found or not exists(select 1 from private.postcard_claims where card_id=c.id and edit_token_hash=p_edit_hash) then return jsonb_build_object('error','invalid_card'); end if;
 perform private.require_active_postcard_work(c);
 if not private.work_allows_video(c.account_id,c.ar_item_id) then return jsonb_build_object('error','activation_unavailable'); end if;
 perform private.postcard_publish_ar_item(c.account_id,c.ar_item_id,'https://khanzama.ru/ar.photo',null);
 insert into public.audit_logs(account_id,actor_user_id,action,entity_type,entity_id,metadata)
 values(c.account_id,null,'postcard.buyer.published','postcard_cards',c.id,jsonb_build_object('actor','purchaser'));
 return public.postcard_buyer_state(p_public_token,p_edit_hash);
end; $function$;

CREATE OR REPLACE FUNCTION private.require_active_postcard_work(p_card postcard_cards)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare i public.ar_items;
begin
 perform private.require_postcard_service();
 select * into i from public.ar_items where id=p_card.ar_item_id and account_id=p_card.account_id for update;
 if not found or i.deleted_at is not null or i.status in ('archived','suspended')
   or not private.work_allows_video(p_card.account_id,p_card.ar_item_id)
   or not exists(select 1 from public.groups g join public.projects p on p.id=g.project_id and p.account_id=g.account_id
     where g.id=i.group_id and g.project_id=i.project_id and g.account_id=i.account_id
       and g.deleted_at is null and g.archived_at is null and p.deleted_at is null and p.status<>'archived') then
   raise exception 'Postcard work unavailable' using errcode='42501';
 end if;
end; $function$;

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
notify pgrst,'reload schema';
create or replace function public.postcard_get_shop_code(p_account_id uuid,p_shop_id uuid) returns text
language plpgsql security definer set search_path='' as $$
declare secret_code text;
begin
 if not (private.has_account_role(p_account_id,array['owner','manager']::public.member_role[])
   and private.member_has_permission(p_account_id,'edit')
   and exists(select from public.postcard_cards c join private.photo_credit_spends sp on sp.ar_item_id=c.ar_item_id and sp.single_purchase
       where c.shop_id=p_shop_id and c.account_id=p_account_id and private.work_allows_video(c.account_id,c.ar_item_id))) then
   perform private.require_postcard_manager(p_account_id);
 end if;
 select s.activation_pin into strict secret_code from private.postcard_shop_secrets s join public.postcard_shops shop on shop.id=s.shop_id
 where shop.account_id=p_account_id and shop.id=p_shop_id;
 insert into public.audit_logs(account_id,actor_user_id,action,entity_type,entity_id)
 values(p_account_id,auth.uid(),'postcard.shop.code_viewed','postcard_shops',p_shop_id);
 return secret_code;
end; $$;
