-- PostgreSQL runs BEFORE triggers alphabetically. Classify the spend before applying free-demo limits.
alter trigger ar_items_public_demo_guard on public.ar_items rename to ar_items_trial_guard;
create or replace function private.enforce_public_demo_item() returns trigger
language plpgsql security definer set search_path = '' as $$
declare trial private.public_demo_trials;
begin
  if tg_op = 'UPDATE' and new.account_id is distinct from old.account_id and exists (
    select 1 from private.public_demo_trials where account_id in (old.account_id, new.account_id)
  ) then
    raise exception 'A demo work cannot move between accounts' using errcode = '23514';
  end if;
  if exists(select from private.photo_credit_spends sp where sp.ar_item_id=new.id and sp.account_id=new.account_id and sp.single_purchase) then
    return new;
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

-- Preserve the unused trial if a single purchase was registered before this migration.
update public.ar_items i set expires_at=null from private.public_demo_trials t, private.photo_credit_spends sp
where i.id=t.ar_item_id and i.account_id=t.account_id and sp.ar_item_id=i.id and sp.single_purchase and i.expires_at=t.expires_at;
update private.public_demo_trials t set ar_item_id=null,ready_at=null,expires_at=null
from private.photo_credit_spends sp where sp.ar_item_id=t.ar_item_id and sp.account_id=t.account_id and sp.single_purchase;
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
      and private.work_allows_video(root.account_id,root.id)
      and (exists(select from private.photo_credit_spends sp where sp.account_id=root.account_id and sp.ar_item_id=root.id and sp.single_purchase)
        or not exists(select from private.public_demo_trials d where d.account_id=root.account_id and d.upgraded_at is null
             and (d.ready_at is null or d.expires_at<=statement_timestamp())))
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
  where private.work_allows_video(i.account_id,i.id) and i.status = 'published'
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
