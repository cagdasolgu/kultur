-- =====================================================================
-- 011: 23 Nisan Müzik Stüdyosu — çevrimiçi randevu
-- 010'dan SONRA çalıştırılır.
--   Hizmetler (Prova 1/2 saat, Kayıt 1 saat), haftalık çalışma saatleri, kapalı gün/saatler,
--   randevular (çakışma veritabanında engellenir), boş saat sorgusu ve randevu/iptal işlemleri.
--   Randevu talebi "bekliyor" olarak düşer; stüdyo görevlisi onaylayınca kesinleşir.
-- =====================================================================

create extension if not exists btree_gist with schema extensions;

-- Ayarlar (tek satır)
create table public.studio_settings (
  id              int primary key default 1 check (id = 1),
  title           text not null default '23 Nisan Müzik Stüdyosu',
  info            text,
  is_open         boolean not null default true,      -- randevu alımı açık mı
  shared_rooms    boolean not null default true,      -- true: tüm hizmetler tek takvim (aynı anda tek randevu)
  slot_minutes    int not null default 60 check (slot_minutes in (30, 60)),
  lead_hours      int not null default 3 check (lead_hours between 0 and 168),
  max_days_ahead  int not null default 30 check (max_days_ahead between 1 and 120),
  max_active      int not null default 2 check (max_active between 1 and 20),
  cancel_hours    int not null default 24 check (cancel_hours between 0 and 168),
  max_people      int not null default 8 check (max_people between 1 and 50),
  instruments     text[] not null default '{Bateri,"Bass Gitar","Elektro Gitar","Piano / Klavye"}',
  terms_url       text check (terms_url is null or terms_url ~ '^https://'),
  kvkk_url        text check (kvkk_url is null or kvkk_url ~ '^https://'),
  taahhut_url     text check (taahhut_url is null or taahhut_url ~ '^https://'),
  updated_at      timestamptz not null default now()
);
insert into public.studio_settings (info, terms_url, kvkk_url, taahhut_url) values (
  'Prova ve kayıt için stüdyo randevusu. Takvimden boş bir saat seçin; talebiniz stüdyo görevlisi tarafından onaylandığında randevunuz kesinleşir.',
  'https://nilufersanatatolye.com/23-nisan-muzik-studyosu',
  'https://nilufersanatatolye.com/23-nisan-muzik-studyosu',
  'https://nilufersanatatolye.com/23-nisan-muzik-studyosu');

-- Hizmetler
create table public.studio_services (
  id            bigint generated always as identity primary key,
  name          text not null,
  kind          text not null default 'prova' check (kind in ('prova', 'kayit')),
  duration_min  int not null check (duration_min between 30 and 480 and duration_min % 30 = 0),
  price         int check (price is null or price >= 0),
  is_active     boolean not null default true,
  sort          int not null default 0
);
insert into public.studio_services (name, kind, duration_min, price, sort) values
  ('Prova 1 Saat', 'prova', 60, 750, 1),
  ('Prova 2 Saat', 'prova', 120, 1500, 2),
  ('Kayıt 1 Saat', 'kayit', 60, 1500, 3);

-- Haftalık çalışma saatleri (1 = Pazartesi … 7 = Pazar)
create table public.studio_hours (
  weekday  smallint primary key check (weekday between 1 and 7),
  is_open  boolean not null default true,
  opens    time not null default '10:00',
  closes   time not null default '22:00',
  check (closes > opens)
);
insert into public.studio_hours (weekday, is_open, opens, closes)
select d, d <> 7, '10:00', '22:00' from generate_series(1, 7) d;

-- Kapalı günler / saatler (bakım, tatil, etkinlik)
create table public.studio_closures (
  id      bigint generated always as identity primary key,
  day     date not null,
  starts  time,              -- boşsa tüm gün
  ends    time,
  reason  text,
  check ((starts is null and ends is null) or (starts is not null and ends is not null and ends > starts))
);
create index studio_closures_day_idx on public.studio_closures(day);

-- Randevular
create table public.studio_bookings (
  id                bigint generated always as identity primary key,
  user_id           uuid not null references auth.users(id) on delete cascade,
  service_id        bigint not null references public.studio_services(id),
  service_name      text not null,
  room              text not null,
  starts_at         timestamptz not null,
  ends_at           timestamptz not null,
  people            int not null check (people >= 1),
  instruments       text[] not null default '{}',
  note              text check (note is null or length(note) <= 500),
  price             int,
  status            text not null default 'bekliyor'
                    check (status in ('bekliyor', 'onaylandi', 'reddedildi', 'iptal', 'geldi', 'gelmedi')),
  terms_accepted_at timestamptz not null,
  admin_note        text check (admin_note is null or length(admin_note) <= 500),
  decided_at        timestamptz,
  created_at        timestamptz not null default now(),
  check (ends_at > starts_at),
  -- Aynı oda için çakışan aktif randevu olamaz
  constraint studio_no_overlap exclude using gist (room with =, tstzrange(starts_at, ends_at, '[)') with &&)
    where (status in ('bekliyor', 'onaylandi', 'geldi'))
);
create index studio_bookings_user_idx on public.studio_bookings(user_id, starts_at);
create index studio_bookings_start_idx on public.studio_bookings(starts_at);
create index studio_bookings_service_idx on public.studio_bookings(service_id);

-- RLS
alter table public.studio_settings enable row level security;
alter table public.studio_services enable row level security;
alter table public.studio_hours    enable row level security;
alter table public.studio_closures enable row level security;
alter table public.studio_bookings enable row level security;

create policy "studio_settings_read"  on public.studio_settings for select using (true);
create policy "studio_settings_admin" on public.studio_settings for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "studio_services_read"  on public.studio_services for select using (is_active or (select public.is_admin()));
create policy "studio_services_ins" on public.studio_services for insert with check ((select public.is_admin()));
create policy "studio_services_upd" on public.studio_services for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "studio_services_del" on public.studio_services for delete using ((select public.is_admin()));
create policy "studio_hours_read"     on public.studio_hours for select using (true);
create policy "studio_hours_admin"    on public.studio_hours for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "studio_closures_read"  on public.studio_closures for select using (true);
create policy "studio_closures_ins" on public.studio_closures for insert with check ((select public.is_admin()));
create policy "studio_closures_upd" on public.studio_closures for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "studio_closures_del" on public.studio_closures for delete using ((select public.is_admin()));
create policy "studio_bookings_read"  on public.studio_bookings for select using (user_id = (select auth.uid()) or (select public.is_admin()));
create policy "studio_bookings_admin" on public.studio_bookings for update using ((select public.is_admin())) with check ((select public.is_admin()));

revoke insert, update, delete, truncate on public.studio_bookings from anon, authenticated;
grant select on public.studio_bookings to authenticated;
grant update (status, admin_note, decided_at) on public.studio_bookings to authenticated;   -- yalnız yöneticiler (RLS)
revoke insert, delete, truncate on public.studio_settings, public.studio_hours from anon, authenticated;

/** Takvim için dolu aralıklar (kişisel bilgi içermez) */
create or replace function public.studio_busy(p_from date, p_to date)
returns table (room text, starts_at timestamptz, ends_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select b.room, b.starts_at, b.ends_at
    from public.studio_bookings b
   where b.status in ('bekliyor', 'onaylandi', 'geldi')
     and b.ends_at > (p_from::timestamp at time zone 'Europe/Istanbul')
     and b.starts_at < ((p_to + 1)::timestamp at time zone 'Europe/Istanbul')
     and p_to - p_from <= 120;
$$;
grant execute on function public.studio_busy(date, date) to anon, authenticated;

/** Randevu talebi oluşturur; hata durumunda Türkçe mesajla durur. */
create or replace function public.book_studio(
  p_service bigint, p_start timestamptz, p_people int, p_instruments text[], p_note text, p_accept boolean)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  st  public.studio_settings;
  sv  public.studio_services;
  hr  public.studio_hours;
  pr  record;
  loc timestamp := p_start at time zone 'Europe/Istanbul';
  loc_end timestamp;
  new_id bigint;
begin
  if uid is null then raise exception 'Randevu için giriş yapmalısınız.'; end if;
  if not coalesce(p_accept, false) then raise exception 'Stüdyo kullanım sözleşmesi ve KVKK metinlerini onaylamalısınız.'; end if;
  select * into st from public.studio_settings where id = 1;
  if not st.is_open then raise exception 'Stüdyo randevu alımı şu an kapalı.'; end if;

  select first_name, last_name, phone, birth_date into pr from public.profiles where id = uid;
  if pr.first_name is null or pr.last_name is null or pr.phone is null or pr.birth_date is null then
    raise exception 'Randevu için profilinizde ad, soyad, cep telefonu ve doğum tarihi dolu olmalı.';
  end if;

  select * into sv from public.studio_services where id = p_service and is_active;
  if sv.id is null then raise exception 'Geçersiz hizmet.'; end if;
  loc_end := loc + make_interval(mins => sv.duration_min);

  if (extract(hour from loc) * 60 + extract(minute from loc))::int % st.slot_minutes <> 0 or extract(second from loc) <> 0 then
    raise exception 'Geçersiz başlangıç saati.';
  end if;
  if p_start < now() + make_interval(hours => st.lead_hours) then
    raise exception 'Randevu en az % saat önceden alınmalı.', st.lead_hours;
  end if;
  if loc::date > (now() at time zone 'Europe/Istanbul')::date + st.max_days_ahead then
    raise exception 'En fazla % gün sonrasına randevu alınabilir.', st.max_days_ahead;
  end if;

  select * into hr from public.studio_hours where weekday = extract(isodow from loc)::int;
  if not hr.is_open or loc::time < hr.opens or loc_end::date <> loc::date or loc_end::time > hr.closes then
    raise exception 'Seçilen saat stüdyonun çalışma saatleri dışında.';
  end if;
  if exists (select 1 from public.studio_closures c where c.day = loc::date
              and (c.starts is null or (loc::time < c.ends and loc_end::time > c.starts))) then
    raise exception 'Stüdyo bu saatte kapalı.';
  end if;

  if p_people is null or p_people < 1 or p_people > st.max_people then
    raise exception 'Kişi sayısı 1 ile % arasında olmalı.', st.max_people;
  end if;
  if exists (select 1 from unnest(coalesce(p_instruments, '{}')) i where i <> all (st.instruments)) then
    raise exception 'Geçersiz enstrüman seçimi.';
  end if;

  if (select count(*) from public.studio_bookings
       where user_id = uid and status in ('bekliyor', 'onaylandi') and ends_at > now()) >= st.max_active then
    raise exception 'Aynı anda en fazla % aktif randevunuz olabilir.', st.max_active;
  end if;

  begin
    insert into public.studio_bookings (user_id, service_id, service_name, room, starts_at, ends_at, people,
                                        instruments, note, price, terms_accepted_at)
    values (uid, sv.id, sv.name, case when st.shared_rooms then 'studyo' else sv.kind end,
            p_start, loc_end at time zone 'Europe/Istanbul', p_people,
            coalesce(p_instruments, '{}'), nullif(trim(p_note), ''), sv.price, now())
    returning id into new_id;
  exception when exclusion_violation then
    raise exception 'Bu saat az önce doldu; lütfen başka bir saat seçin.';
  end;
  return new_id;
end $$;
revoke execute on function public.book_studio(bigint, timestamptz, int, text[], text, boolean) from public, anon;
grant execute on function public.book_studio(bigint, timestamptz, int, text[], text, boolean) to authenticated;

/** Kullanıcının kendi randevusunu iptali */
create or replace function public.cancel_studio_booking(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.studio_bookings; h int;
begin
  select * into b from public.studio_bookings where id = p_id and user_id = auth.uid();
  if b.id is null then raise exception 'Randevu bulunamadı.'; end if;
  if b.status not in ('bekliyor', 'onaylandi') then raise exception 'Bu randevu iptal edilemez.'; end if;
  select cancel_hours into h from public.studio_settings where id = 1;
  if b.status = 'onaylandi' and b.starts_at < now() + make_interval(hours => h) then
    raise exception 'Onaylı randevular en geç % saat önceden iptal edilebilir; lütfen stüdyoyu arayın.', h;
  end if;
  update public.studio_bookings set status = 'iptal' where id = p_id;
end $$;
revoke execute on function public.cancel_studio_booking(bigint) from public, anon;
grant execute on function public.cancel_studio_booking(bigint) to authenticated;

/** Yönetim listesi: randevu + kişi bilgileri */
create or replace function public.admin_studio_bookings(p_from date, p_to date)
returns table (id bigint, service_name text, room text, starts_at timestamptz, ends_at timestamptz, people int,
               instruments text[], note text, price int, status text, admin_note text, created_at timestamptz,
               full_name text, phone text, email text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Yetkisiz'; end if;
  return query
    select b.id, b.service_name, b.room, b.starts_at, b.ends_at, b.people, b.instruments, b.note, b.price, b.status,
           b.admin_note, b.created_at, concat_ws(' ', p.first_name, p.last_name), p.phone, u.email::text
      from public.studio_bookings b
      left join public.profiles p on p.id = b.user_id
      left join auth.users u on u.id = b.user_id
     where b.starts_at >= (p_from::timestamp at time zone 'Europe/Istanbul')
       and b.starts_at < ((p_to + 1)::timestamp at time zone 'Europe/Istanbul')
     order by b.starts_at;
end $$;
revoke execute on function public.admin_studio_bookings(date, date) from public, anon;
grant execute on function public.admin_studio_bookings(date, date) to authenticated;
