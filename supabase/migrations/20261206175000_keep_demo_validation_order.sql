alter trigger ar_items_trial_guard on public.ar_items rename to ar_items_public_demo_guard;
create or replace function private.enforce_public_demo_item() returns trigger
language plpgsql security definer set search_path = '' as $$
declare trial private.public_demo_trials;
begin
  if tg_op = 'UPDATE' and new.account_id is distinct from old.account_id and exists (
    select 1 from private.public_demo_trials where account_id in (old.account_id, new.account_id)
  ) then
    raise exception 'A demo work cannot move between accounts' using errcode = '23514';
  end if;
  if tg_op='INSERT' then
    perform 1 from private.photo_credit_wallets where account_id=new.account_id and single_remaining>0 for update;
    if found and private.single_access(new.account_id) then return new; end if;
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
