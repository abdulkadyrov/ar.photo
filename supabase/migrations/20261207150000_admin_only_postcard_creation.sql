create function private.check_postcard_creation_admin() returns trigger
language plpgsql security definer set search_path='' as $$
declare kind text;
begin
 select product_type into kind from public.postcard_batches where id=new.id;
 if found and not coalesce(starts_with(kind,'Именной подарок · '),false)
 and not private.is_superadmin() then
   raise exception 'Создание AR-открыток временно доступно только администратору платформы' using errcode='42501';
 end if;
 return null;
end;
$$;
revoke all on function private.check_postcard_creation_admin() from public,anon,authenticated;
create constraint trigger admin_only_postcard_creation after insert on public.postcard_batches
deferrable initially deferred for each row execute function private.check_postcard_creation_admin();
