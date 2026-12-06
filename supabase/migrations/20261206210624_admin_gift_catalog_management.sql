alter table private.gift_catalog
  add column archived boolean not null default false,
  add column category_cover text check (octet_length(category_cover) between 1 and 70000);

update private.gift_catalog
set category_cover = replace(cover, '-cover.webp', '-category.webp')
where cover in ('gift-catalog/kinder-cover.webp', 'gift-catalog/cola-cover.webp',
                'gift-catalog/alpen-cover.webp', 'gift-catalog/alenka-cover.webp');

create or replace function public.gift_catalog_list()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'format', format, 'category', category, 'title', title, 'cover', cover,
    'categoryCover', category_cover, 'featured', featured, 'version', version
  ) order by case format when 'Kinder' then 1 when 'Coca-Cola' then 2
    when 'Alpen Gold' then 3 when 'Алёнка' then 4 else 5 end, format), '[]'::jsonb)
  from private.gift_catalog where not archived;
$$;

create or replace function public.gift_catalog_materials(p_format text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('reference', reference, 'mockup', mockup, 'prompt', prompt, 'version', version)
  from private.gift_catalog where format = p_format and not archived;
$$;

drop function public.admin_save_gift_catalog(text,text,text,boolean,text,text,text,text,integer);
create function public.admin_save_gift_catalog(
  p_format text, p_category text, p_title text, p_featured boolean,
  p_cover text, p_reference text, p_mockup text, p_prompt text,
  p_version integer, p_category_cover text default null
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  f text := btrim(p_format);
  ver integer;
  item text;
begin
  perform private.require_admin_mfa();
  foreach item in array array[p_cover, p_reference, p_mockup, coalesce(p_category_cover, p_cover)] loop
    if item is null or not (
      item ~ '^gift-catalog/(kinder|cola|alpen|alenka)-(reference|mockup|cover|category)\.webp$' or
      (starts_with(item,'data:image/webp;base64,UklGR') and length(item) <= 2000000)
    ) then raise exception 'Invalid catalogue image' using errcode = '22023'; end if;
  end loop;
  if p_version = 0 then
    insert into private.gift_catalog as g (format, category, title, featured, cover, category_cover, reference, mockup, prompt)
    values (f, btrim(p_category), btrim(p_title), p_featured, p_cover, p_category_cover, p_reference, p_mockup, btrim(p_prompt))
    on conflict (format) do update set
      category = excluded.category, title = excluded.title, featured = excluded.featured,
      cover = excluded.cover, category_cover = excluded.category_cover,
      reference = excluded.reference, mockup = excluded.mockup, prompt = excluded.prompt,
      archived = false, version = g.version + 1
    where g.archived returning version into ver;
  else
    update private.gift_catalog
    set category = btrim(p_category), title = btrim(p_title), featured = p_featured, cover = p_cover,
        category_cover = coalesce(p_category_cover, category_cover), reference = p_reference,
        mockup = p_mockup, prompt = btrim(p_prompt), version = version + 1
    where format = f and version = p_version and not archived returning version into ver;
  end if;
  if ver is null then raise exception 'Catalogue revision changed' using errcode = '40001'; end if;
  perform private.write_admin_audit(null, 'gift.catalog.saved', 'gift_catalog', f,
    'Обновлены материалы каталога подарков', jsonb_build_object('version', ver));
  return ver;
end; $$;

create function public.admin_delete_gift_catalog(p_format text, p_version integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare ver integer;
begin
  perform private.require_admin_mfa();
  update private.gift_catalog set archived = true, version = version + 1
  where format = p_format and version = p_version and not archived returning version into ver;
  if ver is null then raise exception 'Catalogue revision changed' using errcode = '40001'; end if;
  perform private.write_admin_audit(null, 'gift.catalog.removed', 'gift_catalog', p_format,
    'Карточка убрана из каталога подарков', jsonb_build_object('version', ver));
  return true;
end; $$;

revoke all on function public.admin_save_gift_catalog(text,text,text,boolean,text,text,text,text,integer,text),
  public.admin_delete_gift_catalog(text,integer) from public, anon;
grant execute on function public.admin_save_gift_catalog(text,text,text,boolean,text,text,text,text,integer,text),
  public.admin_delete_gift_catalog(text,integer) to authenticated;
