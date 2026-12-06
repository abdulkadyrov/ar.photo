-- Only studio-supplied templates are public. Recipient uploads use the existing private buckets.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('gift-library','gift-library',true,52428800,array['video/mp4','audio/mpeg','audio/mp4','audio/wav','audio/x-wav']);

create table public.gift_library (
  id uuid primary key,
  title text not null check (length(btrim(title)) between 1 and 100),
  kind text not null check (kind in ('video','audio')),
  path text not null unique check (
    (kind='video' and path=id::text||'/source.mp4') or
    (kind='audio' and path in (id::text||'/source.mp3',id::text||'/source.m4a',id::text||'/source.wav'))
  ),
  created_at timestamptz not null default now()
);
alter table public.gift_library enable row level security;
revoke all on public.gift_library from public,anon,authenticated;
grant select on public.gift_library to anon,authenticated;
grant insert(id,title,kind,path), delete on public.gift_library to authenticated;
create policy gift_library_read on public.gift_library for select to anon,authenticated using (true);

create function private.can_manage_gift_library() returns boolean language plpgsql stable security definer set search_path='' as $$
begin
  perform private.require_admin_mfa();
  return true;
exception when insufficient_privilege then return false;
end; $$;
revoke all on function private.can_manage_gift_library() from public,anon;
grant execute on function private.can_manage_gift_library() to authenticated;
create policy gift_library_insert on public.gift_library for insert to authenticated with check ((select private.can_manage_gift_library()));
create policy gift_library_delete on public.gift_library for delete to authenticated using ((select private.can_manage_gift_library()));
create policy gift_library_object_insert on storage.objects for insert to authenticated with check (
  bucket_id='gift-library' and name ~ '^[0-9a-f-]{36}/source\.(mp4|mp3|m4a|wav)$' and (select private.can_manage_gift_library())
);
create policy gift_library_object_select on storage.objects for select to authenticated using (bucket_id='gift-library' and (select private.can_manage_gift_library()));
create policy gift_library_object_delete on storage.objects for delete to authenticated using (
  bucket_id='gift-library' and (select private.can_manage_gift_library())
  and not exists(select from public.gift_library g where g.path=name)
);
create function private.audit_gift_library() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' then
    if not exists (select from storage.objects where bucket_id='gift-library' and name=new.path) then
      raise exception 'Missing media file' using errcode='23514';
    end if;
    perform private.write_admin_audit(null,'gift.media.added','gift_library',new.id::text,'Добавлен шаблон',jsonb_build_object('kind',new.kind));
  else
    perform private.write_admin_audit(null,'gift.media.removed','gift_library',old.id::text,'Удалён шаблон',jsonb_build_object('kind',old.kind));
  end if;
  return null;
end; $$;
revoke all on function private.audit_gift_library() from public,anon,authenticated;
create trigger audit_gift_library after insert or delete on public.gift_library for each row execute function private.audit_gift_library();
notify pgrst,'reload schema';
