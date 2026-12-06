create table private.newsletter_consents (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  consent_version text not null,
  requested_at timestamptz not null default now(),
  unsubscribed_at timestamptz,
  unsubscribe_token uuid not null unique default gen_random_uuid()
);
alter table private.newsletter_consents enable row level security;
revoke all on private.newsletter_consents from public, anon, authenticated;

create function private.capture_newsletter_consent() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email is not null and new.raw_user_meta_data->>'newsletter_consent' = 'news-v1' then
    insert into private.newsletter_consents(user_id,email,consent_version)
      values(new.id,new.email,'news-v1');
  end if;
  return new;
end;
$$;
revoke all on function private.capture_newsletter_consent() from public,anon,authenticated;
create trigger capture_newsletter_consent after insert on auth.users
for each row execute function private.capture_newsletter_consent();

create view private.newsletter_recipients as
select c.user_id,c.email,c.unsubscribe_token
from private.newsletter_consents c join auth.users u on u.id=c.user_id and u.email=c.email
where c.unsubscribed_at is null and u.email_confirmed_at is not null and u.deleted_at is null;

create function public.unsubscribe_newsletter(p_token uuid) returns void
language sql security definer set search_path = '' as $$
  update private.newsletter_consents set unsubscribed_at=now()
  where unsubscribe_token=p_token and unsubscribed_at is null;
$$;
revoke all on function public.unsubscribe_newsletter(uuid) from public,anon,authenticated;
grant execute on function public.unsubscribe_newsletter(uuid) to service_role;
notify pgrst,'reload schema';
