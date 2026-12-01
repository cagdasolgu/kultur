-- =====================================================================
-- 006: Seanslar, kayıt onayı, devamsızlık kuralları ve uyarı puanları
-- 005'ten SONRA çalıştırılır.
--   * Çok seanslı kurs: X devamsızlıkta kayıt iptal → yedekteki ilk kişi asıl listeye
--   * Tek seanslık etkinlik: habersiz gelmeme = 1 uyarı puanı; puana göre geçici kayıt kısıtı
--   * Son X saatte iptal: ilki cezasız, sonrakiler 1 puan (yalnızca tek seanslık)
--   * Yoklaması hiç alınmamış seanslar kimsenin aleyhine sayılmaz
-- =====================================================================

-- ---------- KURALLAR (tek satır, panelden değiştirilebilir) ----------
create table public.rules (
  id                  boolean primary key default true check (id),
  absence_limit       int not null default 3   check (absence_limit between 1 and 50),
  ban1_points         int not null default 2   check (ban1_points >= 1),
  ban1_days           int not null default 30  check (ban1_days between 0 and 3650),
  ban2_points         int not null default 3,
  ban2_days           int not null default 90  check (ban2_days between 0 and 3650),
  strike_expiry_days  int not null default 180 check (strike_expiry_days between 1 and 3650),
  free_cancel_hours   int not null default 24  check (free_cancel_hours between 0 and 720),
  roll_grace_days     int not null default 3   check (roll_grace_days between 0 and 60),
  updated_at          timestamptz not null default now(),
  check (ban2_points > ban1_points)
);
insert into public.rules default values;
alter table public.rules enable row level security;
create policy "rules_read"  on public.rules for select using (true);
create policy "rules_admin" on public.rules for update using ((select public.is_admin())) with check ((select public.is_admin()));

-- ---------- SEANSLAR ----------
create table public.sessions (
  id           bigint generated always as identity primary key,
  workshop_id  bigint not null references public.workshops(id) on delete cascade,
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  room_id      bigint references public.rooms(id) on delete set null,
  processed_at timestamptz,                      -- devamsızlıklar işlendi mi
  created_at   timestamptz not null default now(),
  check (ends_at > starts_at),
  unique (workshop_id, starts_at)
);
create index sessions_workshop_idx on public.sessions(workshop_id);
create index sessions_pending_idx on public.sessions(ends_at) where processed_at is null;
alter table public.sessions enable row level security;
create policy "sessions_read" on public.sessions for select using (true);
create policy "sessions_admin_ins" on public.sessions for insert with check ((select public.is_admin()));
create policy "sessions_admin_upd" on public.sessions for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "sessions_admin_del" on public.sessions for delete using ((select public.is_admin()));

-- Etkinliğin başlangıç tarihi = ilk seansın tarihi (yaş şartı bu tarihe göre hesaplanır)
create or replace function public.sync_workshop_start()
returns trigger language plpgsql security definer set search_path = '' as $$
declare wid bigint := coalesce(new.workshop_id, old.workshop_id);
begin
  update public.workshops set start_date =
    (select min((starts_at at time zone 'Europe/Istanbul')::date) from public.sessions where workshop_id = wid)
  where id = wid;
  if tg_op = 'UPDATE' and old.workshop_id <> new.workshop_id then
    update public.workshops set start_date =
      (select min((starts_at at time zone 'Europe/Istanbul')::date) from public.sessions where workshop_id = old.workshop_id)
    where id = old.workshop_id;
  end if;
  return null;
end;
$$;
create trigger sessions_sync_start after insert or update or delete on public.sessions
  for each row execute function public.sync_workshop_start();

-- ---------- KAYIT: onay ve iptal nedeni ----------
alter table public.registrations
  add column terms_accepted_at timestamptz,
  add column cancel_reason     text check (cancel_reason in ('kullanici','yonetici','devamsizlik')),
  add column cancelled_at      timestamptz;

-- ---------- YOKLAMA: seans bazlı ----------
alter table public.attendance add column session_id bigint references public.sessions(id) on delete cascade;
alter table public.attendance drop constraint attendance_registration_id_session_date_key;
create unique index attendance_reg_session_key on public.attendance(registration_id, session_id);
create index attendance_session_idx on public.attendance(session_id);

-- ---------- DEVAMSIZLIK ----------
create table public.absences (
  id              bigint generated always as identity primary key,
  registration_id bigint not null references public.registrations(id) on delete cascade,
  session_id      bigint not null references public.sessions(id) on delete cascade,
  created_at      timestamptz not null default now(),
  excused         boolean not null default false,
  excused_by      uuid references auth.users(id) on delete set null,
  excused_at      timestamptz,
  unique (registration_id, session_id)
);
create index absences_registration_idx on public.absences(registration_id);
alter table public.absences enable row level security;
create policy "absences_read" on public.absences for select using (
  (select public.is_admin())
  or exists (select 1 from public.registrations r where r.id = registration_id and r.user_id = (select auth.uid())));

-- ---------- UYARI PUANLARI ----------
create table public.strikes (
  id              bigint generated always as identity primary key,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  dependent_id    bigint references public.dependents(id) on delete cascade,
  registration_id bigint references public.registrations(id) on delete set null,
  absence_id      bigint references public.absences(id) on delete cascade,
  workshop_title  text,
  kind            text not null check (kind in ('gelmedi','gec_iptal')),
  points          int not null default 1 check (points between 0 and 10),
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null,
  excused         boolean not null default false,
  excused_by      uuid references auth.users(id) on delete set null,
  excused_at      timestamptz
);
create index strikes_participant_idx on public.strikes(user_id, dependent_id);
alter table public.strikes enable row level security;
create policy "strikes_read" on public.strikes for select using ((select public.is_admin()) or user_id = (select auth.uid()));

-- Katılımcının aktif puanı ve kısıt bitiş zamanı
create or replace function public.participant_ban_until(p_user uuid, p_dep bigint)
returns timestamptz language plpgsql stable security definer set search_path = '' as $$
declare ru public.rules; pts int; last timestamptz; until timestamptz;
begin
  select * into ru from public.rules;
  select coalesce(sum(points), 0), max(created_at) into pts, last
    from public.strikes
   where user_id = p_user and dependent_id is not distinct from p_dep
     and not excused and points > 0 and expires_at > now();
  if pts >= ru.ban2_points then until := last + make_interval(days => ru.ban2_days);
  elsif pts >= ru.ban1_points then until := last + make_interval(days => ru.ban1_days);
  end if;
  return case when until > now() then until end;
end;
$$;
revoke execute on function public.participant_ban_until(uuid, bigint) from public, anon, authenticated;

-- Giriş yapan üyenin kendisi ve çocukları için puan / kısıt özeti
create or replace function public.my_penalties()
returns table (dependent_id bigint, points int, ban_until timestamptz)
language sql stable security definer set search_path = '' as $$
  with people as (
    select null::bigint as dep union all
    select d.id from public.dependents d where d.parent_id = auth.uid()
  )
  select p.dep,
         coalesce((select sum(s.points)::int from public.strikes s
                    where s.user_id = auth.uid() and s.dependent_id is not distinct from p.dep
                      and not s.excused and s.expires_at > now()), 0),
         public.participant_ban_until(auth.uid(), p.dep)
  from people p
  where auth.uid() is not null;
$$;
revoke execute on function public.my_penalties() from public, anon;
grant execute on function public.my_penalties() to authenticated;

-- ---------- İPTAL (iç fonksiyon) ----------
create or replace function public._cancel_and_promote(p_id bigint, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.registrations; nxt bigint;
begin
  select * into r from public.registrations where id = p_id;
  if not found or r.status = 'iptal' then return; end if;
  perform 1 from public.workshops where id = r.workshop_id for update;
  update public.registrations set status = 'iptal', cancel_reason = p_reason, cancelled_at = now(), updated_at = now() where id = p_id;
  if r.status = 'kayitli' then
    select id into nxt from public.registrations
     where workshop_id = r.workshop_id and status = 'yedek' order by created_at limit 1;
    if nxt is not null then
      update public.registrations set status = 'kayitli', updated_at = now() where id = nxt;
    end if;
  end if;
end;
$$;
revoke execute on function public._cancel_and_promote(bigint, text) from public, anon, authenticated;

create or replace function public.cancel_registration(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.registrations; ru public.rules; nxt timestamptz; scount int; prior int; title text;
  own boolean;
begin
  select * into r from public.registrations where id = p_id;
  if not found then raise exception 'Kayıt bulunamadı.'; end if;
  own := r.user_id = auth.uid();
  if not own and not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  if r.status = 'iptal' then return; end if;

  -- Tek seanslık etkinlikte son saatlerde vatandaşın kendi iptali: ilki cezasız, sonrakiler 1 puan
  if own and r.status = 'kayitli' then
    select * into ru from public.rules;
    select count(*), min(starts_at) filter (where starts_at > now()) into scount, nxt
      from public.sessions where workshop_id = r.workshop_id;
    if scount = 1 and nxt is not null and nxt - now() < make_interval(hours => ru.free_cancel_hours) then
      select count(*) into prior from public.strikes
       where user_id = r.user_id and dependent_id is not distinct from r.dependent_id
         and kind = 'gec_iptal' and not excused and expires_at > now();
      select w.title into title from public.workshops w where w.id = r.workshop_id;
      insert into public.strikes (user_id, dependent_id, registration_id, workshop_title, kind, points, expires_at)
      values (r.user_id, r.dependent_id, r.id, title, 'gec_iptal', case when prior = 0 then 0 else 1 end,
              now() + make_interval(days => ru.strike_expiry_days));
    end if;
  end if;

  perform public._cancel_and_promote(p_id, case when own then 'kullanici' else 'yonetici' end);
end;
$$;

-- ---------- KAYIT (seans ve onay zorunlu, kısıt kontrolü) ----------
drop function public.register(bigint, text, bigint);
create function public.register(p_workshop_id bigint, p_note text default null, p_dependent_id bigint default null, p_accept boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid(); p public.profiles; d public.dependents; w public.workshops;
  taken int; st text; cur public.registrations; why text; until timestamptz;
begin
  if uid is null then raise exception 'Kayıt için giriş yapmalısınız.'; end if;
  select * into p from public.profiles where id = uid;
  if not found or p.first_name = '' or p.last_name = '' or p.phone !~ '^05\d{9}$'
     or p.birth_date is null or p.gender is null or p.education is null then
    raise exception 'Lütfen önce profil bilgilerinizi (ad, soyad, telefon, doğum tarihi, cinsiyet, eğitim durumu) tamamlayın.';
  end if;
  if public.age_on(p.birth_date, current_date) < 18 then raise exception 'Kayıt yapabilmek için 18 yaşında olmalısınız.'; end if;
  if p.kvkk_accepted_at is null then raise exception 'KVKK onayı bulunamadı.'; end if;
  if not coalesce(p_accept, false) then raise exception 'Kayıt için seans tarihlerini ve devam kurallarını onaylamanız gerekir.'; end if;
  if char_length(coalesce(p_note,'')) > 500 then raise exception 'Not en fazla 500 karakter olabilir.'; end if;

  select * into w from public.workshops where id = p_workshop_id and is_published for update;
  if not found then raise exception 'Etkinlik bulunamadı.'; end if;
  if not exists (select 1 from public.sessions where workshop_id = w.id and starts_at > now()) then
    raise exception 'Bu etkinliğin ileri tarihli bir seansı yok; kayıt yapılamaz.';
  end if;

  if p_dependent_id is not null then
    select * into d from public.dependents where id = p_dependent_id and parent_id = uid;
    if not found then raise exception 'Katılımcı bulunamadı.'; end if;
    if public.age_on(d.birth_date, current_date) >= 18 then
      raise exception '% 18 yaşını doldurmuş; kendi hesabıyla kayıt olmalıdır.', d.first_name;
    end if;
    why := public.eligibility_error(w, d.birth_date, d.gender, d.education);
  else
    why := public.eligibility_error(w, p.birth_date, p.gender, p.education);
  end if;
  if why is not null then raise exception '%', why; end if;

  until := public.participant_ban_until(uid, p_dependent_id);
  if until is not null then
    raise exception 'Devamsızlık uyarı puanları nedeniyle bu katılımcı % tarihine kadar yeni kayıt yapamaz.',
      to_char(until at time zone 'Europe/Istanbul', 'DD.MM.YYYY');
  end if;

  select * into cur from public.registrations
   where workshop_id = p_workshop_id and user_id = uid and dependent_id is not distinct from p_dependent_id;
  if cur.id is not null and cur.status <> 'iptal' then raise exception 'Bu katılımcı bu etkinliğe zaten kayıtlı.'; end if;
  if cur.id is not null and cur.cancel_reason = 'devamsizlik' then
    raise exception 'Bu katılımcının bu kursa kaydı devamsızlık nedeniyle iptal edildi; yeniden kayıt olunamaz.';
  end if;

  select count(*) into taken from public.registrations where workshop_id = p_workshop_id and status = 'kayitli';
  st := case when taken < w.capacity then 'kayitli' else 'yedek' end;

  if cur.id is not null then
    update public.registrations set status = st, note = nullif(trim(p_note),''), terms_accepted_at = now(),
           cancel_reason = null, cancelled_at = null, created_at = now(), updated_at = now()
     where id = cur.id;
  else
    insert into public.registrations (workshop_id, user_id, dependent_id, note, status, terms_accepted_at)
    values (p_workshop_id, uid, p_dependent_id, nullif(trim(p_note),''), st, now());
  end if;
  return st;
end;
$$;
revoke execute on function public.register(bigint, text, bigint, boolean) from public, anon;
grant execute on function public.register(bigint, text, bigint, boolean) to authenticated;

-- ---------- DEVAMSIZLIKLARI İŞLE (pg_cron ile 10 dakikada bir) ----------
create or replace function public.process_attendance()
returns int language plpgsql security definer set search_path = '' as $$
declare
  ru public.rules; s record; r record; single boolean; aid bigint; title text; n int := 0;
begin
  select * into ru from public.rules;
  for s in select * from public.sessions where processed_at is null and ends_at < now() order by ends_at for update skip locked loop
    -- Yoklaması alınmamış seans: kimseye devamsızlık yazılmaz (yoklama için ek süre tanınır)
    if not exists (select 1 from public.attendance where session_id = s.id) then
      if s.ends_at < now() - make_interval(days => ru.roll_grace_days) then
        update public.sessions set processed_at = now() where id = s.id;
      end if;
      continue;
    end if;

    select count(*) = 1 into single from public.sessions where workshop_id = s.workshop_id;
    select w.title into title from public.workshops w where w.id = s.workshop_id;

    for r in select x.* from public.registrations x
              where x.workshop_id = s.workshop_id and x.status = 'kayitli' and x.created_at < s.starts_at
                and not exists (select 1 from public.attendance a where a.registration_id = x.id and a.session_id = s.id) loop
      aid := null;
      insert into public.absences (registration_id, session_id) values (r.id, s.id)
      on conflict (registration_id, session_id) do nothing returning id into aid;
      if aid is not null then
        n := n + 1;
        if single then
          insert into public.strikes (user_id, dependent_id, registration_id, absence_id, workshop_title, kind, points, expires_at)
          values (r.user_id, r.dependent_id, r.id, aid, title, 'gelmedi', 1, now() + make_interval(days => ru.strike_expiry_days));
        end if;
      end if;
    end loop;
    update public.sessions set processed_at = now() where id = s.id;

    -- Çok seanslı kurs: devamsızlık sınırına ulaşanların kaydı iptal, yer yedeğe
    if not single then
      for r in select x.id from public.registrations x
                where x.workshop_id = s.workshop_id and x.status = 'kayitli'
                  and (select count(*) from public.absences b where b.registration_id = x.id and not b.excused) >= ru.absence_limit loop
        perform public._cancel_and_promote(r.id, 'devamsizlik');
      end loop;
    end if;
  end loop;
  return n;
end;
$$;
revoke execute on function public.process_attendance() from public, anon, authenticated;

-- ---------- BİLET KONTROLÜ (seans bazlı) ----------
drop function public.check_in(bigint, text, date, text);
drop function public.check_in_registration(bigint, date);
drop function public.undo_check_in(bigint, date);
drop function public.attendance_list(bigint, date);

create function public.check_in(p_session_id bigint, p_code text, p_method text default 'qr')
returns json language plpgsql security definer set search_path = '' as $$
declare
  code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  s public.sessions; r public.registrations; a public.attendance; other text; who text; parent text; child boolean;
begin
  if not public.is_checker() then raise exception 'Bilet kontrol yetkiniz yok.'; end if;
  if p_method not in ('qr','kod','manuel') then p_method := 'qr'; end if;
  select * into s from public.sessions where id = p_session_id;
  if not found then raise exception 'Seans bulunamadı.'; end if;
  if s.starts_at > now() + interval '12 hours' then raise exception 'Bu seans henüz başlamadı; yoklama seans günü alınabilir.'; end if;
  if s.ends_at < now() - interval '60 days' then raise exception 'Bu seans çok eski; yoklaması değiştirilemez.'; end if;

  select * into r from public.registrations where ticket_code = code;
  if not found then return json_build_object('result','invalid','message','Geçersiz bilet. Bu kodla bir kayıt bulunamadı.'); end if;
  who := public.participant_name(r);
  child := r.dependent_id is not null;
  select p.first_name || ' ' || p.last_name into parent from public.profiles p where p.id = r.user_id;

  if r.workshop_id <> s.workshop_id then
    select title into other from public.workshops where id = r.workshop_id;
    return json_build_object('result','wrong_event','name',who,'child',child,'message', format('Bu bilet başka bir etkinliğe ait: %s', other));
  end if;
  if r.status <> 'kayitli' then
    return json_build_object('result','not_registered','name',who,'child',child,'parent',parent,'registration_id',r.id,
      'waitlisted', r.status = 'yedek',
      'message', case r.status when 'yedek' then 'Katılımcı yedek listede. Boş yer varsa “Yedekten al” ile içeri alabilirsiniz.'
                  else case r.cancel_reason when 'devamsizlik' then 'Bu kayıt devamsızlık nedeniyle iptal edilmiş.' else 'Bu kayıt iptal edilmiş.' end end);
  end if;

  insert into public.attendance (registration_id, workshop_id, session_date, session_id, method, checked_by)
  values (r.id, r.workshop_id, (s.starts_at at time zone 'Europe/Istanbul')::date, s.id, p_method, auth.uid())
  on conflict (registration_id, session_id) do nothing
  returning * into a;
  delete from public.absences where registration_id = r.id and session_id = s.id;   -- sonradan alınan yoklama devamsızlığı siler

  if a.id is null then
    select * into a from public.attendance where registration_id = r.id and session_id = s.id;
    return json_build_object('result','already','name',who,'child',child,'parent',parent,'registration_id',r.id,
      'checked_at',a.checked_at,'message','Bu bilet bu seans için zaten okutuldu.');
  end if;
  return json_build_object('result','ok','name',who,'child',child,'parent',parent,'registration_id',r.id,'checked_at',a.checked_at);
end;
$$;

create function public.check_in_registration(p_registration_id bigint, p_session_id bigint)
returns json language plpgsql security definer set search_path = '' as $$
declare r public.registrations;
begin
  if not public.is_checker() then raise exception 'Bilet kontrol yetkiniz yok.'; end if;
  select * into r from public.registrations where id = p_registration_id;
  if not found then raise exception 'Kayıt bulunamadı.'; end if;
  return public.check_in(p_session_id, r.ticket_code, 'manuel');
end;
$$;

-- Kapıda yedekten alma: yedekteki kişiyi asıl listeye alıp girişini yapar
create function public.admit_waitlisted(p_registration_id bigint, p_session_id bigint)
returns json language plpgsql security definer set search_path = '' as $$
declare r public.registrations; s public.sessions;
begin
  if not public.is_checker() then raise exception 'Bilet kontrol yetkiniz yok.'; end if;
  select * into s from public.sessions where id = p_session_id;
  select * into r from public.registrations where id = p_registration_id for update;
  if s.id is null or r.id is null or r.workshop_id <> s.workshop_id then raise exception 'Kayıt bu seansa ait değil.'; end if;
  if r.status <> 'yedek' then raise exception 'Bu kişi yedek listede değil.'; end if;
  update public.registrations set status = 'kayitli', updated_at = now() where id = r.id;
  return public.check_in(p_session_id, r.ticket_code, 'manuel');
end;
$$;

create function public.undo_check_in(p_registration_id bigint, p_session_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_checker() then raise exception 'Bilet kontrol yetkiniz yok.'; end if;
  delete from public.attendance where registration_id = p_registration_id and session_id = p_session_id;
end;
$$;

create function public.attendance_list(p_session_id bigint)
returns table (registration_id bigint, participant text, is_child boolean, parent_name text, phone text,
               status text, checked_at timestamptz, method text, absences int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_checker() then raise exception 'Bilet kontrol yetkiniz yok.'; end if;
  return query
    select r.id, public.participant_name(r), r.dependent_id is not null,
           p.first_name || ' ' || p.last_name, p.phone, r.status, a.checked_at, a.method,
           (select count(*)::int from public.absences b where b.registration_id = r.id and not b.excused)
    from public.sessions s
    join public.registrations r on r.workshop_id = s.workshop_id and r.status in ('kayitli','yedek')
    join public.profiles p on p.id = r.user_id
    left join public.attendance a on a.registration_id = r.id and a.session_id = s.id
    where s.id = p_session_id
    order by r.status, case when r.status = 'yedek' then r.created_at end, public.participant_name(r);
end;
$$;

-- ---------- MAZERET (yönetici) ----------
create or replace function public.excuse_absence(p_id bigint, p_excused boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  update public.absences set excused = p_excused, excused_by = case when p_excused then auth.uid() end,
         excused_at = case when p_excused then now() end where id = p_id;
  update public.strikes set excused = p_excused, excused_by = case when p_excused then auth.uid() end,
         excused_at = case when p_excused then now() end where absence_id = p_id;
end;
$$;
create or replace function public.excuse_strike(p_id bigint, p_excused boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  update public.strikes set excused = p_excused, excused_by = case when p_excused then auth.uid() end,
         excused_at = case when p_excused then now() end where id = p_id;
end;
$$;

-- ---------- KAMUYA AÇIK LİSTE: seans bilgisiyle ----------
drop function public.get_workshops();
create function public.get_workshops()
returns table (id bigint, title text, description text, place text, schedule text, start_date date,
               capacity int, image_url text, taken int,
               category_id bigint, department_id bigint, department_name text,
               office_id bigint, office_name text,
               min_age int, max_age int, gender text, education_levels text[],
               venue_id bigint, venue_name text, room_id bigint, room_name text,
               session_count int, first_session timestamptz, next_session timestamptz, last_session timestamptz)
language sql stable security definer set search_path = '' as $$
  select w.id, w.title, w.description,
         coalesce(v.name || coalesce(' · ' || r.name, ''), w.place, ''),
         w.schedule, w.start_date, w.capacity, w.image_url,
         (select count(*)::int from public.registrations x where x.workshop_id = w.id and x.status = 'kayitli'),
         w.category_id, w.department_id, d.name, w.office_id, o.name,
         w.min_age, w.max_age, w.gender, w.education_levels,
         w.venue_id, v.name, w.room_id, r.name,
         ss.cnt, ss.first_at, ss.next_at, ss.last_at
  from public.workshops w
  join public.categories c  on c.id = w.category_id and c.is_active
  join public.departments d on d.id = w.department_id
  left join public.offices o on o.id = w.office_id
  left join public.venues  v on v.id = w.venue_id
  left join public.rooms   r on r.id = w.room_id
  left join lateral (
    select count(*)::int cnt, min(starts_at) first_at, min(starts_at) filter (where starts_at > now()) next_at, max(starts_at) last_at
    from public.sessions where workshop_id = w.id
  ) ss on true
  where w.is_published
  order by ss.next_at nulls last, w.start_date nulls last, w.id;
$$;

revoke execute on function public.check_in(bigint,text,text), public.check_in_registration(bigint,bigint),
  public.admit_waitlisted(bigint,bigint), public.undo_check_in(bigint,bigint), public.attendance_list(bigint),
  public.excuse_absence(bigint,boolean), public.excuse_strike(bigint,boolean), public.get_workshops() from public, anon;
grant execute on function public.check_in(bigint,text,text), public.check_in_registration(bigint,bigint),
  public.admit_waitlisted(bigint,bigint), public.undo_check_in(bigint,bigint), public.attendance_list(bigint),
  public.excuse_absence(bigint,boolean), public.excuse_strike(bigint,boolean) to authenticated;
grant execute on function public.get_workshops() to anon, authenticated;

-- ---------- ZAMANLAYICI ----------
create extension if not exists pg_cron;
select cron.schedule('devamsizlik-isle', '*/10 * * * *', $$select public.process_attendance()$$);
