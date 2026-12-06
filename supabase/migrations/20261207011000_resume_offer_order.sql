create function public.pending_single_work_offer(p_account uuid) returns uuid
language sql stable security definer set search_path='' as $$
 select o.id from private.single_work_offers f
 join private.online_work_orders o on o.id=f.claimed_order and o.account_id=f.account_id
 where f.account_id=p_account and o.state='pending'
 and private.has_account_role(p_account,array['owner','manager']::public.member_role[])
$$;
revoke all on function public.pending_single_work_offer(uuid) from public,anon;
grant execute on function public.pending_single_work_offer(uuid) to authenticated;
