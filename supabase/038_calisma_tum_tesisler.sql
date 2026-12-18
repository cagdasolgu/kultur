-- 038: Çalışma alanı yalnız kütüphanelerde değil, tüm tesislerde (Pancar Deposu vb.) olabilir
create or replace function public.study_my_venues()
returns table(venue_id bigint, venue_name text)
language sql stable security definer set search_path = '' as $$
  select v.id, v.name from public.venues v
   where (v.is_active or exists (select 1 from public.rooms r where r.venue_id = v.id and r.study_open)) and public.study_can_venue(v.id)
   order by v.name;
$$;

-- Personelin yönetebildiği çalışma odaları (çalışma alanı olarak açık ya da bir kez açılmış odalar)
create or replace function public.study_my_rooms()
returns table(room_id bigint, room_name text, venue_id bigint, venue_name text, study_open boolean)
language sql stable security definer set search_path = '' as $$
  select r.id, r.name, v.id, v.name, r.study_open
    from public.rooms r join public.venues v on v.id = r.venue_id
   where (r.study_open or exists (select 1 from public.study_settings s where s.room_id = r.id)) and public.can_manage_study(r.id)
   order by v.name, r.sort, r.name;
$$;

/** Bir tesisin çalışma alanı olarak açılmamış odaları (mevcut odayı açmak için) */
create or replace function public.study_venue_rooms(p_venue bigint)
returns table(room_id bigint, room_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.study_can_venue(p_venue) then raise exception 'Yetkiniz yok.'; end if;
  return query select r.id, r.name from public.rooms r
    where r.venue_id = p_venue and not r.study_open and not exists (select 1 from public.study_settings s where s.room_id = r.id)
    order by r.sort, r.name;
end $$;
revoke execute on function public.study_venue_rooms(bigint) from public, anon;
grant execute on function public.study_venue_rooms(bigint) to authenticated;
