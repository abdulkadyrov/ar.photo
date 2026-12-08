alter table public.gift_library add column orientation text
  check (orientation is null or (kind = 'video' and orientation in ('portrait','landscape','square')));
grant insert(orientation) on public.gift_library to authenticated;
-- Editorial actions are audited. The technical backfill only derives orientation from the existing file.
drop trigger audit_gift_library_edit on public.gift_library;
create trigger audit_gift_library_edit after update of title, group_id on public.gift_library
  for each row when (old.title is distinct from new.title or old.group_id is distinct from new.group_id)
  execute function private.audit_gift_library_edit();
notify pgrst, 'reload schema';
