-- =====================================================================
-- 015: Sanatçı başvuruları
-- 014'ten SONRA çalıştırılır.
--   Müdürlükle çalışmak isteyen sanatçı / grup / topluluk başvuruları: tanıtım, önerilen program,
--   uygun oldukları etkinlikler (milli bayramlar, festivaller…), bağlantılar ve belgeler.
--   Başvuru takibi (durum geçmişi, ek bilgi yanıtı, geri çekme), sanatçı havuzu, etkinlik için seçme,
--   puan / etiket / iç not ve otomatik e-postalar (email_outbox kuyruğu).
-- =====================================================================

create table public.artist_settings (
  id            int primary key default 1 check (id = 1),
  is_open       boolean not null default true,
  info          text,
  disciplines   text[] not null default '{Müzik,Tiyatro,Dans,"Gösteri / Performans","Çocuk Etkinliği","Söyleşi / Konferans","Edebiyat / Şiir","Sergi / Görsel Sanatlar","Sinema / Video",Atölye,Diğer}',
  occasions     text[] not null default '{"Milli bayramlar (23 Nisan, 19 Mayıs, 30 Ağustos, 29 Ekim)","Festivaller","Konser programları","Çocuk etkinlikleri","Mahalle ve açık hava etkinlikleri","Kültür merkezi programları","Anma ve özel günler"}',
  kvkk_url      text check (kvkk_url is null or kvkk_url ~ '^https://'),
  notify_email  text check (notify_email is null or notify_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  updated_at    timestamptz not null default now()
);
insert into public.artist_settings (info) values (
  'Nilüfer Belediyesi Kültür ve Sosyal İşler Müdürlüğü ile çalışmak isteyen sanatçı, grup ve toplulukların başvuru formudur. Kendinizi ve önerdiğiniz etkinliği tanıtın; başvurunuz değerlendirildikten sonra size e-posta ile dönüş yapılır. Uygun bulunan başvurular sanatçı havuzumuza alınır ve milli bayramlar, festivaller ve belediye etkinliklerinin programlarında değerlendirilir.');

create sequence public.artist_app_seq;
create table public.artist_applications (
  id                bigint generated always as identity primary key,
  app_no            text not null unique,
  user_id           uuid not null references auth.users(id) on delete cascade,
  applicant_type    text not null check (applicant_type in ('solo', 'grup', 'kurum')),
  artist_name       text not null check (length(artist_name) between 2 and 120),       -- sanatçı / sahne / grup adı
  members           int not null default 1 check (members between 1 and 500),
  contact_name      text not null check (length(contact_name) between 3 and 100),
  contact_phone     text not null check (contact_phone ~ '^05\d{9}$'),
  contact_email     text not null check (contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  city              text check (city is null or length(city) <= 60),
  discipline        text not null,
  discipline_other  text check (discipline_other is null or length(discipline_other) <= 80),
  bio               text not null check (length(bio) between 30 and 3000),             -- sanatçı / grup tanıtımı
  program           text not null check (length(program) between 30 and 3000),         -- önerilen etkinlik / repertuvar
  duration_min      int not null check (duration_min between 5 and 600),
  audiences         text[] not null default '{}',                                       -- çocuk / genç / yetişkin / tüm yaşlar
  spaces            text[] not null default '{}',                                       -- kapalı salon / açık hava
  occasions         text[] not null default '{}',
  tech_needs        text check (tech_needs is null or length(tech_needs) <= 2000),
  fee_type          text not null check (fee_type in ('ucretsiz', 'ucretli', 'gorusulur')),
  fee_amount        numeric(12, 2) check (fee_amount is null or fee_amount >= 0),
  links             text[] not null default '{}',
  files             jsonb not null default '[]',
  status            text not null default 'alindi'
                    check (status in ('alindi', 'inceleniyor', 'ek_bilgi', 'havuzda', 'secildi', 'reddedildi', 'geri_cekildi')),
  status_note       text check (status_note is null or length(status_note) <= 2000),   -- başvurana iletilen açıklama
  selected_for      text check (selected_for is null or length(selected_for) <= 200),  -- seçildiği etkinlik ve tarih
  internal_note     text check (internal_note is null or length(internal_note) <= 3000),
  rating            int check (rating is null or rating between 1 and 5),
  tags              text[] not null default '{}',
  terms_accepted_at timestamptz not null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  decided_at        timestamptz,
  check (cardinality(links) <= 6),
  check (cardinality(tags) <= 12)
);
create index artist_apps_user_idx on public.artist_applications(user_id, created_at desc);
create index artist_apps_status_idx on public.artist_applications(status, created_at desc);

create table public.artist_app_events (
  id          bigint generated always as identity primary key,
  app_id      bigint not null references public.artist_applications(id) on delete cascade,
  status      text not null,
  note        text,
  by_staff    boolean not null default false,
  created_at  timestamptz not null default now()
);
create index artist_app_events_app_idx on public.artist_app_events(app_id, created_at);

alter table public.email_outbox add column artist_app_id bigint references public.artist_applications(id) on delete set null;
create index email_outbox_artist_idx on public.email_outbox(artist_app_id);

alter table public.artist_settings     enable row level security;
alter table public.artist_applications enable row level security;
alter table public.artist_app_events   enable row level security;
create policy "artist_settings_read"  on public.artist_settings for select using (true);
create policy "artist_settings_admin" on public.artist_settings for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "artist_apps_admin_sel" on public.artist_applications for select using ((select public.is_admin()));
create policy "artist_events_admin_sel" on public.artist_app_events for select using ((select public.is_admin()));
revoke insert, update, delete, truncate on public.artist_applications, public.artist_app_events from anon, authenticated;
revoke insert, delete, truncate on public.artist_settings from anon, authenticated;
grant select on public.artist_applications, public.artist_app_events to authenticated;

-- Belgeler (portfolyo, teknik rider, fotoğraf): özel depolama
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sanatci', 'sanatci', false, 15728640, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;
create policy "sanatci_owner_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'sanatci' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "sanatci_owner_select" on storage.objects for select to authenticated
  using (bucket_id = 'sanatci' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_admin())));
create policy "sanatci_owner_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'sanatci' and (storage.foldername(name))[1] = (select auth.uid())::text);

/* ---------- E-posta metinleri ---------- */
create or replace function public.artist_mail(a public.artist_applications, kind text)
returns table (subject text, body text)
language plpgsql stable set search_path = '' as $$
declare imza text := E'\n\nNilüfer Belediyesi\nKültür ve Sosyal İşler Müdürlüğü';
        takip text := E'\n\nBaşvurunuzu sitemizdeki "Sanatçı Başvurusu" sayfasından ve Hesabım bölümünden izleyebilirsiniz.';
        aciklama text := case when coalesce(a.status_note, '') <> '' then E'\n\nAçıklama: ' || a.status_note else '' end;
begin
  case kind
  when 'alindi' then
    subject := 'Sanatçı başvurunuz alındı (' || a.app_no || ')';
    body := 'Sayın ' || a.contact_name || E',\n\n"' || a.artist_name || '" adına yaptığınız sanatçı başvurusu alınmıştır. ' ||
      'Başvurunuz müdürlüğümüz tarafından incelendikten sonra size e-posta ile bilgi verilecektir.' ||
      E'\n\nBaşvuru no: ' || a.app_no || E'\nAlan: ' || coalesce(nullif(a.discipline_other, ''), a.discipline) || takip || imza;
  when 'birim' then
    subject := 'Yeni sanatçı başvurusu: ' || a.artist_name || ' (' || a.app_no || ')';
    body := 'Yeni bir sanatçı başvurusu alındı.' || E'\n\nBaşvuru no: ' || a.app_no || E'\nSanatçı / grup: ' || a.artist_name ||
      ' (' || case a.applicant_type when 'solo' then 'solo' when 'grup' then a.members || ' kişilik grup' else 'kurum / topluluk' end || ')' ||
      E'\nAlan: ' || coalesce(nullif(a.discipline_other, ''), a.discipline) ||
      E'\nYetkili: ' || a.contact_name || ' (' || a.contact_phone || ', ' || a.contact_email || ')' ||
      E'\nSüre: ' || a.duration_min || ' dk' ||
      E'\nUygun etkinlikler: ' || coalesce(nullif(array_to_string(a.occasions, ', '), ''), '-') ||
      E'\n\nBaşvuruyu yönetim panelindeki "Sanatçı Başvuruları" bölümünden değerlendirebilirsiniz.';
  when 'inceleniyor' then
    subject := 'Sanatçı başvurunuz incelemeye alındı (' || a.app_no || ')';
    body := 'Sayın ' || a.contact_name || E',\n\n"' || a.artist_name || '" başvurunuz incelemeye alınmıştır. Değerlendirme sonucunda size yeniden bilgi verilecektir.' || takip || imza;
  when 'ek_bilgi' then
    subject := 'Sanatçı başvurunuz için ek bilgi gerekiyor (' || a.app_no || ')';
    body := 'Sayın ' || a.contact_name || E',\n\n"' || a.artist_name || '" başvurunuzu değerlendirebilmemiz için ek bilgi veya belgeye ihtiyaç duyulmaktadır.' ||
      aciklama || E'\n\nLütfen sitemizdeki "Sanatçı Başvurusu" sayfasında, "Başvurularım" bölümünden istenen bilgi ve belgeleri iletiniz.' || imza;
  when 'havuzda' then
    subject := 'Sanatçı başvurunuz olumlu değerlendirildi (' || a.app_no || ')';
    body := 'Sayın ' || a.contact_name || E',\n\n"' || a.artist_name || '" başvurunuz olumlu değerlendirilmiş ve sanatçı havuzumuza alınmıştır. ' ||
      'Milli bayramlar, festivaller ve belediyemizin düzenlediği etkinliklerin programları hazırlanırken başvurunuz değerlendirilecek; ' ||
      'uygun bir etkinlik olduğunda sizinle iletişime geçilecektir.' || aciklama || imza;
  when 'secildi' then
    subject := 'Etkinliğimiz için seçildiniz (' || a.app_no || ')';
    body := 'Sayın ' || a.contact_name || E',\n\n"' || a.artist_name || '" olarak ' ||
      coalesce('"' || nullif(a.selected_for, '') || '" etkinliği', 'düzenleyeceğimiz bir etkinlik') || ' için seçildiniz. ' ||
      'Program, teknik ihtiyaçlar ve diğer ayrıntılar için müdürlüğümüz sizinle iletişime geçecektir.' || aciklama || imza;
  when 'reddedildi' then
    subject := 'Sanatçı başvurunuz hakkında (' || a.app_no || ')';
    body := 'Sayın ' || a.contact_name || E',\n\n"' || a.artist_name || '" başvurunuz değerlendirilmiş, ancak şu an için programlarımıza uygun bulunamamıştır. ' ||
      'İlginiz için teşekkür eder, ileride yeni bir başvuru yapabileceğinizi hatırlatırız.' || aciklama || imza;
  when 'geri_cekildi' then
    subject := 'Sanatçı başvurunuz geri çekildi (' || a.app_no || ')';
    body := 'Sayın ' || a.contact_name || E',\n\n"' || a.artist_name || '" başvurunuz isteğiniz üzerine geri çekilmiştir.' || imza;
  else
    subject := 'Sanatçı başvurunuz hakkında (' || a.app_no || ')';
    body := 'Sayın ' || a.contact_name || E',\n\nBaşvurunuzun durumu güncellenmiştir.' || aciklama || takip || imza;
  end case;
  return next;
end $$;
revoke execute on function public.artist_mail(public.artist_applications, text) from public, anon, authenticated;

create or replace function public.artist_app_notify()
returns trigger language plpgsql security definer set search_path = '' as $$
declare m record; st public.artist_settings;
begin
  if tg_op = 'INSERT' then
    insert into public.artist_app_events (app_id, status) values (new.id, 'alindi');
    select * into m from public.artist_mail(new, 'alindi');
    insert into public.email_outbox (to_email, subject, body, kind, artist_app_id) values (new.contact_email, m.subject, m.body, 'sanatci_alindi', new.id);
    select * into st from public.artist_settings where id = 1;
    if st.notify_email is not null then
      select * into m from public.artist_mail(new, 'birim');
      insert into public.email_outbox (to_email, subject, body, kind, artist_app_id) values (st.notify_email, m.subject, m.body, 'sanatci_birim', new.id);
    end if;
  elsif new.status is distinct from old.status
        and not (old.status = 'ek_bilgi' and new.status = 'inceleniyor') then      -- başvuranın ek bilgi yanıtı için e-posta yok
    select * into m from public.artist_mail(new, new.status);
    insert into public.email_outbox (to_email, subject, body, kind, artist_app_id) values (new.contact_email, m.subject, m.body, 'sanatci_' || new.status, new.id);
  end if;
  return null;
end $$;
create trigger artist_app_notify after insert or update of status on public.artist_applications
  for each row execute function public.artist_app_notify();
revoke execute on function public.artist_app_notify() from public, anon, authenticated;

/* ---------- Başvuru ---------- */
create or replace function public.submit_artist_application(p jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid(); st public.artist_settings; no text;
  files jsonb := coalesce(p->'files', '[]'::jsonb);
  occ text[] := coalesce(array(select jsonb_array_elements_text(coalesce(p->'occasions', '[]'::jsonb))), '{}');
  aud text[] := coalesce(array(select jsonb_array_elements_text(coalesce(p->'audiences', '[]'::jsonb))), '{}');
  spc text[] := coalesce(array(select jsonb_array_elements_text(coalesce(p->'spaces', '[]'::jsonb))), '{}');
  lnk text[] := coalesce(array(select trim(x) from jsonb_array_elements_text(coalesce(p->'links', '[]'::jsonb)) x where trim(x) <> ''), '{}');
  typ text := p->>'applicant_type';
begin
  if uid is null then raise exception 'Başvuru için giriş yapmalısınız.'; end if;
  if not coalesce((p->>'accept')::boolean, false) then raise exception 'KVKK aydınlatma metnini onaylamalısınız.'; end if;
  select * into st from public.artist_settings where id = 1;
  if not st.is_open then raise exception 'Sanatçı başvuruları şu an kapalı.'; end if;
  if typ is null or typ not in ('solo', 'grup', 'kurum') then raise exception 'Başvuru türünü seçin.'; end if;
  if (p->>'discipline') is null or (p->>'discipline') <> all (st.disciplines) then raise exception 'Sanat alanını seçin.'; end if;
  if (p->>'discipline') = 'Diğer' and length(coalesce(trim(p->>'discipline_other'), '')) < 2 then raise exception 'Sanat alanını yazın.'; end if;
  if exists (select 1 from unnest(occ) o where o <> all (st.occasions)) then raise exception 'Geçersiz etkinlik seçimi.'; end if;
  if exists (select 1 from unnest(aud) x where x not in ('Çocuk', 'Genç', 'Yetişkin', 'Tüm yaşlar')) then raise exception 'Geçersiz izleyici seçimi.'; end if;
  if exists (select 1 from unnest(spc) x where x not in ('Kapalı salon', 'Açık hava')) then raise exception 'Geçersiz mekân seçimi.'; end if;
  if cardinality(lnk) > 6 or exists (select 1 from unnest(lnk) x where x !~ '^https?://[^\s]+\.[^\s]+$' or length(x) > 300) then
    raise exception 'Bağlantılar http(s):// ile başlamalı (en fazla 6).';
  end if;
  if coalesce(p->>'fee_type', '') not in ('ucretsiz', 'ucretli', 'gorusulur') then raise exception 'Ücret beklentinizi seçin.'; end if;
  if jsonb_typeof(files) <> 'array' or jsonb_array_length(files) > 8
     or exists (select 1 from jsonb_array_elements(files) f where (f->>'path') not like uid::text || '/%') then
    raise exception 'Belgeler geçersiz.';
  end if;
  if (select count(*) from public.artist_applications where user_id = uid and status in ('alindi', 'inceleniyor', 'ek_bilgi')) >= 3 then
    raise exception 'Değerlendirmede en fazla 3 başvurunuz olabilir.';
  end if;

  no := 'SB-' || to_char(now() at time zone 'Europe/Istanbul', 'YYYY') || '-' || lpad(nextval('public.artist_app_seq')::text, 4, '0');
  insert into public.artist_applications (app_no, user_id, applicant_type, artist_name, members, contact_name, contact_phone, contact_email, city,
      discipline, discipline_other, bio, program, duration_min, audiences, spaces, occasions, tech_needs, fee_type, fee_amount, links, files, terms_accepted_at)
  values (no, uid, typ, trim(p->>'artist_name'), case when typ = 'solo' then 1 else greatest(coalesce((p->>'members')::int, 1), 1) end,
      trim(p->>'contact_name'), p->>'contact_phone', lower(trim(p->>'contact_email')), nullif(trim(p->>'city'), ''),
      p->>'discipline', nullif(trim(p->>'discipline_other'), ''), trim(p->>'bio'), trim(p->>'program'), (p->>'duration_min')::int,
      aud, spc, occ, nullif(trim(p->>'tech_needs'), ''), p->>'fee_type',
      case when p->>'fee_type' = 'ucretli' then nullif(p->>'fee_amount', '')::numeric end, lnk, files, now());
  return no;
end $$;
revoke execute on function public.submit_artist_application(jsonb) from public, anon;
grant execute on function public.submit_artist_application(jsonb) to authenticated;

create or replace function public.my_artist_applications()
returns table (id bigint, app_no text, artist_name text, discipline text, discipline_other text, status text, status_note text,
               selected_for text, files jsonb, created_at timestamptz, history jsonb)
language sql stable security definer set search_path = '' as $$
  select a.id, a.app_no, a.artist_name, a.discipline, a.discipline_other, a.status, a.status_note, a.selected_for, a.files, a.created_at,
         coalesce((select jsonb_agg(jsonb_build_object('status', e.status, 'note', e.note, 'by_staff', e.by_staff, 'at', e.created_at) order by e.created_at)
                     from public.artist_app_events e where e.app_id = a.id), '[]')
    from public.artist_applications a
   where a.user_id = auth.uid()
   order by a.created_at desc
$$;
revoke execute on function public.my_artist_applications() from public, anon;
grant execute on function public.my_artist_applications() to authenticated;

create or replace function public.reply_artist_application(p_id bigint, p_note text, p_files jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.artist_applications; uid uuid := auth.uid(); f jsonb := coalesce(p_files, '[]'::jsonb);
begin
  select * into a from public.artist_applications where id = p_id and user_id = uid;
  if a.id is null then raise exception 'Başvuru bulunamadı.'; end if;
  if a.status <> 'ek_bilgi' then raise exception 'Bu başvuru için ek bilgi istenmemiş.'; end if;
  if length(coalesce(trim(p_note), '')) < 3 and jsonb_array_length(f) = 0 then raise exception 'Açıklama yazın ya da belge ekleyin.'; end if;
  if jsonb_array_length(a.files) + jsonb_array_length(f) > 14
     or exists (select 1 from jsonb_array_elements(f) x where (x->>'path') not like uid::text || '/%') then
    raise exception 'Belgeler geçersiz.';
  end if;
  update public.artist_applications set files = a.files || f, status = 'inceleniyor', updated_at = now() where id = p_id;
  insert into public.artist_app_events (app_id, status, note) values (p_id, 'yanit', left(trim(p_note), 2000));
end $$;
revoke execute on function public.reply_artist_application(bigint, text, jsonb) from public, anon;
grant execute on function public.reply_artist_application(bigint, text, jsonb) to authenticated;

create or replace function public.withdraw_artist_application(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.artist_applications;
begin
  select * into a from public.artist_applications where id = p_id and user_id = auth.uid();
  if a.id is null then raise exception 'Başvuru bulunamadı.'; end if;
  if a.status not in ('alindi', 'inceleniyor', 'ek_bilgi', 'havuzda') then raise exception 'Bu başvuru geri çekilemez.'; end if;
  update public.artist_applications set status = 'geri_cekildi', updated_at = now() where id = p_id;
  insert into public.artist_app_events (app_id, status, note) values (p_id, 'geri_cekildi', 'Başvuru sahibi tarafından geri çekildi.');
end $$;
revoke execute on function public.withdraw_artist_application(bigint) from public, anon;
grant execute on function public.withdraw_artist_application(bigint) to authenticated;

/* ---------- Yönetim ---------- */
create or replace function public.admin_set_artist_status(p_id bigint, p_status text, p_note text, p_selected_for text)
returns void language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.is_admin() then raise exception 'Yetkisiz'; end if;
  if p_status not in ('inceleniyor', 'ek_bilgi', 'havuzda', 'secildi', 'reddedildi') then raise exception 'Geçersiz durum.'; end if;
  if p_status = 'ek_bilgi' and length(coalesce(trim(p_note), '')) < 5 then raise exception 'İstenen bilgiyi açıklama alanına yazın.'; end if;
  if p_status = 'secildi' and length(coalesce(trim(p_selected_for), '')) < 3 then raise exception 'Seçildiği etkinliği ve tarihini yazın.'; end if;
  update public.artist_applications
     set status = p_status, status_note = nullif(trim(p_note), ''), updated_at = now(),
         selected_for = case when p_status = 'secildi' then trim(p_selected_for) else selected_for end,
         decided_at = case when p_status in ('havuzda', 'secildi', 'reddedildi') then now() else decided_at end
   where id = p_id;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Başvuru bulunamadı.'; end if;
  insert into public.artist_app_events (app_id, status, note, by_staff)
  values (p_id, p_status, nullif(concat_ws(' — ', case when p_status = 'secildi' then trim(p_selected_for) end, nullif(trim(p_note), '')), ''), true);
end $$;
revoke execute on function public.admin_set_artist_status(bigint, text, text, text) from public, anon;
grant execute on function public.admin_set_artist_status(bigint, text, text, text) to authenticated;

create or replace function public.admin_set_artist_meta(p_id bigint, p_internal_note text, p_rating int, p_tags text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Yetkisiz'; end if;
  update public.artist_applications
     set internal_note = nullif(trim(p_internal_note), ''), rating = p_rating,
         tags = coalesce(array(select distinct left(trim(t), 40) from unnest(p_tags) t where trim(t) <> ''), '{}'), updated_at = now()
   where id = p_id;
end $$;
revoke execute on function public.admin_set_artist_meta(bigint, text, int, text[]) from public, anon;
grant execute on function public.admin_set_artist_meta(bigint, text, int, text[]) to authenticated;
