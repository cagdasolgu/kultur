-- 037: Kütüphane çalışma alanı rezervasyonu
--   Tesis > oda > masa > sandalye. Kişi sandalye ayırır (serbest başlangıç–bitiş).
--   Kota: tek rezervasyonda en fazla süre, haftalık toplam saat, kaç gün sonrasına; aynı anda tek yer.
--   Giriş onayı: masadaki QR okutulur (calisma.html#giris-<token>). Süresinde okutulmazsa yer boşalır,
--   "gelmedi" sayılır; belirli sürede belirli sayıda gelmeme otomatik geçici yasak getirir.
--   Yedek liste: yer boşalınca sıradaki kişiye uygun boş sandalye otomatik verilir ve SMS gider.
--   Kurallar oda bazında; kütüphane personeli (study_staff) ve genel yönetici belirler.

create extension if not exists btree_gist with schema extensions;

alter table public.rooms add column if not exists study_open boolean not null default false;

-- Personel: venue_id null = tüm kütüphaneler
create table public.study_staff (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  venue_id   bigint references public.venues(id) on delete cascade,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index study_staff_uq on public.study_staff(user_id, coalesce(venue_id, 0));
create index study_staff_venue_idx on public.study_staff(venue_id);
create index study_staff_cby_idx on public.study_staff(created_by);

create or replace function public.is_study_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (select 1 from public.study_staff where user_id = auth.uid());
$$;
create or replace function public.can_manage_study(p_room bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (
    select 1 from public.study_staff s join public.rooms r on r.id = p_room
     where s.user_id = auth.uid() and (s.venue_id is null or s.venue_id = r.venue_id));
$$;
revoke execute on function public.is_study_staff() from public, anon;
revoke execute on function public.can_manage_study(bigint) from public, anon;
grant execute on function public.is_study_staff() to authenticated;
grant execute on function public.can_manage_study(bigint) to authenticated;

-- Oda kuralları
create table public.study_settings (
  room_id            bigint primary key references public.rooms(id) on delete cascade,
  is_open            boolean not null default true,
  info               text check (info is null or length(info) <= 1000),
  max_booking_min    int not null default 240 check (max_booking_min between 30 and 720),
  min_booking_min    int not null default 30 check (min_booking_min between 15 and 240),
  week_hours         int not null default 15 check (week_hours between 1 and 80),
  days_ahead         int not null default 3 check (days_ahead between 0 and 30),
  checkin_min        int not null default 15 check (checkin_min between 5 and 90),
  noshow_limit       int not null default 3 check (noshow_limit between 1 and 20),
  noshow_window_days int not null default 30 check (noshow_window_days between 1 and 365),
  ban_days           int not null default 7 check (ban_days between 1 and 90),
  plan_w             int not null default 1000 check (plan_w between 300 and 3000),
  plan_h             int not null default 600 check (plan_h between 200 and 3000),
  updated_at         timestamptz not null default now(),
  check (min_booking_min <= max_booking_min)
);

-- Haftalık açık saatler (1 = Pazartesi … 7 = Pazar)
create table public.study_hours (
  room_id  bigint not null references public.rooms(id) on delete cascade,
  weekday  smallint not null check (weekday between 1 and 7),
  is_open  boolean not null default true,
  opens    time not null default '09:00',
  closes   time not null default '21:00',
  primary key (room_id, weekday),
  check (closes > opens)
);

-- Masalar (plan üzerindeki konum, plan birimi cinsinden)
create table public.study_tables (
  id       bigint generated always as identity primary key,
  room_id  bigint not null references public.rooms(id) on delete cascade,
  label    text not null check (char_length(label) between 1 and 30),
  shape    text not null default 'rect' check (shape in ('rect', 'round')),
  seats    int not null default 4 check (seats between 1 and 16),
  x        int not null default 40,
  y        int not null default 40,
  w        int not null default 160 check (w between 40 and 1200),
  h        int not null default 90 check (h between 40 and 1200),
  is_active boolean not null default true,
  token    text not null unique default encode(extensions.gen_random_bytes(10), 'hex'),
  created_at timestamptz not null default now()
);
create index study_tables_room_idx on public.study_tables(room_id);

-- Rezervasyonlar
create table public.study_bookings (
  id            bigint generated always as identity primary key,
  room_id       bigint not null references public.rooms(id) on delete cascade,
  table_id      bigint not null references public.study_tables(id) on delete cascade,
  seat_no       int not null check (seat_no >= 1),
  user_id       uuid not null references auth.users(id) on delete cascade,
  starts_at     timestamptz not null,
  ends_at       timestamptz not null,
  status        text not null default 'aktif'
                check (status in ('aktif', 'giris', 'bitti', 'iptal', 'gelmedi', 'birakti')),
  checked_in_at timestamptz,
  from_waitlist boolean not null default false,
  cancelled_by  uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  check (ends_at > starts_at),
  constraint study_seat_no_overlap exclude using gist
    (table_id with =, seat_no with =, tstzrange(starts_at, ends_at, '[)') with &&) where (status in ('aktif', 'giris')),
  constraint study_user_no_overlap exclude using gist
    (user_id with =, tstzrange(starts_at, ends_at, '[)') with &&) where (status in ('aktif', 'giris'))
);
create index study_bookings_user_idx on public.study_bookings(user_id, starts_at);
create index study_bookings_room_idx on public.study_bookings(room_id, starts_at);
create index study_bookings_table_idx on public.study_bookings(table_id);
create index study_bookings_cby_idx on public.study_bookings(cancelled_by);

-- Yedek liste
create table public.study_waitlist (
  id         bigint generated always as identity primary key,
  room_id    bigint not null references public.rooms(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  starts_at  timestamptz not null,
  ends_at    timestamptz not null,
  status     text not null default 'bekliyor' check (status in ('bekliyor', 'verildi', 'iptal', 'doldu')),
  booking_id bigint references public.study_bookings(id) on delete set null,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index study_waitlist_room_idx on public.study_waitlist(room_id, status, created_at);
create index study_waitlist_user_idx on public.study_waitlist(user_id);
create index study_waitlist_booking_idx on public.study_waitlist(booking_id);

-- Geçici yasaklar (tüm çalışma alanları için)
create table public.study_bans (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  until      timestamptz not null,
  reason     text not null check (length(reason) <= 300),
  auto       boolean not null default false,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index study_bans_user_idx on public.study_bans(user_id, until);
create index study_bans_cby_idx on public.study_bans(created_by);

-- ---------- RLS ----------
alter table public.study_staff    enable row level security;
alter table public.study_settings enable row level security;
alter table public.study_hours    enable row level security;
alter table public.study_tables   enable row level security;
alter table public.study_bookings enable row level security;
alter table public.study_waitlist enable row level security;
alter table public.study_bans     enable row level security;

create policy "sst_read" on public.study_staff for select using (user_id = (select auth.uid()) or (select public.is_admin()));

create policy "sse_read" on public.study_settings for select using (true);
create policy "sse_ins" on public.study_settings for insert with check (public.can_manage_study(room_id));
create policy "sse_upd" on public.study_settings for update using (public.can_manage_study(room_id)) with check (public.can_manage_study(room_id));

create policy "sho_read" on public.study_hours for select using (true);
create policy "sho_ins" on public.study_hours for insert with check (public.can_manage_study(room_id));
create policy "sho_upd" on public.study_hours for update using (public.can_manage_study(room_id)) with check (public.can_manage_study(room_id));

create policy "stb_read" on public.study_tables for select using (true);
create policy "stb_ins" on public.study_tables for insert with check (public.can_manage_study(room_id));
create policy "stb_upd" on public.study_tables for update using (public.can_manage_study(room_id)) with check (public.can_manage_study(room_id));
create policy "stb_del" on public.study_tables for delete using (public.can_manage_study(room_id));

create policy "sbk_read" on public.study_bookings for select using (user_id = (select auth.uid()) or public.can_manage_study(room_id));
create policy "swl_read" on public.study_waitlist for select using (user_id = (select auth.uid()) or public.can_manage_study(room_id));
create policy "sbn_read" on public.study_bans for select using (user_id = (select auth.uid()) or (select public.is_study_staff()));

-- Yazma işlemleri yalnız fonksiyonlarla
revoke insert, update, delete, truncate on public.study_bookings, public.study_waitlist, public.study_bans, public.study_staff from anon, authenticated;
revoke insert, update, delete, truncate on public.study_settings, public.study_hours, public.study_tables from anon;
-- masa jetonu herkese açık okunmasın (QR'ı uzaktan okutmayı zorlaştırır)
revoke select on public.study_tables from anon, authenticated;
grant select (id, room_id, label, shape, seats, x, y, w, h, is_active, created_at) on public.study_tables to anon, authenticated;

-- Oda kuralları yoksa varsayılanlarla oluşturulsun
create or replace function public.study_room_init() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.study_open then
    insert into public.study_settings(room_id) values (new.id) on conflict do nothing;
    insert into public.study_hours(room_id, weekday, is_open, opens, closes)
      select new.id, d, d <> 7, '09:00', case when d = 6 then '17:00'::time else '21:00'::time end from generate_series(1, 7) d
      on conflict do nothing;
  end if;
  return new;
end $$;
create trigger rooms_study_init after insert or update of study_open on public.rooms
  for each row execute function public.study_room_init();

-- ---------- Yardımcılar ----------
/** Personelin yönetebildiği çalışma odaları (ve kütüphane odaları) */
create or replace function public.study_my_rooms()
returns table(room_id bigint, room_name text, venue_id bigint, venue_name text, study_open boolean)
language sql stable security definer set search_path = '' as $$
  select r.id, r.name, v.id, v.name, r.study_open
    from public.rooms r join public.venues v on v.id = r.venue_id
   where (v.kind = 'kutuphane' or r.study_open) and public.can_manage_study(r.id)
   order by v.sort, v.name, r.sort, r.name;
$$;
revoke execute on function public.study_my_rooms() from public, anon;
grant execute on function public.study_my_rooms() to authenticated;

/** Bir odayı çalışma alanı olarak aç/kapat */
create or replace function public.study_set_open(p_room bigint, p_open boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_manage_study(p_room) then raise exception 'Yetkiniz yok.'; end if;
  update public.rooms set study_open = p_open where id = p_room;
end $$;
revoke execute on function public.study_set_open(bigint, boolean) from public, anon;
grant execute on function public.study_set_open(bigint, boolean) to authenticated;

/** Masa QR jetonları (personel) */
create or replace function public.study_table_tokens(p_room bigint)
returns table(id bigint, label text, token text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.can_manage_study(p_room) then raise exception 'Yetkiniz yok.'; end if;
  return query select t.id, t.label, t.token from public.study_tables t where t.room_id = p_room order by t.label;
end $$;
revoke execute on function public.study_table_tokens(bigint) from public, anon;
grant execute on function public.study_table_tokens(bigint) to authenticated;

/** Herkese açık: dolu sandalyeler (kişisel bilgi yok) */
create or replace function public.study_busy(p_room bigint, p_from timestamptz, p_to timestamptz)
returns table(table_id bigint, seat_no int, starts_at timestamptz, ends_at timestamptz, mine boolean)
language sql stable security definer set search_path = '' as $$
  select b.table_id, b.seat_no, b.starts_at, b.ends_at, b.user_id = auth.uid()
    from public.study_bookings b
   where b.room_id = p_room and b.status in ('aktif', 'giris')
     and b.ends_at > p_from and b.starts_at < p_to and p_to - p_from <= interval '3 days';
$$;
grant execute on function public.study_busy(bigint, timestamptz, timestamptz) to anon, authenticated;

/** Kişinin haftalık kullandığı dakika (İstanbul saatine göre Pazartesi–Pazar) */
create or replace function public.study_week_minutes(p_user uuid, p_at timestamptz)
returns int language sql stable security definer set search_path = '' as $$
  with w as (select date_trunc('week', p_at at time zone 'Europe/Istanbul') as s)
  select coalesce(sum(extract(epoch from (least(b.ends_at, ((w.s + interval '7 days') at time zone 'Europe/Istanbul'))
                                         - greatest(b.starts_at, (w.s at time zone 'Europe/Istanbul')))) / 60), 0)::int
    from public.study_bookings b, w
   where b.user_id = p_user and b.status in ('aktif', 'giris', 'bitti', 'gelmedi')
     and b.ends_at > (w.s at time zone 'Europe/Istanbul') and b.starts_at < ((w.s + interval '7 days') at time zone 'Europe/Istanbul');
$$;
revoke execute on function public.study_week_minutes(uuid, timestamptz) from public, anon, authenticated;

/** Kural kontrolü (rezervasyon ve yedek liste için ortak). Uygunsa null, değilse Türkçe hata. */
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
  if extract(minute from ls)::int % 15 <> 0 or extract(minute from le)::int % 15 <> 0 then return 'Saatler 15 dakikalık aralıklarla seçilmeli.'; end if;
  if not p_skip_past and p_end <= now() then return 'Geçmiş bir saat seçilemez.'; end if;
  if not p_skip_past and p_start < now() - interval '15 minutes' then return 'Başlangıç saati geçmiş.'; end if;
  if ls::date > (now() at time zone 'Europe/Istanbul')::date + st.days_ahead then
    return format('En fazla %s gün sonrası için rezervasyon yapılabilir.', st.days_ahead); end if;
  if dur < st.min_booking_min then return format('En kısa süre %s dakika.', st.min_booking_min); end if;
  if dur > st.max_booking_min then return format('Tek rezervasyon en fazla %s saat %s dakika olabilir.', st.max_booking_min / 60, st.max_booking_min % 60); end if;
  select * into hr from public.study_hours where room_id = p_room and weekday = extract(isodow from ls)::int;
  if hr.room_id is null or not hr.is_open or le::date <> ls::date or ls::time < hr.opens or le::time > hr.closes then
    return 'Seçilen saat çalışma alanının açık olduğu saatlerin dışında.'; end if;
  used := public.study_week_minutes(p_user, p_start);
  if used + dur > st.week_hours * 60 then
    return format('Haftalık %s saatlik kotanızı aşıyor (bu hafta kullanılan: %s sa %s dk).', st.week_hours, used / 60, used % 60); end if;
  return null;
end $$;
revoke execute on function public.study_check(uuid, bigint, timestamptz, timestamptz, boolean) from public, anon, authenticated;

create or replace function public.study_require_profile(p_user uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare pr record;
begin
  select first_name, last_name, phone into pr from public.profiles where id = p_user;
  if pr.first_name is null or pr.last_name is null or coalesce(pr.phone, '') !~ '^05\d{9}$' then
    raise exception 'Rezervasyon için profilinizde ad, soyad ve cep telefonu dolu olmalı.';
  end if;
end $$;
revoke execute on function public.study_require_profile(uuid) from public, anon, authenticated;

-- ---------- Kullanıcı işlemleri ----------
/** Sandalye ayırt */
create or replace function public.study_book(p_table bigint, p_seat int, p_start timestamptz, p_end timestamptz)
returns bigint language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); t public.study_tables; msg text; nid bigint;
begin
  if uid is null then raise exception 'Rezervasyon için giriş yapmalısınız.'; end if;
  perform public.study_require_profile(uid);
  select * into t from public.study_tables where id = p_table and is_active;
  if t.id is null then raise exception 'Masa bulunamadı.'; end if;
  if p_seat is null or p_seat < 1 or p_seat > t.seats then raise exception 'Sandalye bulunamadı.'; end if;
  msg := public.study_check(uid, t.room_id, p_start, p_end);
  if msg is not null then raise exception '%', msg; end if;
  begin
    insert into public.study_bookings(room_id, table_id, seat_no, user_id, starts_at, ends_at)
      values (t.room_id, t.id, p_seat, uid, greatest(p_start, date_trunc('minute', now())), p_end) returning id into nid;
  exception when exclusion_violation then
    if sqlerrm like '%study_user_no_overlap%' then raise exception 'Bu saatlerde başka bir rezervasyonunuz var. Aynı anda tek yer ayırabilirsiniz.'; end if;
    raise exception 'Bu sandalye seçilen saatlerde dolu. Lütfen başka bir yer seçin.';
  end;
  update public.study_waitlist set status = 'iptal' where user_id = uid and room_id = t.room_id and status = 'bekliyor'
     and starts_at < p_end and ends_at > p_start;
  return nid;
end $$;
revoke execute on function public.study_book(bigint, int, timestamptz, timestamptz) from public, anon;
grant execute on function public.study_book(bigint, int, timestamptz, timestamptz) to authenticated;

/** Yedek listeye yazıl (oda dolu olduğunda) */
create or replace function public.study_wait_join(p_room bigint, p_start timestamptz, p_end timestamptz)
returns bigint language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); msg text; nid bigint;
begin
  if uid is null then raise exception 'Yedek liste için giriş yapmalısınız.'; end if;
  perform public.study_require_profile(uid);
  msg := public.study_check(uid, p_room, p_start, p_end);
  if msg is not null then raise exception '%', msg; end if;
  if (select count(*) from public.study_waitlist where user_id = uid and status = 'bekliyor' and ends_at > now()) >= 3 then
    raise exception 'Aynı anda en fazla 3 yedek liste kaydınız olabilir.'; end if;
  if exists (select 1 from public.study_waitlist where user_id = uid and room_id = p_room and status = 'bekliyor'
              and starts_at < p_end and ends_at > p_start) then
    raise exception 'Bu saatler için zaten yedek listedesiniz.'; end if;
  insert into public.study_waitlist(room_id, user_id, starts_at, ends_at) values (p_room, uid, p_start, p_end) returning id into nid;
  perform public.study_fill_waitlist(p_room);   -- bu arada yer açılmışsa hemen ver
  return nid;
end $$;
revoke execute on function public.study_wait_join(bigint, timestamptz, timestamptz) from public, anon;
grant execute on function public.study_wait_join(bigint, timestamptz, timestamptz) to authenticated;

create or replace function public.study_wait_cancel(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.study_waitlist set status = 'iptal' where id = p_id and user_id = auth.uid() and status = 'bekliyor';
end $$;
revoke execute on function public.study_wait_cancel(bigint) from public, anon;
grant execute on function public.study_wait_cancel(bigint) to authenticated;

/** İptal (başlamadan) ya da erken bırakma (giriş yapılmışsa). Personel de kullanabilir. */
create or replace function public.study_cancel(p_id bigint)
returns text language plpgsql security definer set search_path = '' as $$
declare b public.study_bookings; staff boolean; res text;
begin
  select * into b from public.study_bookings where id = p_id for update;
  if b.id is null then raise exception 'Rezervasyon bulunamadı.'; end if;
  staff := public.can_manage_study(b.room_id);
  if b.user_id is distinct from auth.uid() and not staff then raise exception 'Yetkiniz yok.'; end if;
  if b.status not in ('aktif', 'giris') or b.ends_at <= now() then raise exception 'Bu rezervasyon artık değiştirilemez.'; end if;
  if b.starts_at > now() then
    update public.study_bookings set status = 'iptal', cancelled_by = auth.uid() where id = b.id; res := 'iptal';
  else
    update public.study_bookings set status = 'birakti', ends_at = greatest(starts_at + interval '1 minute', date_trunc('minute', now())), cancelled_by = auth.uid()
     where id = b.id; res := 'birakti';
  end if;
  perform public.study_fill_waitlist(b.room_id);
  return res;
end $$;
revoke execute on function public.study_cancel(bigint) from public, anon;
grant execute on function public.study_cancel(bigint) to authenticated;

/** Masadaki QR ile giriş onayı */
create or replace function public.study_checkin(p_token text)
returns table(ok boolean, message text, table_label text, room_name text, ends_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); t public.study_tables; b public.study_bookings; rn text;
begin
  if uid is null then raise exception 'Giriş onayı için oturum açmalısınız.'; end if;
  select * into t from public.study_tables where token = p_token;
  if t.id is null then return query select false, 'Bu QR kodu tanınmadı.'::text, null::text, null::text, null::timestamptz; return; end if;
  select r.name || ' · ' || v.name into rn from public.rooms r join public.venues v on v.id = r.venue_id where r.id = t.room_id;
  select * into b from public.study_bookings x
   where x.user_id = uid and x.table_id = t.id and x.status in ('aktif', 'giris')
     and x.starts_at <= now() + interval '15 minutes' and x.ends_at > now()
   order by x.starts_at limit 1;
  if b.id is null then
    return query select false, format('%s masasında şu an için rezervasyonunuz yok. Rezervasyonunuz başka bir masadaysa o masanın kodunu okutun.', t.label), t.label, rn, null::timestamptz; return;
  end if;
  if b.status = 'aktif' then
    update public.study_bookings set status = 'giris', checked_in_at = now() where id = b.id;
  end if;
  return query select true, format('Girişiniz onaylandı. %s masası, %s numaralı sandalye.', t.label, b.seat_no), t.label, rn, b.ends_at;
end $$;
revoke execute on function public.study_checkin(text) from public, anon;
grant execute on function public.study_checkin(text) to authenticated;

/** Kişinin durumu: haftalık kullanım, yasak */
create or replace function public.study_my_status(p_room bigint)
returns table(week_used_min int, week_limit_h int, banned_until timestamptz, noshows int)
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := auth.uid(); st public.study_settings;
begin
  if uid is null then return; end if;
  select * into st from public.study_settings where room_id = p_room;
  return query select public.study_week_minutes(uid, now()), st.week_hours,
    (select max(n.until) from public.study_bans n where n.user_id = uid and n.until > now()),
    (select count(*)::int from public.study_bookings b where b.user_id = uid and b.status = 'gelmedi'
       and b.starts_at > now() - make_interval(days => coalesce(st.noshow_window_days, 30)));
end $$;
revoke execute on function public.study_my_status(bigint) from public, anon;
grant execute on function public.study_my_status(bigint) to authenticated;

-- ---------- Yedek liste dağıtımı ----------
create or replace function public.study_fill_waitlist(p_room bigint)
returns int language plpgsql security definer set search_path = '' as $$
declare w record; s timestamptz; seat record; nid bigint; ph text; n int := 0; lbl text;
begin
  for w in select * from public.study_waitlist where room_id = p_room and status = 'bekliyor' order by created_at for update skip locked loop
    if w.ends_at <= now() + interval '15 minutes' then
      update public.study_waitlist set status = 'doldu' where id = w.id; continue;
    end if;
    s := greatest(w.starts_at, date_trunc('minute', now()));
    if public.study_check(w.user_id, p_room, w.starts_at, w.ends_at, true) is not null then continue; end if;
    if exists (select 1 from public.study_bookings where user_id = w.user_id and status in ('aktif', 'giris') and starts_at < w.ends_at and ends_at > s) then continue; end if;
    select t.id, t.label, g.n as seat_no into seat
      from public.study_tables t cross join lateral generate_series(1, t.seats) g(n)
     where t.room_id = p_room and t.is_active
       and not exists (select 1 from public.study_bookings b where b.table_id = t.id and b.seat_no = g.n
                        and b.status in ('aktif', 'giris') and b.starts_at < w.ends_at and b.ends_at > s)
     order by t.label, g.n limit 1;
    if seat.id is null then continue; end if;
    insert into public.study_bookings(room_id, table_id, seat_no, user_id, starts_at, ends_at, from_waitlist)
      values (p_room, seat.id, seat.seat_no, w.user_id, s, w.ends_at, true) returning id into nid;
    update public.study_waitlist set status = 'verildi', booking_id = nid where id = w.id;
    n := n + 1;
    select phone into ph from public.profiles where id = w.user_id;
    select r.name into lbl from public.rooms r where r.id = p_room;
    if ph ~ '^05\d{9}$' then
      insert into public.sms_outbox(phone, body, kind, user_id)
      values (ph, left(format('Nilüfer Belediyesi: Yedek listeden %s çalışma alanında yer açıldı. %s masası, %s nolu sandalye, %s-%s. Gelince masadaki QR kodu okutunuz.',
                     lbl, seat.label, seat.seat_no, to_char(s at time zone 'Europe/Istanbul', 'DD.MM HH24:MI'), to_char(w.ends_at at time zone 'Europe/Istanbul', 'HH24:MI')), 480),
              'bilgi', w.user_id);
    end if;
  end loop;
  return n;
end $$;
revoke execute on function public.study_fill_waitlist(bigint) from public, anon, authenticated;

-- ---------- Zamanlanmış işlem: gelmeyenler, bitenler, cezalar, yedek liste ----------
create or replace function public.study_process()
returns void language plpgsql security definer set search_path = '' as $$
declare r record; cnt int;
begin
  -- Süresinde QR okutulmayanlar: yer boşalır, "gelmedi" (yedek listeden verilenlere giriş süresi verildiği andan sayılır)
  for r in
    update public.study_bookings b set status = 'gelmedi', ends_at = greatest(b.starts_at + interval '1 minute', date_trunc('minute', now()))
      from public.study_settings s
     where s.room_id = b.room_id and b.status = 'aktif'
       and now() > greatest(b.starts_at, b.created_at) + make_interval(mins => s.checkin_min)
    returning b.user_id, b.room_id
  loop
    select count(*) into cnt from public.study_bookings b join public.study_settings s on s.room_id = r.room_id
     where b.user_id = r.user_id and b.status = 'gelmedi' and b.starts_at > now() - make_interval(days => s.noshow_window_days);
    if cnt >= (select noshow_limit from public.study_settings where room_id = r.room_id)
       and not exists (select 1 from public.study_bans where user_id = r.user_id and until > now()) then
      insert into public.study_bans(user_id, until, reason, auto, created_by)
      select r.user_id, now() + make_interval(days => s.ban_days),
             format('%s gün içinde %s kez rezervasyonuna gelmedi (otomatik).', s.noshow_window_days, cnt), true, null
        from public.study_settings s where s.room_id = r.room_id;
      -- yasaklı kişinin gelecekteki rezervasyonları ve yedek kayıtları iptal
      update public.study_bookings set status = 'iptal' where user_id = r.user_id and status = 'aktif' and starts_at > now();
      update public.study_waitlist set status = 'iptal' where user_id = r.user_id and status = 'bekliyor';
    end if;
  end loop;
  update public.study_bookings set status = 'bitti' where status = 'giris' and ends_at <= now();
  update public.study_waitlist set status = 'doldu' where status = 'bekliyor' and ends_at <= now() + interval '15 minutes';
  for r in select distinct room_id from public.study_waitlist where status = 'bekliyor' loop
    perform public.study_fill_waitlist(r.room_id);
  end loop;
end $$;
revoke execute on function public.study_process() from public, anon, authenticated;
select cron.schedule('calisma-alani', '*/5 * * * *', $cron$select public.study_process()$cron$);

-- ---------- Personel işlemleri ----------
create or replace function public.study_staff_bookings(p_room bigint, p_from timestamptz, p_to timestamptz)
returns table(id bigint, table_id bigint, table_label text, seat_no int, starts_at timestamptz, ends_at timestamptz, status text,
              checked_in_at timestamptz, from_waitlist boolean, user_id uuid, full_name text, phone text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.can_manage_study(p_room) then raise exception 'Yetkiniz yok.'; end if;
  return query
    select b.id, b.table_id, t.label, b.seat_no, b.starts_at, b.ends_at, b.status, b.checked_in_at, b.from_waitlist, b.user_id,
           coalesce(nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), ''), '—'), p.phone, b.created_at
      from public.study_bookings b join public.study_tables t on t.id = b.table_id left join public.profiles p on p.id = b.user_id
     where b.room_id = p_room and b.ends_at > p_from and b.starts_at < p_to and p_to - p_from <= interval '62 days'
     order by b.starts_at, t.label, b.seat_no;
end $$;
revoke execute on function public.study_staff_bookings(bigint, timestamptz, timestamptz) from public, anon;
grant execute on function public.study_staff_bookings(bigint, timestamptz, timestamptz) to authenticated;

create or replace function public.study_staff_waitlist(p_room bigint)
returns table(id bigint, starts_at timestamptz, ends_at timestamptz, status text, full_name text, phone text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.can_manage_study(p_room) then raise exception 'Yetkiniz yok.'; end if;
  return query
    select w.id, w.starts_at, w.ends_at, w.status,
           coalesce(nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), ''), '—'), p.phone, w.created_at
      from public.study_waitlist w left join public.profiles p on p.id = w.user_id
     where w.room_id = p_room and w.status = 'bekliyor' and w.ends_at > now()
     order by w.created_at;
end $$;
revoke execute on function public.study_staff_waitlist(bigint) from public, anon;
grant execute on function public.study_staff_waitlist(bigint) to authenticated;

/** Personel: elle giriş onayı */
create or replace function public.study_staff_checkin(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.study_bookings;
begin
  select * into b from public.study_bookings where id = p_id;
  if b.id is null or not public.can_manage_study(b.room_id) then raise exception 'Yetkiniz yok.'; end if;
  if b.status <> 'aktif' then raise exception 'Bu rezervasyon için giriş onayı verilemez.'; end if;
  update public.study_bookings set status = 'giris', checked_in_at = now() where id = p_id;
end $$;
revoke execute on function public.study_staff_checkin(bigint) from public, anon;
grant execute on function public.study_staff_checkin(bigint) to authenticated;

/** Cezalar */
create or replace function public.study_ban_list()
returns table(id bigint, user_id uuid, full_name text, phone text, until timestamptz, reason text, auto boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_study_staff() then raise exception 'Yetkiniz yok.'; end if;
  return query
    select n.id, n.user_id, coalesce(nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), ''), '—'), p.phone,
           n.until, n.reason, n.auto, n.created_at
      from public.study_bans n left join public.profiles p on p.id = n.user_id
     where n.until > now() - interval '30 days'
     order by n.until desc;
end $$;
create or replace function public.study_ban_add(p_login text, p_days int, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid; em text := lower(trim(p_login)); ph text := regexp_replace(p_login, '\D', '', 'g');
begin
  if not public.is_study_staff() then raise exception 'Yetkiniz yok.'; end if;
  if p_days is null or p_days < 1 or p_days > 365 then raise exception 'Süre 1–365 gün olmalı.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Gerekçe yazın.'; end if;
  if ph ~ '^0?5\d{9}$' then
    select id into uid from public.profiles where phone = '0' || right(ph, 10) limit 1;
  end if;
  if uid is null then
    if em !~ '@' and ph ~ '^0?5\d{9}$' then em := '0' || right(ph, 10) || '@telefon.invalid'; end if;
    select id into uid from auth.users where lower(email) = em;
  end if;
  if uid is null then raise exception 'Bu cep telefonu ya da e-posta ile kayıtlı üye bulunamadı.'; end if;
  insert into public.study_bans(user_id, until, reason) values (uid, now() + make_interval(days => p_days), left(trim(p_reason), 300));
  update public.study_bookings set status = 'iptal', cancelled_by = auth.uid() where user_id = uid and status = 'aktif' and starts_at > now();
  update public.study_waitlist set status = 'iptal' where user_id = uid and status = 'bekliyor';
end $$;
create or replace function public.study_ban_lift(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_study_staff() then raise exception 'Yetkiniz yok.'; end if;
  update public.study_bans set until = now() where id = p_id and until > now();
end $$;
revoke execute on function public.study_ban_list() from public, anon;
revoke execute on function public.study_ban_add(text, int, text) from public, anon;
revoke execute on function public.study_ban_lift(bigint) from public, anon;
grant execute on function public.study_ban_list() to authenticated;
grant execute on function public.study_ban_add(text, int, text) to authenticated;
grant execute on function public.study_ban_lift(bigint) to authenticated;

/** Personel yetkileri (genel yönetici) */
create or replace function public.study_staff_list()
returns table(id bigint, user_id uuid, venue_id bigint, venue_name text, full_name text, login text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  return query
    select s.id, s.user_id, s.venue_id, v.name,
           coalesce(nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), ''), split_part(u.email::text, '@', 1)),
           case when u.email like '%@telefon.invalid' then split_part(u.email::text, '@', 1) else u.email::text end, s.created_at
      from public.study_staff s join auth.users u on u.id = s.user_id left join public.profiles p on p.id = s.user_id
      left join public.venues v on v.id = s.venue_id
     order by v.name nulls first, 5;
end $$;
create or replace function public.study_staff_add(p_login text, p_venue bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid; em text := lower(trim(p_login)); ph text := regexp_replace(p_login, '\D', '', 'g');
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  if p_venue is not null and not exists (select 1 from public.venues where id = p_venue) then raise exception 'Tesis bulunamadı.'; end if;
  if em !~ '@' and ph ~ '^0?5\d{9}$' then em := '0' || right(ph, 10) || '@telefon.invalid'; end if;
  select id into uid from auth.users where lower(email) = em;
  if uid is null then raise exception 'Bu e-posta ya da cep telefonu ile kayıtlı bir üye bulunamadı. Kişinin önce siteden üye olması gerekir.'; end if;
  insert into public.study_staff(user_id, venue_id) values (uid, p_venue) on conflict do nothing;
end $$;
create or replace function public.study_staff_remove(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  delete from public.study_staff where id = p_id;
end $$;
revoke execute on function public.study_staff_list() from public, anon;
revoke execute on function public.study_staff_add(text, bigint) from public, anon;
revoke execute on function public.study_staff_remove(bigint) from public, anon;
grant execute on function public.study_staff_list() to authenticated;
grant execute on function public.study_staff_add(text, bigint) to authenticated;
grant execute on function public.study_staff_remove(bigint) to authenticated;

-- Personel ve Yetkiler listesinde "Çalışma alanı" rolü
create or replace function public.admin_revoke_role(p_user_id uuid, p_role text)
 returns void language plpgsql security definer set search_path to '' as $$
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  if p_role in ('admin','unit') then
    if p_user_id = auth.uid() then raise exception 'Kendi yönetici yetkinizi kaldıramazsınız.'; end if;
    delete from public.admins where user_id = p_user_id;
  elsif p_role = 'checker' then
    delete from public.checkers where user_id = p_user_id;
  elsif p_role in ('teknik', 'teknik_sorumlu') then
    update public.tech_staff set is_active = false, is_lead = false where user_id = p_user_id;
  elsif p_role = 'salon' then
    delete from public.hall_editors where user_id = p_user_id;
  elsif p_role = 'calisma' then
    delete from public.study_staff where user_id = p_user_id;
  end if;
end;
$$;

create or replace function public.admin_list_staff()
 returns table(user_id uuid, email text, full_name text, role text, created_at timestamp with time zone, department_id bigint, department_name text)
 language plpgsql stable security definer set search_path to '' as $$
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  return query
    select a.user_id, u.email::text, coalesce(nullif(trim(p.first_name || ' ' || p.last_name), ''), u.email::text),
           case when a.department_id is null then 'admin' else 'unit' end, a.created_at, a.department_id, d.name
      from public.admins a join auth.users u on u.id = a.user_id left join public.profiles p on p.id = a.user_id
      left join public.departments d on d.id = a.department_id
    union all
    select c.user_id, u.email::text, coalesce(nullif(trim(p.first_name || ' ' || p.last_name), ''), u.email::text), 'checker'::text, c.created_at, null::bigint, null::text
      from public.checkers c join auth.users u on u.id = c.user_id left join public.profiles p on p.id = c.user_id
    union all
    select t.user_id, u.email::text, coalesce(nullif(trim(p.first_name || ' ' || p.last_name), ''), u.email::text),
           case when t.is_lead then 'teknik_sorumlu' else 'teknik' end, t.created_at, null::bigint, t.title
      from public.tech_staff t join auth.users u on u.id = t.user_id left join public.profiles p on p.id = t.user_id
      where t.is_active
    union all
    select h.user_id, u.email::text, coalesce(nullif(trim(p.first_name || ' ' || p.last_name), ''), u.email::text), 'salon'::text, min(h.created_at), null::bigint,
           string_agg(coalesce(r.name || ' — ' || v.name, 'Dış İşler'), ', ' order by r.id nulls first)
      from public.hall_editors h join auth.users u on u.id = h.user_id left join public.profiles p on p.id = h.user_id
      left join public.rooms r on r.id = h.room_id left join public.venues v on v.id = r.venue_id
      group by h.user_id, u.email, p.first_name, p.last_name
    union all
    select s.user_id, u.email::text, coalesce(nullif(trim(p.first_name || ' ' || p.last_name), ''), u.email::text), 'calisma'::text, min(s.created_at), null::bigint,
           string_agg(coalesce(v.name, 'Tüm kütüphaneler'), ', ' order by v.name nulls first)
      from public.study_staff s join auth.users u on u.id = s.user_id left join public.profiles p on p.id = s.user_id
      left join public.venues v on v.id = s.venue_id
      group by s.user_id, u.email, p.first_name, p.last_name
    order by 4, 3;
end;
$$;

-- Personel: kütüphaneye çalışma odası ekleme
create or replace function public.study_can_venue(p_venue bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (select 1 from public.study_staff s where s.user_id = auth.uid() and (s.venue_id is null or s.venue_id = p_venue));
$$;
revoke execute on function public.study_can_venue(bigint) from public, anon;
grant execute on function public.study_can_venue(bigint) to authenticated;

create or replace function public.study_add_room(p_venue bigint, p_name text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare nid bigint;
begin
  if not public.study_can_venue(p_venue) then raise exception 'Yetkiniz yok.'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Oda adı yazın.'; end if;
  if exists (select 1 from public.rooms where venue_id = p_venue and lower(name) = lower(trim(p_name))) then raise exception 'Bu tesiste aynı adla bir oda var.'; end if;
  insert into public.rooms(venue_id, name, study_open) values (p_venue, left(trim(p_name), 120), true) returning id into nid;
  return nid;
end $$;
revoke execute on function public.study_add_room(bigint, text) from public, anon;
grant execute on function public.study_add_room(bigint, text) to authenticated;

create or replace function public.study_my_venues()
returns table(venue_id bigint, venue_name text)
language sql stable security definer set search_path = '' as $$
  select v.id, v.name from public.venues v where v.kind = 'kutuphane' and public.study_can_venue(v.id) order by v.sort, v.name;
$$;
revoke execute on function public.study_my_venues() from public, anon;
grant execute on function public.study_my_venues() to authenticated;
