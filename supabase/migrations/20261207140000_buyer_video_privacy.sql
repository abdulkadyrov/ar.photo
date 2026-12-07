create table private.postcard_upload_actors (
 upload_id uuid primary key references private.postcard_buyer_uploads(id),
 partner_id uuid references auth.users(id)
);
revoke all on private.postcard_upload_actors from public,anon,authenticated,service_role;

create function public.postcard_start_upload_with_actor(p_public_token text,p_edit_hash text,p_request_id uuid,p_mode text,p_video jsonb,p_actor uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; existing boolean; card public.postcard_cards;
begin
 perform private.require_postcard_service();
 select * into card from public.postcard_cards where public_token=p_public_token for update;
 existing:=exists(select from private.postcard_buyer_uploads where id=p_request_id);
 result:=public.postcard_buyer_start_upload(p_public_token,p_edit_hash,p_request_id,p_mode,p_video);
 if not existing and result->>'uploadId' is not null then
   if p_actor is not null and not exists(select from public.account_members where account_id=card.account_id and user_id=p_actor and is_active and role in ('owner','manager')) then
     p_actor:=null;
   end if;
   insert into private.postcard_upload_actors values(p_request_id,p_actor) on conflict do nothing;
 end if;
 return result;
end;
$$;
revoke all on function public.postcard_start_upload_with_actor(text,text,uuid,text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.postcard_start_upload_with_actor(text,text,uuid,text,jsonb,uuid) to service_role;

create function private.is_buyer_video_path(p_path text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(
 select from private.postcard_buyer_uploads b
 join public.upload_sessions u on u.id=b.session_id
 left join private.postcard_upload_actors a on a.upload_id=b.id
 where a.partner_id is null and (
 p_path=u.storage_path or exists(
 select from public.processing_jobs j where j.ar_item_id=u.ar_item_id
 and j.type='video_transcode' and j.input_metadata->>'path'=u.storage_path
 and p_path like 'accounts/'||u.account_id::text||'/projects/'||u.project_id::text||'/groups/'||u.group_id::text||'/items/'||u.ar_item_id::text||'/v'||(j.input_metadata->>'revision')||'/%'
 and (p_path like '%/video/%' or p_path like '%/thumbnail/%')
 )))
$$;
revoke all on function private.is_buyer_video_path(text) from public,anon;
grant execute on function private.is_buyer_video_path(text) to authenticated;
create policy protect_buyer_objects on storage.objects as restrictive for select to authenticated
using (not private.is_buyer_video_path(name));
create policy protect_buyer_assets on public.media_assets as restrictive for select to authenticated
using (not private.is_buyer_video_path(storage_path));
create policy protect_buyer_jobs on public.processing_jobs as restrictive for select to authenticated
using (type in ('marker_analysis','marker_compilation') or not private.is_buyer_video_path(input_metadata->>'path'));
create policy protect_buyer_sessions on public.upload_sessions as restrictive for select to authenticated
using (not private.is_buyer_video_path(storage_path));
