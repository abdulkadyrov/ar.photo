create table public.gift_library_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 80)
);
create unique index gift_library_groups_name_unique on public.gift_library_groups (lower(name));
alter table public.gift_library_groups enable row level security;
revoke all on public.gift_library_groups from public, anon, authenticated;
grant select on public.gift_library_groups to anon, authenticated;
grant insert(name), update(name) on public.gift_library_groups to authenticated;
create policy gift_library_groups_read on public.gift_library_groups for select to anon, authenticated using (true);
create policy gift_library_groups_create on public.gift_library_groups for insert to authenticated
  with check ((select private.can_manage_gift_library()));
create policy gift_library_groups_edit on public.gift_library_groups for update to authenticated
  using ((select private.can_manage_gift_library())) with check ((select private.can_manage_gift_library()));

alter table public.gift_library add column group_id uuid references public.gift_library_groups(id);
create index gift_library_group_id_idx on public.gift_library(group_id);
grant insert(group_id), update(title, group_id) on public.gift_library to authenticated;
create policy gift_library_edit on public.gift_library for update to authenticated
  using ((select private.can_manage_gift_library())) with check ((select private.can_manage_gift_library()));

create function private.audit_gift_library_edit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'gift_library_groups' then
    perform private.write_admin_audit(null, 'gift.media.group.' || lower(tg_op), tg_table_name, new.id::text,
      'Сохранена группа медиабиблиотеки', '{}'::jsonb);
  else
    perform private.write_admin_audit(null, 'gift.media.edited', tg_table_name, new.id::text,
      'Изменены данные шаблона', jsonb_build_object('group_id', new.group_id));
  end if;
  return null;
end; $$;
revoke all on function private.audit_gift_library_edit() from public, anon, authenticated;
create trigger audit_gift_library_groups after insert or update on public.gift_library_groups
  for each row execute function private.audit_gift_library_edit();
create trigger audit_gift_library_edit after update on public.gift_library
  for each row when (old.* is distinct from new.*) execute function private.audit_gift_library_edit();

notify pgrst, 'reload schema';
