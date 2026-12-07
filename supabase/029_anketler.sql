-- 029: Etkinlik sonrası değerlendirme anketi (SMS ile) ve görüş/öneri/şikâyetlere SMS ile dönüş
-- Sorular "Etkinlik Değerlendirme Anketi" (Y1.01.F37) formundan: etkinlik, mahalle, etkinlik / mekân / çalışan memnuniyeti (5'li), görüş-öneri-şikâyet.
-- * Dönemin son seansı bittikten sonra kayıtlılara (yoklama alındıysa yalnız gelenlere) anket bağlantısı SMS ile gider.
-- * Çocuk kayıtlarında SMS veliye gider; aynı telefona aynı dönem için tek anket.
-- * source='bilet': ileride bilet.nilufer.bel.tr anket verileri API ile aynı tabloya alınacak (external_ref).
-- * Gönderim: sms_outbox (kind anket / yanit) → Edge Function "sms-kuyruk" (Dataport).

insert into public.site_settings (key, value) values ('site_url', 'https://cagdasolgu.github.io/kultur')
on conflict (key) do nothing;

create or replace function public.site_url() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(trim(trailing '/' from (select value from public.site_settings where key = 'site_url')), ''), 'https://cagdasolgu.github.io/kultur');
$$;

-- Program bazında anket (varsayılan açık)
alter table public.programs add column if not exists survey_enabled boolean not null default true;

create table if not exists public.surveys (
  id            bigint generated always as identity primary key,
  token         text not null unique default substr(replace(replace(encode(extensions.gen_random_bytes(12), 'base64'), '/', ''), '+', ''), 1, 12),
  source        text not null default 'site' check (source in ('site','bilet')),
  external_ref  text,                               -- bilet sitesindeki kaydın kimliği
  workshop_id   bigint references public.workshops(id) on delete set null,
  registration_id bigint references public.registrations(id) on delete set null,
  department_id bigint references public.departments(id) on delete set null,
  event_title   text not null,
  event_date    date,
  person_name   text,
  phone         text check (phone is null or phone ~ '^05\d{9}$'),
  sms_id        bigint,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null default now() + interval '14 days',
  answered_at   timestamptz,
  neighborhood  text check (neighborhood is null or char_length(neighborhood) <= 80),
  q_event       smallint check (q_event between 1 and 5),   -- 5 = Çok memnunum … 1 = Hiç memnun değilim
  q_venue       smallint check (q_venue between 1 and 5),
  q_staff       smallint check (q_staff between 1 and 5),
  comment       text check (comment is null or char_length(comment) <= 1500),
  comment_type  text check (comment_type is null or comment_type in ('gorus','oneri','sikayet','tesekkur')),
  wants_reply   boolean not null default false,
  reply_status  text not null default 'yok' check (reply_status in ('yok','bekliyor','yanitlandi','kapandi')),
  reply_text    text check (reply_text is null or char_length(reply_text) <= 480),
  replied_by    uuid references auth.users(id) on delete set null,
  replied_at    timestamptz,
  staff_note    text check (staff_note is null or char_length(staff_note) <= 1000),
  unique (source, external_ref)
);
create unique index if not exists surveys_ws_phone_idx on public.surveys(workshop_id, phone) where source = 'site' and workshop_id is not null;
create index if not exists surveys_dept_idx on public.surveys(department_id, created_at desc);
create index if not exists surveys_reply_idx on public.surveys(reply_status) where reply_status = 'bekliyor';

alter table public.surveys enable row level security;
create policy surveys_read on public.surveys for select using ((select public.can_manage_dept(department_id)) or (department_id is null and (select public.is_admin())));
create policy surveys_upd on public.surveys for update using ((select public.can_manage_dept(department_id)) or (department_id is null and (select public.is_admin())))
  with check ((select public.can_manage_dept(department_id)) or (department_id is null and (select public.is_admin())));
grant select, update on public.surveys to authenticated;

-- SMS kuyruğu: anket ve yanıt türleri; birim personeli kendi biriminin SMS'lerini görebilsin
alter table public.sms_outbox drop constraint if exists sms_outbox_kind_check;
alter table public.sms_outbox add constraint sms_outbox_kind_check check (kind in ('sifre','bilgi','anket','yanit'));
alter table public.sms_outbox add column if not exists survey_id bigint references public.surveys(id) on delete set null;
alter table public.sms_outbox add column if not exists not_before timestamptz;   -- bu saatten önce gönderilmez

-- Anketleri kuyruğa alır: son seansı 1 saat–7 gün önce biten, anketi açık programların dönemleri
create or replace function public.survey_queue() returns int
language plpgsql security definer set search_path = '' as $$
declare w record; r record; n int := 0; sid bigint; tok text; mid bigint; nb timestamptz;
begin
  -- Türkiye saatiyle 10:00–20:00 dışında oluşan SMS'ler ertesi sabah 10:00'a ertelenir
  nb := case when extract(hour from now() at time zone 'Europe/Istanbul') between 10 and 19 then now()
             else (date_trunc('day', (now() at time zone 'Europe/Istanbul') + case when extract(hour from now() at time zone 'Europe/Istanbul') >= 20 then interval '1 day' else interval '0' end) + interval '10 hours') at time zone 'Europe/Istanbul' end;
  for w in
    select x.id, x.title, x.department_id, x.term_label, s.last_end
    from public.workshops x
    join public.programs p on p.id = x.program_id and p.survey_enabled
    join lateral (select max(ends_at) last_end from public.sessions where workshop_id = x.id) s on true
    where s.last_end < now() - interval '1 hour' and s.last_end > now() - interval '7 days'
  loop
    for r in
      select reg.id, coalesce(pr.phone, pt.phone, pt.guardian_phone) phone,
             coalesce(nullif(trim(pr.first_name || ' ' || pr.last_name), ''), pt.guardian_name, pt.first_name || ' ' || pt.last_name) who
      from public.registrations reg
      left join public.profiles pr on pr.id = reg.user_id
      left join public.participants pt on pt.id = reg.participant_id
      where reg.workshop_id = w.id and reg.status = 'kayitli'
        and (not exists (select 1 from public.attendance a where a.workshop_id = w.id)
             or exists (select 1 from public.attendance a where a.registration_id = reg.id))
    loop
      continue when r.phone is null or r.phone !~ '^05\d{9}$';
      continue when exists (select 1 from public.surveys where workshop_id = w.id and phone = r.phone);
      insert into public.surveys (workshop_id, registration_id, department_id, event_title, event_date, person_name, phone)
      values (w.id, r.id, w.department_id, w.title || coalesce(' · ' || w.term_label, ''), (w.last_end at time zone 'Europe/Istanbul')::date, r.who, r.phone)
      returning id, token into sid, tok;
      insert into public.sms_outbox (phone, body, kind, survey_id, not_before)
      values (r.phone, 'Nilufer Belediyesi: Katildiginiz etkinligi degerlendirmeniz bizim icin degerli. Anket: ' || public.site_url() || '/anket.html?k=' || tok,
              'anket', sid, nb)
      returning id into mid;
      update public.surveys set sms_id = mid where id = sid;
      n := n + 1;
    end loop;
  end loop;
  return n;
end;
$$;
revoke execute on function public.survey_queue() from public, anon, authenticated;

-- Vatandaş: anket bilgisi (giriş gerekmez; bağlantıdaki kod ile)
create or replace function public.survey_get(p_token text) returns json
language sql stable security definer set search_path = '' as $$
  select case when s.id is null then json_build_object('error', 'Anket bulunamadı. SMS’teki bağlantıyı eksiksiz açtığınızdan emin olun.')
    else json_build_object('event_title', s.event_title, 'event_date', s.event_date, 'answered', s.answered_at is not null,
      'expired', s.expires_at < now(), 'neighborhood', coalesce(s.neighborhood, pr.neighborhood, pt.neighborhood)) end
  from (select 1) one
  left join public.surveys s on s.token = p_token
  left join public.registrations r on r.id = s.registration_id
  left join public.profiles pr on pr.id = r.user_id
  left join public.participants pt on pt.id = r.participant_id;
$$;

create or replace function public.survey_submit(p_token text, p_neighborhood text, p_event int, p_venue int, p_staff int,
  p_comment text default null, p_type text default null, p_wants_reply boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.surveys;
begin
  select * into s from public.surveys where token = p_token for update;
  if not found then raise exception 'Anket bulunamadı.'; end if;
  if s.answered_at is not null then raise exception 'Bu anket daha önce yanıtlandı. Teşekkür ederiz.'; end if;
  if s.expires_at < now() then raise exception 'Bu anketin süresi doldu.'; end if;
  if coalesce(trim(p_neighborhood), '') = '' then raise exception 'İkamet ettiğiniz mahalleyi seçin.'; end if;
  if p_event not between 1 and 5 or p_venue not between 1 and 5 or p_staff not between 1 and 5 then raise exception 'Lütfen üç soruyu da yanıtlayın.'; end if;
  if char_length(coalesce(p_comment, '')) > 1500 then raise exception 'Görüşünüz en fazla 1500 karakter olabilir.'; end if;
  update public.surveys set answered_at = now(), neighborhood = left(trim(p_neighborhood), 80),
    q_event = p_event, q_venue = p_venue, q_staff = p_staff,
    comment = nullif(trim(p_comment), ''),
    comment_type = case when nullif(trim(p_comment), '') is null then null when p_type in ('gorus','oneri','sikayet','tesekkur') then p_type else 'gorus' end,
    wants_reply = coalesce(p_wants_reply, false) and nullif(trim(p_comment), '') is not null,
    reply_status = case when coalesce(p_wants_reply, false) and nullif(trim(p_comment), '') is not null then 'bekliyor' else 'yok' end
  where id = s.id;
end;
$$;
grant execute on function public.survey_get(text) to anon, authenticated;
grant execute on function public.survey_submit(text, text, int, int, int, text, text, boolean) to anon, authenticated;

-- Personel: görüş/öneri/şikâyete SMS ile dönüş
create or replace function public.survey_reply(p_id bigint, p_text text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare s public.surveys; mid bigint; t text := trim(coalesce(p_text, ''));
begin
  select * into s from public.surveys where id = p_id for update;
  if not found or not (public.can_manage_dept(s.department_id) or (s.department_id is null and public.is_admin())) then raise exception 'Yetkiniz yok.'; end if;
  if s.phone is null then raise exception 'Bu anketin telefon numarası yok.'; end if;
  if char_length(t) < 5 then raise exception 'Yanıt metnini yazın.'; end if;
  if char_length(t) > 480 then raise exception 'Yanıt en fazla 480 karakter olabilir.'; end if;
  insert into public.sms_outbox (phone, body, kind, survey_id, created_by) values (s.phone, t, 'yanit', s.id, auth.uid()) returning id into mid;
  update public.surveys set reply_text = t, reply_status = 'yanitlandi', replied_by = auth.uid(), replied_at = now() where id = s.id;
  return mid;
end;
$$;
revoke execute on function public.survey_reply(bigint, text) from public, anon;
grant execute on function public.survey_reply(bigint, text) to authenticated;

-- Personel kendi biriminin anket SMS'lerinin durumunu görebilsin
drop policy if exists sms_outbox_read on public.sms_outbox;
create policy sms_outbox_read on public.sms_outbox for select using (
  (select public.is_admin())
  or exists (select 1 from public.surveys s where s.id = sms_outbox.survey_id and public.can_manage_dept(s.department_id)));

-- Zamanlayıcı (Edge Function "sms-kuyruk" yayınlandıktan sonra): 15 dakikada bir anketleri kuyruğa alır ve bekleyen SMS'leri gönderir
select cron.schedule('sms-kuyruk', '*/15 * * * *', $cron$
  select net.http_post(
    url := 'https://arhemujgagimxkrpudao.supabase.co/functions/v1/sms-kuyruk',
    headers := jsonb_build_object('Content-Type','application/json',
      'x-sync-secret',(select decrypted_secret from vault.decrypted_secrets where name='sanatatolye_sync_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 120000);
$cron$);
