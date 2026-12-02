-- =====================================================================
-- 012: Salon tahsisi başvuruları
-- 011'den SONRA çalıştırılır.
--   Tahsise açık salonlar (rooms.tahsis_open), başvurular, durum geçmişi, ek belgeler (özel depolama),
--   salon takvimi (onaylı tahsis + kurum etkinlikleri + kapalı zamanlar), otomatik e-posta kuyruğu.
--   E-postalar email_outbox tablosunda sıraya girer; gönderim hesabı tanımlanınca gönderilir.
-- =====================================================================

-- Salon bilgileri
alter table public.rooms
  add column tahsis_open  boolean not null default false,
  add column tahsis_info  text,
  add column features     text[] not null default '{}';

-- Ad olarak salon/sahne/galeri olan alanlar başlangıçta tahsise açık (yönetimden değiştirilebilir)
update public.rooms set tahsis_open = true
 where name ~* '(salon|sahne|galeri)' and name !~* '(atölye|mutfak|kamp)';

-- Ayarlar (tek satır)
create table public.hall_settings (
  id               int primary key default 1 check (id = 1),
  is_open          boolean not null default true,
  info             text,
  min_days_before  int not null default 15 check (min_days_before between 0 and 365),
  max_days_ahead   int not null default 180 check (max_days_ahead between 7 and 730),
  max_hours        int not null default 12 check (max_hours between 1 and 72),
  event_types      text[] not null default '{Tiyatro,Konser,Gösteri,Konferans,Söyleşi,Sinema,Eğitim,Diğer}',
  tech_options     text[] not null default '{"Ses sistemi","Işık sistemi","Projeksiyon / Perde","Kablosuz mikrofon",Kürsü,"Masa / Sandalye düzeni",Kulis}',
  rules_url        text check (rules_url is null or rules_url ~ '^https://'),
  kvkk_url         text check (kvkk_url is null or kvkk_url ~ '^https://'),
  notify_email     text check (notify_email is null or notify_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  updated_at       timestamptz not null default now()
);
insert into public.hall_settings (info) values (
  'Nilüfer Belediyesi kültür merkezlerindeki salonların kurum, dernek, okul ve kişilere tahsisi için başvuru. Salonu ve tarihi seçin, etkinlik bilgilerinizi girin; başvurunuz incelendikten sonra size e-posta ile dönüş yapılır.');

-- Kurum etkinlikleri / bakım için kapalı zamanlar
create table public.hall_blocks (
  id         bigint generated always as identity primary key,
  room_id    bigint not null references public.rooms(id) on delete cascade,
  starts_at  timestamptz not null,
  ends_at    timestamptz not null check (ends_at > starts_at),
  reason     text
);
create index hall_blocks_room_idx on public.hall_blocks(room_id, starts_at);

-- Başvurular
create sequence public.hall_app_seq;
create table public.hall_applications (
  id               bigint generated always as identity primary key,
  app_no           text not null unique,
  user_id          uuid not null references auth.users(id) on delete cascade,
  room_id          bigint not null references public.rooms(id),
  applicant_type   text not null check (applicant_type in ('kisi', 'kurum')),
  org_name         text check (org_name is null or length(org_name) <= 150),
  org_kind         text,
  org_activity     text check (org_activity is null or length(org_activity) <= 200),   -- faaliyet alanı
  contact_name     text not null check (length(contact_name) <= 100),
  contact_phone    text not null check (contact_phone ~ '^05\d{9}$'),
  contact_email    text not null check (contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  event_title      text not null check (length(event_title) between 3 and 150),
  event_type       text not null,
  event_type_other text check (event_type_other is null or length(event_type_other) <= 80),
  event_purpose    text not null check (length(event_purpose) between 5 and 1000),     -- etkinliğin amacı
  description      text not null check (length(description) between 10 and 3000),   -- açıklamalar
  starts_at        timestamptz not null,
  ends_at          timestamptz not null,
  setup_at         timestamptz,            -- kurulum / prova başlangıcı (salon bu andan itibaren dolu sayılır)
  alt_starts_at    timestamptz,            -- alternatif tarih (aynı saatlerde)
  audience         int not null check (audience between 1 and 100000),
  ticketed         boolean not null default false,
  tech             text[] not null default '{}',
  extra_needs      text check (extra_needs is null or length(extra_needs) <= 1000),
  files            jsonb not null default '[]',      -- [{path, name, size}]
  status           text not null default 'alindi'
                   check (status in ('alindi', 'inceleniyor', 'ek_bilgi', 'onaylandi', 'reddedildi', 'iptal')),
  status_note      text check (status_note is null or length(status_note) <= 2000),   -- başvurana iletilen açıklama
  internal_note    text check (internal_note is null or length(internal_note) <= 2000),-- yalnız yönetim
  terms_accepted_at timestamptz not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  decided_at       timestamptz,
  check (ends_at > starts_at),
  check (setup_at is null or setup_at <= starts_at),
  -- Aynı salonda çakışan iki onaylı tahsis olamaz
  constraint hall_no_overlap exclude using gist (
    room_id with =, tstzrange(coalesce(setup_at, starts_at), ends_at, '[)') with &&) where (status = 'onaylandi')
);
create index hall_apps_user_idx on public.hall_applications(user_id, created_at desc);
create index hall_apps_room_idx on public.hall_applications(room_id, starts_at);

-- Durum geçmişi (başvurana görünen zaman çizelgesi)
create table public.hall_app_events (
  id          bigint generated always as identity primary key,
  app_id      bigint not null references public.hall_applications(id) on delete cascade,
  status      text not null,
  note        text,
  by_staff    boolean not null default false,
  created_at  timestamptz not null default now()
);
create index hall_app_events_app_idx on public.hall_app_events(app_id, created_at);

-- Otomatik e-posta kuyruğu
create table public.email_outbox (
  id          bigint generated always as identity primary key,
  to_email    text not null,
  subject     text not null,
  body        text not null,
  kind        text not null,
  app_id      bigint references public.hall_applications(id) on delete set null,
  status      text not null default 'bekliyor' check (status in ('bekliyor', 'gonderildi', 'hata', 'iptal')),
  error       text,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz
);
create index email_outbox_status_idx on public.email_outbox(status, created_at);
create index email_outbox_app_idx on public.email_outbox(app_id);

-- RLS: başvuru tabloları yalnız yönetime açık; vatandaş kendi başvurularını RPC ile görür (iç not gizli kalır)
alter table public.hall_settings     enable row level security;
alter table public.hall_blocks       enable row level security;
alter table public.hall_applications enable row level security;
alter table public.hall_app_events   enable row level security;
alter table public.email_outbox      enable row level security;
create policy "hall_settings_read"  on public.hall_settings for select using (true);
create policy "hall_settings_admin" on public.hall_settings for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "hall_blocks_admin_sel" on public.hall_blocks for select using ((select public.is_admin()));
create policy "hall_blocks_admin_ins" on public.hall_blocks for insert with check ((select public.is_admin()));
create policy "hall_blocks_admin_del" on public.hall_blocks for delete using ((select public.is_admin()));
create policy "hall_apps_admin_sel" on public.hall_applications for select using ((select public.is_admin()));
create policy "hall_app_events_admin_sel" on public.hall_app_events for select using ((select public.is_admin()));
create policy "email_outbox_admin_sel" on public.email_outbox for select using ((select public.is_admin()));
revoke insert, update, delete, truncate on public.hall_applications, public.hall_app_events, public.email_outbox from anon, authenticated;
revoke insert, delete, truncate on public.hall_settings from anon, authenticated;
revoke update on public.hall_blocks from anon, authenticated;
grant select on public.hall_applications, public.hall_app_events, public.email_outbox, public.hall_blocks to authenticated;
grant insert, delete on public.hall_blocks to authenticated;
-- rooms: tahsis alanlarını yönetim günceller (mevcut rooms politikaları geçerli)

-- Ek belgeler: özel depolama (kullanıcı kendi klasörüne yükler; yönetim hepsini okur)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tahsis', 'tahsis', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;
create policy "tahsis_owner_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'tahsis' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "tahsis_owner_select" on storage.objects for select to authenticated
  using (bucket_id = 'tahsis' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_admin())));
create policy "tahsis_owner_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'tahsis' and (storage.foldername(name))[1] = (select auth.uid())::text);

/* ---------- E-posta metinleri ---------- */
create or replace function public.hall_mail(a public.hall_applications, kind text)
returns table (subject text, body text)
language plpgsql stable set search_path = '' as $$
declare
  salon text; tarih text; durum text;
begin
  select r.name || ' — ' || v.name into salon from public.rooms r join public.venues v on v.id = r.venue_id where r.id = a.room_id;
  tarih := to_char(a.starts_at at time zone 'Europe/Istanbul', 'DD.MM.YYYY HH24:MI') || '–' ||
           to_char(a.ends_at at time zone 'Europe/Istanbul', 'HH24:MI');
  if kind = 'alindi' then
    subject := 'Salon tahsis başvurunuz alındı (' || a.app_no || ')';
    body := 'Sayın ' || a.contact_name || E',\n\n' ||
      'Salon tahsis başvurunuz alınmıştır. Başvurunuz ilgili birim tarafından incelendikten sonra size e-posta ile bilgi verilecektir.' || E'\n\n' ||
      'Başvuru no: ' || a.app_no || E'\nEtkinlik: ' || a.event_title || E'\nSalon: ' || coalesce(salon, '-') || E'\nTarih: ' || tarih || E'\n\n' ||
      'Başvurunuzun durumunu sitemizdeki "Salon Tahsis Başvurularım" bölümünden izleyebilirsiniz.' || E'\n\nNilüfer Belediyesi\nKültür ve Sosyal İşler Müdürlüğü';
  elsif kind = 'birim' then
    subject := 'Yeni salon tahsis başvurusu: ' || a.app_no || ' — ' || coalesce(salon, '');
    body := 'Yeni bir salon tahsis başvurusu alındı.' || E'\n\nBaşvuru no: ' || a.app_no || E'\nBaşvuran: ' ||
      coalesce(a.org_name || ' / ', '') || a.contact_name || ' (' || a.contact_phone || ', ' || a.contact_email || ')' ||
      E'\nEtkinlik: ' || a.event_title || ' (' || a.event_type || ')' || E'\nSalon: ' || coalesce(salon, '-') || E'\nTarih: ' || tarih ||
      E'\nKatılımcı: ' || a.audience || E'\nÜcretli: ' || case when a.ticketed then 'Evet' else 'Hayır' end ||
      E'\n\nBaşvuruyu yönetim panelindeki "Salon Tahsisi" bölümünden değerlendirebilirsiniz.';
  else
    durum := case kind when 'onaylandi' then 'ONAYLANMIŞTIR' when 'reddedildi' then 'olumsuz sonuçlanmıştır'
                       when 'ek_bilgi' then 'için ek bilgi/belge gerekmektedir' when 'inceleniyor' then 'incelemeye alınmıştır'
                       when 'iptal' then 'iptal edilmiştir' else kind end;
    subject := 'Salon tahsis başvurunuz hakkında (' || a.app_no || ')';
    body := 'Sayın ' || a.contact_name || E',\n\n' || a.app_no || ' numaralı "' || a.event_title || '" başvurunuz ' || durum || '.' || E'\n\n' ||
      'Salon: ' || coalesce(salon, '-') || E'\nTarih: ' || tarih || E'\n' ||
      case when coalesce(a.status_note, '') <> '' then E'\nAçıklama: ' || a.status_note || E'\n' else '' end ||
      case when kind = 'ek_bilgi' then E'\nLütfen sitemizdeki "Salon Tahsis Başvurularım" bölümünden istenen bilgi ve belgeleri iletiniz.\n' else '' end ||
      E'\nNilüfer Belediyesi\nKültür ve Sosyal İşler Müdürlüğü';
  end if;
  return next;
end $$;

/* Durum değişince geçmiş ve e-posta kaydı */
create or replace function public.hall_app_notify()
returns trigger language plpgsql security definer set search_path = '' as $$
declare m record; st public.hall_settings;
begin
  if tg_op = 'INSERT' then
    insert into public.hall_app_events (app_id, status, note) values (new.id, 'alindi', null);
    select * into m from public.hall_mail(new, 'alindi');
    insert into public.email_outbox (to_email, subject, body, kind, app_id) values (new.contact_email, m.subject, m.body, 'alindi', new.id);
    select * into st from public.hall_settings where id = 1;
    if st.notify_email is not null then
      select * into m from public.hall_mail(new, 'birim');
      insert into public.email_outbox (to_email, subject, body, kind, app_id) values (st.notify_email, m.subject, m.body, 'birim', new.id);
    end if;
  elsif new.status is distinct from old.status
        and not (old.status = 'ek_bilgi' and new.status = 'inceleniyor') then   -- başvuranın ek bilgi yanıtı için e-posta yok
    select * into m from public.hall_mail(new, new.status);
    insert into public.email_outbox (to_email, subject, body, kind, app_id) values (new.contact_email, m.subject, m.body, new.status, new.id);
  end if;
  return null;
end $$;
create trigger hall_app_notify after insert or update of status on public.hall_applications
  for each row execute function public.hall_app_notify();
revoke execute on function public.hall_app_notify() from public, anon, authenticated;
revoke execute on function public.hall_mail(public.hall_applications, text) from public, anon, authenticated;

/* ---------- Salon takvimi: dolu (onaylı/kurum/kapalı) ve talep var (değerlendirmede) ---------- */
create or replace function public.hall_busy(p_room bigint, p_from date, p_to date)
returns table (kind text, starts_at timestamptz, ends_at timestamptz, label text)
language sql stable security definer set search_path = '' as $$
  with rng as (select (p_from::timestamp at time zone 'Europe/Istanbul') a, ((p_to + 1)::timestamp at time zone 'Europe/Istanbul') b)
  select 'dolu', coalesce(h.setup_at, h.starts_at), h.ends_at, 'Tahsisli'
    from public.hall_applications h, rng where h.room_id = p_room and h.status = 'onaylandi' and h.ends_at > rng.a and coalesce(h.setup_at, h.starts_at) < rng.b
  union all
  select 'talep', coalesce(h.setup_at, h.starts_at), h.ends_at, 'Değerlendirmede başvuru var'
    from public.hall_applications h, rng where h.room_id = p_room and h.status in ('alindi', 'inceleniyor', 'ek_bilgi') and h.ends_at > rng.a and coalesce(h.setup_at, h.starts_at) < rng.b
  union all
  select 'dolu', s.starts_at, s.ends_at, 'Kurum etkinliği'
    from public.sessions s join public.workshops w on w.id = s.workshop_id, rng
   where coalesce(s.room_id, w.room_id) = p_room and s.ends_at > rng.a and s.starts_at < rng.b
  union all
  select 'dolu', k.starts_at, k.ends_at, coalesce(k.reason, 'Kapalı')
    from public.hall_blocks k, rng where k.room_id = p_room and k.ends_at > rng.a and k.starts_at < rng.b
$$;
grant execute on function public.hall_busy(bigint, date, date) to anon, authenticated;

/* ---------- Başvuru ---------- */
create or replace function public.submit_hall_application(p jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid(); st public.hall_settings; rm record;
  s timestamptz := (p->>'starts_at')::timestamptz; e timestamptz := (p->>'ends_at')::timestamptz;
  su timestamptz := nullif(p->>'setup_at', '')::timestamptz;
  no text; files jsonb := coalesce(p->'files', '[]'::jsonb);
begin
  if uid is null then raise exception 'Başvuru için giriş yapmalısınız.'; end if;
  if not coalesce((p->>'accept')::boolean, false) then raise exception 'Salon kullanım koşullarını ve KVKK metnini onaylamalısınız.'; end if;
  select * into st from public.hall_settings where id = 1;
  if not st.is_open then raise exception 'Salon tahsis başvuruları şu an kapalı.'; end if;
  select r.*, v.name venue_name into rm from public.rooms r join public.venues v on v.id = r.venue_id where r.id = (p->>'room_id')::bigint;
  if rm.id is null or not rm.tahsis_open then raise exception 'Seçilen salon tahsise açık değil.'; end if;
  if s is null or e is null or e <= s then raise exception 'Başlangıç ve bitiş saatini kontrol edin.'; end if;
  if su is not null and (su > s or s - su > interval '12 hours') then raise exception 'Kurulum saati başlangıçtan önce ve en fazla 12 saat önce olmalı.'; end if;
  if e - coalesce(su, s) > make_interval(hours => st.max_hours) then raise exception 'Tahsis süresi kurulum dahil en fazla % saat olabilir.', st.max_hours; end if;
  if (s at time zone 'Europe/Istanbul')::date < (now() at time zone 'Europe/Istanbul')::date + st.min_days_before then
    raise exception 'Başvurular etkinlik tarihinden en az % gün önce yapılmalıdır.', st.min_days_before;
  end if;
  if (s at time zone 'Europe/Istanbul')::date > (now() at time zone 'Europe/Istanbul')::date + st.max_days_ahead then
    raise exception 'En fazla % gün sonrası için başvuru yapılabilir.', st.max_days_ahead;
  end if;
  if exists (select 1 from public.hall_busy(rm.id, ((coalesce(su, s)) at time zone 'Europe/Istanbul')::date, (e at time zone 'Europe/Istanbul')::date) b
              where b.kind = 'dolu' and b.starts_at < e and b.ends_at > coalesce(su, s)) then
    raise exception 'Salon seçtiğiniz saatlerde dolu. Lütfen takvimden boş bir zaman seçin.';
  end if;
  if rm.capacity is not null and (p->>'audience')::int > rm.capacity then
    raise exception 'Katılımcı sayısı salon kapasitesini (%) aşıyor.', rm.capacity;
  end if;
  if (p->>'event_type') <> all (st.event_types) then raise exception 'Geçersiz etkinlik türü.'; end if;
  if (p->>'event_type') = 'Diğer' and length(coalesce(trim(p->>'event_type_other'), '')) < 2 then raise exception 'Etkinlik türünü yazın.'; end if;
  if (p->>'applicant_type') = 'kurum' and length(coalesce(trim(p->>'org_name'), '')) < 2 then raise exception 'Kurum adını yazın.'; end if;
  if nullif(p->>'alt_starts_at', '') is not null and (p->>'alt_starts_at')::timestamptz < now() then raise exception 'Alternatif tarih geçmişte olamaz.'; end if;
  if exists (select 1 from jsonb_array_elements_text(coalesce(p->'tech', '[]'::jsonb)) t where t <> all (st.tech_options)) then raise exception 'Geçersiz teknik ihtiyaç seçimi.'; end if;
  if jsonb_typeof(files) <> 'array' or jsonb_array_length(files) > 5
     or exists (select 1 from jsonb_array_elements(files) f where (f->>'path') not like uid::text || '/%') then
    raise exception 'Belgeler geçersiz.';
  end if;
  if (select count(*) from public.hall_applications where user_id = uid and status in ('alindi', 'inceleniyor', 'ek_bilgi')) >= 5 then
    raise exception 'Değerlendirmede en fazla 5 başvurunuz olabilir.';
  end if;

  no := 'ST-' || to_char(now() at time zone 'Europe/Istanbul', 'YYYY') || '-' || lpad(nextval('public.hall_app_seq')::text, 4, '0');
  insert into public.hall_applications (app_no, user_id, room_id, applicant_type, org_name, org_kind, org_activity, contact_name, contact_phone, contact_email,
      event_title, event_type, event_type_other, event_purpose, description, starts_at, ends_at, setup_at, alt_starts_at, audience, ticketed, tech, extra_needs, files, terms_accepted_at)
  values (no, uid, rm.id, p->>'applicant_type', nullif(trim(p->>'org_name'), ''), nullif(p->>'org_kind', ''), nullif(trim(p->>'org_activity'), ''),
      trim(p->>'contact_name'), p->>'contact_phone', lower(trim(p->>'contact_email')),
      trim(p->>'event_title'), p->>'event_type', nullif(trim(p->>'event_type_other'), ''), trim(p->>'event_purpose'), trim(p->>'description'),
      s, e, su, nullif(p->>'alt_starts_at', '')::timestamptz, (p->>'audience')::int,
      coalesce((p->>'ticketed')::boolean, false),
      coalesce(array(select jsonb_array_elements_text(p->'tech')), '{}'), nullif(trim(p->>'extra_needs'), ''), files, now());
  return no;
end $$;
revoke execute on function public.submit_hall_application(jsonb) from public, anon;
grant execute on function public.submit_hall_application(jsonb) to authenticated;

/* Kendi başvurularım (iç not hariç) + geçmiş */
create or replace function public.my_hall_applications()
returns table (id bigint, app_no text, room_name text, venue_name text, event_title text, event_type text, starts_at timestamptz,
               ends_at timestamptz, setup_at timestamptz, alt_starts_at timestamptz, audience int, status text, status_note text, files jsonb,
               created_at timestamptz, history jsonb)
language sql stable security definer set search_path = '' as $$
  select h.id, h.app_no, r.name, v.name, h.event_title, h.event_type, h.starts_at, h.ends_at, h.setup_at, h.alt_starts_at, h.audience, h.status,
         h.status_note, h.files, h.created_at,
         coalesce((select jsonb_agg(jsonb_build_object('status', e.status, 'note', e.note, 'by_staff', e.by_staff, 'at', e.created_at) order by e.created_at)
                     from public.hall_app_events e where e.app_id = h.id), '[]')
    from public.hall_applications h join public.rooms r on r.id = h.room_id join public.venues v on v.id = r.venue_id
   where h.user_id = auth.uid()
   order by h.created_at desc
$$;
revoke execute on function public.my_hall_applications() from public, anon;
grant execute on function public.my_hall_applications() to authenticated;

/* Başvuranın ek bilgi yanıtı */
create or replace function public.reply_hall_application(p_id bigint, p_note text, p_files jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.hall_applications; uid uuid := auth.uid(); f jsonb := coalesce(p_files, '[]'::jsonb);
begin
  select * into a from public.hall_applications where id = p_id and user_id = uid;
  if a.id is null then raise exception 'Başvuru bulunamadı.'; end if;
  if a.status <> 'ek_bilgi' then raise exception 'Bu başvuru için ek bilgi istenmemiş.'; end if;
  if length(coalesce(trim(p_note), '')) < 3 and jsonb_array_length(f) = 0 then raise exception 'Açıklama yazın ya da belge ekleyin.'; end if;
  if jsonb_array_length(a.files) + jsonb_array_length(f) > 10
     or exists (select 1 from jsonb_array_elements(f) x where (x->>'path') not like uid::text || '/%') then
    raise exception 'Belgeler geçersiz.';
  end if;
  update public.hall_applications set files = a.files || f, status = 'inceleniyor', updated_at = now() where id = p_id;
  insert into public.hall_app_events (app_id, status, note) values (p_id, 'yanit', left(trim(p_note), 2000));
end $$;
revoke execute on function public.reply_hall_application(bigint, text, jsonb) from public, anon;
grant execute on function public.reply_hall_application(bigint, text, jsonb) to authenticated;

/* Başvuranın iptali */
create or replace function public.cancel_hall_application(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.hall_applications;
begin
  select * into a from public.hall_applications where id = p_id and user_id = auth.uid();
  if a.id is null then raise exception 'Başvuru bulunamadı.'; end if;
  if a.status not in ('alindi', 'inceleniyor', 'ek_bilgi', 'onaylandi') then raise exception 'Bu başvuru iptal edilemez.'; end if;
  update public.hall_applications set status = 'iptal', updated_at = now() where id = p_id;
  insert into public.hall_app_events (app_id, status, note) values (p_id, 'iptal', 'Başvuru sahibi tarafından iptal edildi.');
end $$;
revoke execute on function public.cancel_hall_application(bigint) from public, anon;
grant execute on function public.cancel_hall_application(bigint) to authenticated;

/* Yönetim: durum değiştir (başvurana not + otomatik e-posta) */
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
    raise exception 'Bu salonda aynı saatlerde onaylı başka bir tahsis var.';
  end;
  if n = 0 then raise exception 'Başvuru bulunamadı.'; end if;
  insert into public.hall_app_events (app_id, status, note, by_staff) values (p_id, p_status, nullif(trim(p_note), ''), true);
end $$;
revoke execute on function public.admin_set_hall_status(bigint, text, text) from public, anon;
grant execute on function public.admin_set_hall_status(bigint, text, text) to authenticated;

create or replace function public.admin_set_hall_internal_note(p_id bigint, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Yetkisiz'; end if;
  update public.hall_applications set internal_note = nullif(trim(p_note), ''), updated_at = now() where id = p_id;
end $$;
revoke execute on function public.admin_set_hall_internal_note(bigint, text) from public, anon;
grant execute on function public.admin_set_hall_internal_note(bigint, text) to authenticated;
