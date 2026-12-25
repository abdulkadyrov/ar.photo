-- Client request counts can include retries. Only Auth knows how many users were created.
create or replace function public.admin_security_registrations()
returns bigint language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_admin_mfa();
  return (select count(*) from auth.users
           where created_at >= now() - interval '24 hours' and not is_anonymous);
end;
$$;
revoke all on function public.admin_security_registrations() from public, anon, authenticated;
grant execute on function public.admin_security_registrations() to authenticated;
notify pgrst, 'reload schema';
