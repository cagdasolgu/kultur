-- =====================================================================
-- 013: Salon tahsis takibi (birim içi)
-- 012'den SONRA çalıştırılır.
--   Daha önce Google E-Tablolar'da ("SALON TAHSİSLERİ") tutulan aylık salon listesinin yerini alır.
--   Her kayıt: salon (ya da dış mekân), tarih-saat, etkinlik türü, etkinlik, kurum, yetkili,
--   teknik / sözleşme / ücret / tahsilat bilgisi, notlar, durum (opsiyon / kesin / iptal).
--   - Aynı salonda çakışan iki kayıt olamaz (iptaller hariç).
--   - Onaylanan çevrimiçi başvurular otomatik olarak takibe eklenir, iptal edilince düşer.
--   - Kayıtlar halka açık salon takviminde "dolu" (opsiyonlar "talep var") görünür; ayrıntı gösterilmez.
--   - Her değişiklik kim/ne zaman bilgisiyle geçmişe yazılır.
--   012'deki "Kapalı zamanlar" (hall_blocks) bu yapıya taşınır: türü "Kapalı" grubundan bir kayıt.
-- =====================================================================

-- Takip listesinde sütun olarak görünen salonlar
alter table public.rooms add column in_tracker boolean not null default false;
update public.rooms r set in_tracker = true
  from public.venues v
 where v.id = r.venue_id
   and ((v.name ilike 'Nâzım Hikmet%' and r.name in ('Gösteri Salonu', 'Balaban Salonu'))
     or (v.name ilike 'Konak%' and r.name = 'Serdar Şafak Sahnesi')
     or (v.name ilike 'Uğur Mumcu%' and r.name = 'Ana Sahne')
     or (v.name = 'Pancar Deposu' and r.name ilike 'Bahçe%'));

-- Etkinlik türleri (yönetimden düzenlenir)
create table public.hall_alloc_types (
  id        bigint generated always as identity primary key,
  name      text not null unique check (length(name) between 2 and 60),
  grp       text not null check (grp in ('belediye', 'dis', 'kapali')),   -- belediye etkinliği / dış kurum / salon kapalı
  color     text not null default '#64748b' check (color ~ '^#[0-9a-fA-F]{6}$'),
  sort      int not null default 0,
  is_active boolean not null default true
);
insert into public.hall_alloc_types (name, grp, color, sort) values
  ('NB Tiyatro', 'belediye', '#1d4ed8', 10), ('NB Konser', 'belediye', '#2563eb', 11), ('NB Gösteri', 'belediye', '#3b82f6', 12),
  ('NB Söyleşi', 'belediye', '#0891b2', 13), ('NB Seminer / Eğitim', 'belediye', '#0e7490', 14), ('NB Prova', 'belediye', '#6366f1', 15),
  ('NB Sinema', 'belediye', '#7c3aed', 16), ('NB Kütüphane', 'belediye', '#0f766e', 17), ('Kültür Eğitim Büro', 'belediye', '#15803d', 18),
  ('Belediye Etkinliği', 'belediye', '#1e40af', 19),
  ('Tiyatro', 'dis', '#ea580c', 30), ('Konser', 'dis', '#f97316', 31), ('Gösteri', 'dis', '#d97706', 32), ('Söyleşi', 'dis', '#ca8a04', 33),
  ('Seminer / Eğitim', 'dis', '#b45309', 34), ('Prova', 'dis', '#c2410c', 35), ('Sinema', 'dis', '#db2777', 36), ('Başka Sinema', 'dis', '#be185d', 37),
  ('Dış Etkinlik', 'dis', '#9a3412', 38),
  ('Rezerve - Kültür İçin', 'kapali', '#dc2626', 50), ('Teknik Nedenle Verilemez', 'kapali', '#991b1b', 51), ('Bakım / Kapalı', 'kapali', '#7f1d1d', 52);

-- Tahsis kayıtları
create table public.hall_allocs (
  id              bigint generated always as identity primary key,
  room_id         bigint references public.rooms(id) on delete restrict,
  place           text check (place is null or length(place) between 2 and 120),     -- salon dışı yer (Dış işler sütunu)
  starts_at       timestamptz not null,
  ends_at         timestamptz not null,
  all_day         boolean not null default false,
  type_id         bigint not null references public.hall_alloc_types(id),
  status          text not null default 'kesin' check (status in ('opsiyon', 'kesin', 'iptal')),
  title           text check (title is null or length(title) <= 150),
  org_name        text check (org_name is null or length(org_name) <= 150),
  contact_name    text check (contact_name is null or length(contact_name) <= 100),
  contact_phone   text check (contact_phone is null or length(contact_phone) <= 40),
  contact_email   text check (contact_email is null or contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  tech_needed     boolean,                 -- teknik isteniyor / istenmiyor / belirtilmedi
  contract_done   boolean not null default false,
  event_paid      boolean,                 -- etkinlik ücretli mi (bilet)
  hall_paid       boolean,                 -- salon ücretli mi
  fee             numeric(12, 2) check (fee is null or fee >= 0),
  payment_done    boolean not null default false,
  notes           text check (notes is null or length(notes) <= 2000),
  series_id       uuid,                    -- birlikte (tekrarlı) eklenen kayıtlar
  application_id  bigint unique references public.hall_applications(id) on delete set null,
  created_by      uuid default auth.uid() references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_by      uuid default auth.uid() references auth.users(id) on delete set null,
  updated_at      timestamptz not null default now(),
  check (ends_at > starts_at),
  check (ends_at - starts_at <= interval '3 days'),
  check (room_id is not null or place is not null),
  constraint hall_alloc_no_overlap exclude using gist (
    room_id with =, tstzrange(starts_at, ends_at, '[)') with &&) where (status <> 'iptal' and room_id is not null)
);
create index hall_allocs_time_idx on public.hall_allocs(starts_at);
create index hall_allocs_room_idx on public.hall_allocs(room_id, starts_at);
create index hall_allocs_series_idx on public.hall_allocs(series_id) where series_id is not null;
create index hall_allocs_type_idx on public.hall_allocs(type_id);
create index hall_allocs_cby_idx on public.hall_allocs(created_by);
create index hall_allocs_uby_idx on public.hall_allocs(updated_by);

-- Değişiklik geçmişi
create table public.hall_alloc_log (
  id        bigint generated always as identity primary key,
  alloc_id  bigint not null,
  action    text not null check (action in ('ekle', 'degistir', 'sil')),
  changes   jsonb not null default '{}',
  by_user   uuid references auth.users(id) on delete set null,
  at        timestamptz not null default now()
);
create index hall_alloc_log_alloc_idx on public.hall_alloc_log(alloc_id, at);
create index hall_alloc_log_by_idx on public.hall_alloc_log(by_user);

create or replace function public.hall_alloc_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare o jsonb; n jsonb; d jsonb := '{}'; k text;
begin
  if tg_op = 'INSERT' then
    insert into public.hall_alloc_log (alloc_id, action, by_user) values (new.id, 'ekle', auth.uid());
    return new;
  elsif tg_op = 'DELETE' then
    insert into public.hall_alloc_log (alloc_id, action, changes, by_user)
    values (old.id, 'sil', jsonb_build_object('title', old.title, 'starts_at', old.starts_at), auth.uid());
    return old;
  end if;
  o := to_jsonb(old); n := to_jsonb(new);
  for k in select jsonb_object_keys(n) loop
    if k not in ('updated_at', 'updated_by') and (o -> k) is distinct from (n -> k) then
      d := d || jsonb_build_object(k, jsonb_build_array(o -> k, n -> k));
    end if;
  end loop;
  if d <> '{}' then insert into public.hall_alloc_log (alloc_id, action, changes, by_user) values (new.id, 'degistir', d, auth.uid()); end if;
  return new;
end $$;
create trigger hall_alloc_audit after insert or update or delete on public.hall_allocs
  for each row execute function public.hall_alloc_audit();

create or replace function public.hall_alloc_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end $$;
create trigger hall_alloc_touch before update on public.hall_allocs
  for each row execute function public.hall_alloc_touch();
revoke execute on function public.hall_alloc_audit() from public, anon, authenticated;
revoke execute on function public.hall_alloc_touch() from public, anon, authenticated;

-- Yetki: yalnız yönetim
alter table public.hall_alloc_types enable row level security;
alter table public.hall_allocs      enable row level security;
alter table public.hall_alloc_log   enable row level security;
create policy "hat_admin_all" on public.hall_alloc_types for all using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "ha_admin_all"  on public.hall_allocs      for all using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "hal_admin_sel" on public.hall_alloc_log   for select using ((select public.is_admin()));
revoke all on public.hall_alloc_types, public.hall_allocs, public.hall_alloc_log from anon;
grant select, insert, update, delete on public.hall_alloc_types, public.hall_allocs to authenticated;
grant select on public.hall_alloc_log to authenticated;

/* ---------- Onaylanan başvuru → takip kaydı ---------- */
create or replace function public.hall_app_to_alloc()
returns trigger language plpgsql security definer set search_path = '' as $$
declare t bigint;
begin
  if new.status = 'onaylandi' and old.status is distinct from 'onaylandi' then
    select id into t from public.hall_alloc_types
     where grp = 'dis' and name = case
       when new.event_type in ('Konferans', 'Eğitim') then 'Seminer / Eğitim'
       when new.event_type in ('Tiyatro', 'Konser', 'Gösteri', 'Söyleşi', 'Sinema') then new.event_type
       else 'Dış Etkinlik' end;
    if t is null then select id into t from public.hall_alloc_types where grp = 'dis' order by sort limit 1; end if;
    insert into public.hall_allocs (room_id, starts_at, ends_at, type_id, status, title, org_name, contact_name, contact_phone, contact_email,
                                    tech_needed, event_paid, notes, application_id)
    values (new.room_id, coalesce(new.setup_at, new.starts_at), new.ends_at, t, 'kesin', new.event_title,
            coalesce(new.org_name, new.contact_name), new.contact_name, new.contact_phone, new.contact_email,
            cardinality(new.tech) > 0 or new.extra_needs is not null, new.ticketed,
            'Çevrimiçi başvuru ' || new.app_no, new.id)
    on conflict (application_id) do update
      set status = 'kesin', room_id = excluded.room_id, starts_at = excluded.starts_at, ends_at = excluded.ends_at;
  elsif old.status = 'onaylandi' and new.status <> 'onaylandi' then
    update public.hall_allocs set status = 'iptal' where application_id = new.id;
  end if;
  return new;
end $$;
create trigger hall_app_to_alloc after update of status on public.hall_applications
  for each row execute function public.hall_app_to_alloc();
revoke execute on function public.hall_app_to_alloc() from public, anon, authenticated;

-- Önceden onaylanmış başvurular ve kapalı zamanlar taşınır
insert into public.hall_allocs (room_id, starts_at, ends_at, type_id, title, org_name, contact_name, contact_phone, contact_email, event_paid, notes, application_id)
select h.room_id, coalesce(h.setup_at, h.starts_at), h.ends_at, (select id from public.hall_alloc_types where name = 'Dış Etkinlik'),
       h.event_title, coalesce(h.org_name, h.contact_name), h.contact_name, h.contact_phone, h.contact_email, h.ticketed,
       'Çevrimiçi başvuru ' || h.app_no, h.id
  from public.hall_applications h where h.status = 'onaylandi';
insert into public.hall_allocs (room_id, starts_at, ends_at, type_id, title)
select k.room_id, k.starts_at, k.ends_at, (select id from public.hall_alloc_types where name = 'Bakım / Kapalı'), k.reason
  from public.hall_blocks k;

/* ---------- Halka açık salon takvimi: takip kayıtları + değerlendirmedeki başvurular + kurs seansları ---------- */
create or replace function public.hall_busy(p_room bigint, p_from date, p_to date)
returns table (kind text, starts_at timestamptz, ends_at timestamptz, label text)
language sql stable security definer set search_path = '' as $$
  with rng as (select (p_from::timestamp at time zone 'Europe/Istanbul') a, ((p_to + 1)::timestamp at time zone 'Europe/Istanbul') b)
  select case when x.status = 'opsiyon' then 'talep' else 'dolu' end, x.starts_at, x.ends_at,
         case when x.status = 'opsiyon' then 'Ön rezervasyon var' when t.grp = 'kapali' then 'Kapalı' else 'Dolu' end
    from public.hall_allocs x join public.hall_alloc_types t on t.id = x.type_id, rng
   where x.room_id = p_room and x.status <> 'iptal' and x.ends_at > rng.a and x.starts_at < rng.b
  union all
  select 'talep', coalesce(h.setup_at, h.starts_at), h.ends_at, 'Değerlendirmede başvuru var'
    from public.hall_applications h, rng where h.room_id = p_room and h.status in ('alindi', 'inceleniyor', 'ek_bilgi') and h.ends_at > rng.a and coalesce(h.setup_at, h.starts_at) < rng.b
  union all
  select 'dolu', s.starts_at, s.ends_at, 'Kurum etkinliği'
    from public.sessions s join public.workshops w on w.id = s.workshop_id, rng
   where coalesce(s.room_id, w.room_id) = p_room and s.ends_at > rng.a and s.starts_at < rng.b
$$;
grant execute on function public.hall_busy(bigint, date, date) to anon, authenticated;

drop table public.hall_blocks;

/* Onaylarken çakışma mesajı takip çizelgesini de kapsar */
create or replace function public.admin_set_hall_status(p_id bigint, p_status text, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare n int := 0;
begin
  if not public.is_admin() then raise exception 'Yetkisiz'; end if;
  if p_status not in ('inceleniyor', 'ek_bilgi', 'onaylandi', 'reddedildi', 'iptal') then raise exception 'Geçersiz durum.'; end if;
  if p_status in ('ek_bilgi', 'reddedildi') and length(coalesce(trim(p_note), '')) < 5 then
    raise exception 'Bu durum için başvurana iletilecek bir açıklama yazın.';
  end if;
  begin
    update public.hall_applications
       set status = p_status, status_note = nullif(trim(p_note), ''), updated_at = now(),
           decided_at = case when p_status in ('onaylandi', 'reddedildi') then now() else decided_at end
     where id = p_id;
    get diagnostics n = row_count;
  exception when exclusion_violation then
    raise exception 'Bu salonda aynı saatlerde onaylı başka bir tahsis ya da takip çizelgesinde bir kayıt var.';
  end;
  if n = 0 then raise exception 'Başvuru bulunamadı.'; end if;
  insert into public.hall_app_events (app_id, status, note, by_staff) values (p_id, p_status, nullif(trim(p_note), ''), true);
end $$;
