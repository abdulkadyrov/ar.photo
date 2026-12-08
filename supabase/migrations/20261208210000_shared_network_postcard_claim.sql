-- A shared network can activate independent cards. Keep the existing allowance
-- of ten invalid credentials per network per ten minutes across all cards.
create function public.postcard_buyer_claim_from_network(
  p_public_token text, p_shop_code text, p_edit_hash text, p_network_bucket text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  result jsonb;
begin
  perform private.require_postcard_service();
  if p_network_bucket is null or p_network_bucket !~ '^ip:[a-f0-9]{64}$' then
    raise exception 'Invalid network bucket' using errcode = '22023';
  end if;
  -- Serialize the check and failed-attempt accounting for this network only.
  perform pg_advisory_xact_lock(hashtextextended(p_network_bucket, 0));
  if exists (
    select 1 from private.public_manifest_rate_limits
    where bucket_key = p_network_bucket and request_count >= 10
      and window_started_at > statement_timestamp() - interval '10 minutes'
  ) then
    return jsonb_build_object('error', 'rate_limited');
  end if;
  result := public.postcard_buyer_claim(p_public_token, p_shop_code, p_edit_hash);
  if result->>'error' = 'invalid_card' then
    perform public.consume_public_manifest_rate_limit(p_network_bucket, 10, 600);
  end if;
  return result;
end;
$$;
revoke all on function public.postcard_buyer_claim_from_network(text,text,text,text) from public, anon, authenticated;
grant execute on function public.postcard_buyer_claim_from_network(text,text,text,text) to service_role;
notify pgrst,'reload schema';
