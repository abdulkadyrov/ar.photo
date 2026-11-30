alter table private.referral_partners add column whatsapp_phone text
  check (whatsapp_phone = '' or whatsapp_phone ~ '^\+[1-9][0-9]{7,14}$');

create or replace function private.referral_partner_json(p private.referral_partners) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('id',p.id,'accountId',p.account_id,'name',p.name,'code',p.code,
 'rateBps',p.rate_bps,'isActive',p.is_active,'createdAt',p.created_at,
 'accountName',(select name from public.accounts where id=p.account_id),
 'whatsappPhone',nullif(coalesce(p.whatsapp_phone, (select case when u.raw_user_meta_data->>'whatsapp_phone' ~ '^\+[1-9][0-9]{7,14}$' then u.raw_user_meta_data->>'whatsapp_phone' end from auth.users u where u.id=p.owner_user_id)),''),
 'referralCount',(select count(*) from private.referral_accounts where partner_id=p.id));
$$;
create function public.admin_save_referral_partner(
  p_account_id uuid, p_name text, p_code text, p_rate_bps integer, p_is_active boolean, p_whatsapp_phone text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare saved private.referral_partners;
begin
  perform private.require_admin_mfa();
  if p_whatsapp_phone is not null and p_whatsapp_phone <> ''
    and p_whatsapp_phone !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'Invalid WhatsApp phone' using errcode='22023';
  end if;
  perform public.admin_upsert_referral_partner(p_account_id,p_name,p_code,p_rate_bps,p_is_active);
  if p_whatsapp_phone is not null then
    update private.referral_partners set whatsapp_phone=p_whatsapp_phone where account_id=p_account_id;
  end if;
  select * into strict saved from private.referral_partners where account_id=p_account_id;
  return private.referral_partner_json(saved);
end;
$$;
revoke all on function public.admin_save_referral_partner(uuid,text,text,integer,boolean,text) from public,anon,authenticated;
grant execute on function public.admin_save_referral_partner(uuid,text,text,integer,boolean,text) to authenticated;

-- Remove only the paused, unused record created during the previous live check.
delete from private.referral_partners p
where p.code='qa-20261130' and p.name='[QA] Проверка блогеров'
  and not p.is_active and p.rate_bps=0
  and not exists (select 1 from private.referral_accounts r where r.partner_id=p.id)
  and not exists (select 1 from private.referral_signup_attributions r where r.partner_id=p.id)
  and not exists (select 1 from private.referral_payments r where r.partner_id=p.id)
  and not exists (select 1 from private.referral_settlements r where r.partner_id=p.id);
