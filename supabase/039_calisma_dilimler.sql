-- 039: Rezervasyon biçimi oda bazında: serbest (başlangıç–bitiş) ya da personelin tanımladığı sabit dilimler (ör. yarım gün)
alter table public.study_settings
  add column if not exists booking_mode text not null default 'serbest' check (booking_mode in ('serbest', 'dilim')),
  add column if not exists slots jsonb not null default '[{"label":"Sabah","start":"09:00","end":"13:00"},{"label":"Öğleden sonra","start":"13:00","end":"17:00"},{"label":"Akşam","start":"17:00","end":"21:00"}]'::jsonb
    check (jsonb_typeof(slots) = 'array' and jsonb_array_length(slots) between 1 and 12);

create or replace function public.study_check(p_user uuid, p_room bigint, p_start timestamptz, p_end timestamptz, p_skip_past boolean default false)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  st public.study_settings; hr public.study_hours;
  ls timestamp := p_start at time zone 'Europe/Istanbul';
  le timestamp := p_end at time zone 'Europe/Istanbul';
  dur int := (extract(epoch from (p_end - p_start)) / 60)::int;
  ban timestamptz; used int;
begin
  if not exists (select 1 from public.rooms where id = p_room and study_open) then return 'Bu alan çalışma rezervasyonuna açık değil.'; end if;
  select * into st from public.study_settings where room_id = p_room;
  if st.room_id is null or not st.is_open then return 'Bu çalışma alanında rezervasyon şu an kapalı.'; end if;
  select max(until) into ban from public.study_bans where user_id = p_user and until > now();
  if ban is not null then return format('Rezervasyon yapma hakkınız %s tarihine kadar askıya alındı.', to_char(ban at time zone 'Europe/Istanbul', 'DD.MM.YYYY HH24:MI')); end if;
  if p_end <= p_start then return 'Bitiş saati başlangıçtan sonra olmalı.'; end if;
  if ls::date > (now() at time zone 'Europe/Istanbul')::date + st.days_ahead then
    return format('En fazla %s gün sonrası için rezervasyon yapılabilir.', st.days_ahead); end if;
  select * into hr from public.study_hours where room_id = p_room and weekday = extract(isodow from ls)::int;
  if hr.room_id is null or not hr.is_open or le::date <> ls::date then return 'Çalışma alanı bu gün kapalı.'; end if;

  if st.booking_mode = 'dilim' then
    if not exists (select 1 from jsonb_array_elements(st.slots) s
                    where (s->>'start')::time = ls::time and (s->>'end')::time = le::time) then
      return 'Lütfen tanımlı zaman dilimlerinden birini seçin.'; end if;
    if not p_skip_past and p_end <= now() + interval '15 minutes' then return 'Bu zaman dilimi bitmek üzere ya da geçmiş.'; end if;
  else
    if extract(minute from ls)::int % 15 <> 0 or extract(minute from le)::int % 15 <> 0 then return 'Saatler 15 dakikalık aralıklarla seçilmeli.'; end if;
    if not p_skip_past and p_end <= now() then return 'Geçmiş bir saat seçilemez.'; end if;
    if not p_skip_past and p_start < now() - interval '15 minutes' then return 'Başlangıç saati geçmiş.'; end if;
    if dur < st.min_booking_min then return format('En kısa süre %s dakika.', st.min_booking_min); end if;
    if dur > st.max_booking_min then return format('Tek rezervasyon en fazla %s saat %s dakika olabilir.', st.max_booking_min / 60, st.max_booking_min % 60); end if;
    if ls::time < hr.opens or le::time > hr.closes then return 'Seçilen saat çalışma alanının açık olduğu saatlerin dışında.'; end if;
  end if;

  used := public.study_week_minutes(p_user, p_start);
  if used + dur > st.week_hours * 60 then
    return format('Haftalık %s saatlik kotanızı aşıyor (bu hafta kullanılan: %s sa %s dk).', st.week_hours, used / 60, used % 60); end if;
  return null;
end $$;
revoke execute on function public.study_check(uuid, bigint, timestamptz, timestamptz, boolean) from public, anon, authenticated;
