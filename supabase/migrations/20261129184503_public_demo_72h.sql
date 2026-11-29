-- One new self-service work, with 72 hours measured from the first successful preparation.
-- Existing accounts/plans/credits and printed QR codes are intentionally unchanged.
insert into public.subscription_plans (
  code, name, description, storage_limit_bytes, project_limit, group_limit,
  ar_item_limit, video_duration_limit_seconds, max_video_size_bytes, team_limit,
  is_active, duration_days, price_kopecks, product_kind
) values (
  'demo_72h', 'Демо на 3 дня', 'Одна AR-работа. 72 часа с момента готовности, с отметкой KHANZAMA Демо.',
  104857600, 1, 1, 1, 120, 15728640, 1, true, 3, 0, 'subscription'
) on conflict(code) do nothing;

create table private.public_demo_trials (
  owner_user_id uuid primary key references auth.users(id) on delete cascade,
  account_id uuid unique references public.accounts(id) on delete set null,
  -- Deliberately no foreign key: deletion must not refund a demo or restart its clock.
  ar_item_id uuid unique,
  allocated_at timestamptz not null default statement_timestamp(),
  ready_at timestamptz,
  expires_at timestamptz,
  upgraded_at timestamptz,
  constraint public_demo_clock_valid check (
    (ready_at is null and expires_at is null) or
    (ready_at is not null and expires_at = ready_at + interval '72 hours')
  )
);
alter table private.public_demo_trials enable row level security;
revoke all on private.public_demo_trials from public, anon, authenticated;

-- Trigger-only authority, independent of client metadata and of mutable work fields.
create function private.enforce_public_demo_item() returns trigger
language plpgsql security definer set search_path = '' as $$
declare trial private.public_demo_trials;
begin
  if tg_op = 'UPDATE' and new.account_id is distinct from old.account_id and exists (
    select 1 from private.public_demo_trials where account_id in (old.account_id, new.account_id)
  ) then
    raise exception 'A demo work cannot move between accounts' using errcode = '23514';
  end if;
  select * into trial from private.public_demo_trials where account_id = new.account_id for update;
  if not found or trial.upgraded_at is not null then return new; end if;
  if trial.ar_item_id is not null and trial.ar_item_id <> new.id then
    raise exception 'Free demo has already been used' using errcode = '23514', detail = 'demo_already_used';
  end if;
  if trial.ar_item_id is null then
    update private.public_demo_trials set ar_item_id = new.id where owner_user_id = trial.owner_user_id;
  end if;
  if new.status in ('ready', 'published') and trial.ready_at is null then
    trial.ready_at := statement_timestamp();
    trial.expires_at := trial.ready_at + interval '72 hours';
    update private.public_demo_trials set ready_at = trial.ready_at, expires_at = trial.expires_at
    where owner_user_id = trial.owner_user_id;
    update public.subscriptions set starts_at = trial.ready_at, expires_at = trial.expires_at,
      grace_period_ends_at = trial.expires_at where account_id = new.account_id;
  end if;
  if new.status = 'published' and trial.expires_at <= statement_timestamp()
    and (tg_op = 'INSERT' or old.status <> 'published') then
    raise exception 'Free demo has expired' using errcode = '23514', detail = 'demo_expired';
  end if;
  new.expires_at := trial.expires_at;
  return new;
end; $$;
revoke all on function private.enforce_public_demo_item() from public, anon, authenticated;
create trigger ar_items_public_demo_guard before insert or update on public.ar_items
for each row execute function private.enforce_public_demo_item();

-- A trusted existing plan-assignment flow upgrades the same work and QR in place.
-- Adding credits alone never turns a trial into permanent publication.
create function private.upgrade_public_demo_subscription() returns trigger
language plpgsql security definer set search_path = '' as $$
declare trial private.public_demo_trials;
begin
  if new.plan_id is not distinct from old.plan_id then return new; end if;
  if exists(select 1 from public.subscription_plans where id = new.plan_id and code <> 'demo_72h'
    and product_kind = 'subscription') then
    select * into trial from private.public_demo_trials where account_id = new.account_id for update;
    if found and trial.upgraded_at is null then
      update private.public_demo_trials set upgraded_at = statement_timestamp()
      where owner_user_id = trial.owner_user_id;
      update public.ar_items set expires_at = null
      where id = trial.ar_item_id and account_id = new.account_id and expires_at = trial.expires_at;
    end if;
  end if;
  return new;
end; $$;
revoke all on function private.upgrade_public_demo_subscription() from public, anon, authenticated;
create trigger subscriptions_upgrade_public_demo after update of plan_id on public.subscriptions
for each row execute function private.upgrade_public_demo_subscription();

create function public.get_account_demo_status(p_account_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare trial private.public_demo_trials;
begin
  if auth.uid() is null or not private.has_account_access(p_account_id) then
    raise exception 'Account access required' using errcode = '42501';
  end if;
  select * into trial from private.public_demo_trials where account_id = p_account_id;
  return jsonb_build_object(
    'eligible', trial.owner_user_id is not null and trial.upgraded_at is null,
    'isDemo', trial.owner_user_id is not null and trial.upgraded_at is null,
    'itemId', trial.ar_item_id, 'readyAt', trial.ready_at, 'expiresAt', trial.expires_at,
    'expired', trial.upgraded_at is null and coalesce(trial.expires_at <= statement_timestamp(), false),
    'upgraded', trial.upgraded_at is not null
  );
end; $$;
revoke all on function public.get_account_demo_status(uuid) from public, anon, authenticated;
grant execute on function public.get_account_demo_status(uuid) to authenticated;

-- Used only by the trusted manifest endpoint, including when playback source is expired.
create function public.get_public_demo_metadata(p_public_slug text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select jsonb_build_object('isDemo', d.upgraded_at is null,
      'expiresAt', case when d.upgraded_at is null then d.expires_at else null end,
      'expired', d.upgraded_at is null and coalesce(d.expires_at <= statement_timestamp(), false),
      'upgraded', d.upgraded_at is not null)
    from public.ar_items i join private.public_demo_trials d on d.ar_item_id = i.id and d.account_id = i.account_id
    join public.accounts a on a.id = i.account_id
    where p_public_slug ~ '^[a-f0-9]{36}$' and i.public_slug = p_public_slug
      and i.status = 'published' and i.visibility = 'public' and i.published_at is not null
      and i.deleted_at is null and a.status = 'active'
    limit 1
  ), '{}'::jsonb);
$$;
revoke all on function public.get_public_demo_metadata(text) from public, anon, authenticated;
grant execute on function public.get_public_demo_metadata(text) to service_role;

create or replace function public.bootstrap_self_service_account()
returns public.accounts
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  caller auth.users;
  trial_plan_id uuid;
  account_name text;
  account_slug text;
  existing_account public.accounts;
  created_account public.accounts;
begin
  if caller_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select u.* into caller
  from auth.users u
  where u.id = caller_id;

  if not found or caller.email_confirmed_at is null then
    raise exception 'Email confirmation required' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('self-service-account:' || caller_id::text, 0)
  );

  select a.* into existing_account
  from public.accounts a
  where a.owner_user_id = caller_id
    and a.status <> 'closed'
  limit 1;
  if found then
    return existing_account;
  end if;

  -- The ledger survives work/account deletion. A closed workspace does not reset a free trial.
  if exists(select 1 from private.public_demo_trials where owner_user_id = caller_id) then
    raise exception 'Free demo has already been allocated' using errcode = '23514', detail = 'demo_already_used';
  end if;

  select p.id into trial_plan_id
  from public.subscription_plans p
  where p.code = 'demo_72h'
    and p.is_active;
  if trial_plan_id is null then
    raise exception 'Self-service trial is unavailable' using errcode = '55000';
  end if;

  account_name := left(
    coalesce(
      nullif(btrim(caller.raw_user_meta_data ->> 'account_name'), ''),
      nullif(btrim(caller.raw_user_meta_data ->> 'full_name'), ''),
      nullif(split_part(coalesce(caller.email, ''), '@', 1), ''),
      'AR Photo workspace'
    ),
    120
  );
  account_slug := trim(both '-' from left(
    regexp_replace(lower(account_name), '[^a-z0-9]+', '-', 'g'),
    28
  ));
  if char_length(account_slug) < 3 then
    account_slug := 'workspace';
  end if;
  account_slug := account_slug || '-' || replace(caller_id::text, '-', '');

  insert into public.accounts (name, slug, owner_user_id)
  values (account_name, account_slug, caller_id)
  returning * into created_account;

  insert into private.public_demo_trials(owner_user_id, account_id)
  values (caller_id, created_account.id);

  update public.profiles
  set account_id = created_account.id,
      is_active = true,
      full_name = coalesce(
        nullif(btrim(caller.raw_user_meta_data ->> 'full_name'), ''),
        full_name
      )
  where id = caller_id;

  insert into public.account_members (
    account_id,
    user_id,
    role,
    permissions,
    is_active,
    accepted_at
  ) values (
    created_account.id,
    caller_id,
    'owner',
    '{}'::jsonb,
    true,
    statement_timestamp()
  );

  insert into public.subscriptions (
    account_id,
    plan_id,
    status,
    starts_at,
    expires_at,
    grace_period_ends_at
  ) values (
    created_account.id,
    trial_plan_id,
    'trial',
    statement_timestamp(),
    null,
    null
  );

  return created_account;
end;
$$;

revoke all on function public.bootstrap_self_service_account() from public, anon, authenticated;
grant execute on function public.bootstrap_self_service_account() to authenticated;

create or replace function public.get_public_ar_manifest_source(p_public_slug text)
returns table (
  target_index integer,
  title text,
  marker_width integer,
  marker_height integer,
  autoplay boolean,
  loop_video boolean,
  marker_lost_behavior public.marker_lost_behavior,
  audio_default text,
  fallback_enabled boolean,
  tracking_bucket text,
  tracking_path text,
  video_bucket text,
  video_path text,
  poster_bucket text,
  poster_path text
)
language sql
stable
security definer
set search_path = ''
as $$
  with bundle_root as (
    select root.account_id, root.id, root.qr_bundle_id
    from public.ar_items root
    join public.accounts a on a.id = root.account_id
    join public.subscriptions s on s.account_id = root.account_id
    where p_public_slug ~ '^[a-f0-9]{36}$'
      and root.public_slug = p_public_slug
      and root.status = 'published'
      and root.visibility = 'public'
      and root.published_at is not null
      and root.deleted_at is null
      and (root.expires_at is null or root.expires_at > statement_timestamp())
      and a.status = 'active'
      -- Immutable private trial clock is authoritative even if a trusted maintenance tool
      -- changes ar_items.expires_at or subscription grace dates.
      and not exists (
        select 1 from private.public_demo_trials d
        where d.account_id = root.account_id and d.upgraded_at is null
          and (d.ready_at is null or d.expires_at <= statement_timestamp())
      )
      and (
        (s.status in ('trial', 'active') and (s.expires_at is null or s.expires_at > statement_timestamp()))
        or (s.status = 'grace_period' and s.grace_period_ends_at > statement_timestamp())
      )
    limit 1
  )
  select
    (row_number() over (order by (i.id = root.id) desc, i.created_at, i.id) - 1)::integer as target_index,
    i.title,
    i.marker_width,
    i.marker_height,
    i.autoplay,
    i.loop_video,
    i.marker_lost_behavior,
    i.audio_default,
    i.fallback_enabled,
    'generated-private'::text as tracking_bucket,
    i.tracking_dataset_path as tracking_path,
    video.storage_bucket as video_bucket,
    video.storage_path as video_path,
    'generated-private'::text as poster_bucket,
    i.video_thumbnail_path as poster_path
  from bundle_root root
  join public.ar_items i
    on i.account_id = root.account_id
   and i.qr_bundle_id = root.qr_bundle_id
  join public.media_assets video
    on video.id = i.video_asset_id
   and video.account_id = i.account_id
   and video.kind = 'video'
   and video.deleted_at is null
  where i.status = 'published'
    and i.visibility = 'public'
    and i.published_at is not null
    and i.deleted_at is null
    and (i.expires_at is null or i.expires_at > statement_timestamp())
    and i.tracking_status = 'ready'
    and i.tracking_dataset_path is not null
    and i.video_thumbnail_path is not null
    and i.marker_width > 0
    and i.marker_height > 0
  order by target_index
  limit 50;
$$;
