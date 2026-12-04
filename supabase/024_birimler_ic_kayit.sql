-- 024: Birim personeli ve personel üzerinden (iç) kayıt
-- * admins.department_id: boş = genel yönetici (her şeyi görür), dolu = birim personeli (yalnız kendi müdürlüğü)
-- * programs.visibility: 'public' (sitede herkese açık) | 'internal' (yalnız personel kaydı; sitede görünmez)
-- * participants: hesabı olmayan vatandaşlar (personel adına kaydeder, KVKK onayı alındı bilgisiyle)
-- * registrations.participant_id: kayıt ya bir üyeye (user_id) ya da bir katılımcıya (participant_id) aittir
-- Mevcut yöneticilerin department_id'si boş kalır; sitenin bugünkü davranışı değişmez.

-- ---------- Birimler ----------
insert into public.departments (name, sort)
select 'Kadın ve Çocuk Müdürlüğü', 20
where not exists (select 1 from public.departments where name = 'Kadın ve Çocuk Müdürlüğü');

alter table public.admins add column if not exists department_id bigint references public.departments(id) on delete cascade;

create or replace function public.staff_dept() returns bigint
language sql stable security definer set search_path = '' as $$
  select department_id from public.admins where user_id = auth.uid();
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- Genel yönetici: birimi olmayan yönetici
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = auth.uid() and department_id is null);
$$;

create or replace function public.can_manage_dept(d bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or (d is not null and d = public.staff_dept());
$$;

create or replace function public.can_manage_workshop(w bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (
    select 1 from public.workshops x where x.id = w and x.department_id = public.staff_dept());
$$;

-- Bilet kontrol: genel yönetici, bilet kontrol personeli veya birim personeli
create or replace function public.is_checker() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_staff() or exists (select 1 from public.checkers where user_id = auth.uid());
$$;

create or replace function public.can_check_workshop(w bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (select 1 from public.checkers where user_id = auth.uid())
      or public.can_manage_workshop(w);
$$;

-- Oturumdaki kişinin rolü (panel için)
create or replace function public.my_staff() returns json
language sql stable security definer set search_path = '' as $$
  select case when a.user_id is null then json_build_object('is_staff', false)
    else json_build_object('is_staff', true, 'department_id', a.department_id, 'department_name', d.name) end
  from (select 1) one
  left join public.admins a on a.user_id = auth.uid()
  left join public.departments d on d.id = a.department_id;
$$;

-- ---------- Görünürlük ----------
alter table public.programs  add column if not exists visibility text not null default 'public' check (visibility in ('public','internal'));
alter table public.workshops add column if not exists visibility text not null default 'public' check (visibility in ('public','internal'));

create or replace function public.workshop_from_program() returns trigger
language plpgsql security definer set search_path = '' as $$
declare p public.programs;
begin
  select * into p from public.programs where id = new.program_id;
  if not found then raise exception 'Program bulunamadı.'; end if;
  new.title := p.title; new.description := p.description; new.category_id := p.category_id;
  new.department_id := p.department_id; new.office_id := p.office_id; new.image_url := p.image_url;
  new.min_age := p.min_age; new.max_age := p.max_age; new.gender := p.gender; new.education_levels := p.education_levels;
  new.visibility := p.visibility;
  return new;
end;
$$;

-- ---------- Katılımcılar (hesapsız vatandaşlar) ----------
create table if not exists public.participants (
  id             bigint generated always as identity primary key,
  department_id  bigint not null references public.departments(id) on delete restrict,
  first_name     text not null check (char_length(trim(first_name)) between 1 and 60),
  last_name      text not null check (char_length(trim(last_name)) between 1 and 60),
  phone          text check (phone is null or phone ~ '^05\d{9}$'),
  birth_year     int  check (birth_year is null or birth_year between 1900 and 2100),
  gender         text check (gender is null or gender in ('kadin','erkek')),
  neighborhood   text check (neighborhood is null or char_length(neighborhood) <= 80),
  guardian_name  text check (guardian_name is null or char_length(guardian_name) <= 120),
  guardian_phone text check (guardian_phone is null or guardian_phone ~ '^05\d{9}$'),
  note           text check (note is null or char_length(note) <= 500),
  consent_at     timestamptz not null,
  consent_by     uuid references auth.users(id) on delete set null default auth.uid(),
  created_by     uuid references auth.users(id) on delete set null default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (phone is not null or guardian_phone is not null)
);
create index if not exists participants_dept_idx on public.participants(department_id);
create index if not exists participants_phone_idx on public.participants(phone);

alter table public.participants enable row level security;
create policy participants_read on public.participants for select using ((select public.can_manage_dept(department_id)));
create policy participants_ins  on public.participants for insert with check ((select public.can_manage_dept(department_id)));
create policy participants_upd  on public.participants for update using ((select public.can_manage_dept(department_id))) with check ((select public.can_manage_dept(department_id)));
create policy participants_del  on public.participants for delete using ((select public.can_manage_dept(department_id)));
grant select, insert, update, delete on public.participants to authenticated;

-- ---------- Kayıtlar ----------
alter table public.registrations alter column user_id drop not null;
alter table public.registrations add column if not exists participant_id bigint references public.participants(id) on delete restrict;
alter table public.registrations add constraint registrations_owner_check
  check ((user_id is null) <> (participant_id is null) and (participant_id is null or dependent_id is null));
alter table public.registrations drop constraint registrations_participant_unique;
alter table public.registrations add constraint registrations_participant_unique
  unique nulls not distinct (workshop_id, user_id, dependent_id, participant_id);
create index if not exists registrations_participant_idx on public.registrations(participant_id);

-- ---------- RLS ----------
drop policy workshops_read   on public.workshops;
drop policy workshops_insert on public.workshops;
drop policy workshops_update on public.workshops;
drop policy workshops_delete on public.workshops;
create policy workshops_read on public.workshops for select using (
  (is_published and visibility = 'public') or (select public.can_manage_dept(department_id))
  or exists (select 1 from public.registrations r where r.workshop_id = workshops.id and r.user_id = (select auth.uid())));
create policy workshops_insert on public.workshops for insert with check ((select public.can_manage_dept(department_id)));
create policy workshops_update on public.workshops for update using ((select public.can_manage_dept(department_id))) with check ((select public.can_manage_dept(department_id)));
create policy workshops_delete on public.workshops for delete using ((select public.can_manage_dept(department_id)));

drop policy programs_read      on public.programs;
drop policy programs_admin_ins on public.programs;
drop policy programs_admin_upd on public.programs;
drop policy programs_admin_del on public.programs;
create policy programs_read on public.programs for select using ((is_active and visibility = 'public') or (select public.can_manage_dept(department_id)));
create policy programs_ins on public.programs for insert with check ((select public.can_manage_dept(department_id)));
create policy programs_upd on public.programs for update using ((select public.can_manage_dept(department_id))) with check ((select public.can_manage_dept(department_id)));
create policy programs_del on public.programs for delete using ((select public.can_manage_dept(department_id)));

drop policy sessions_admin_ins on public.sessions;
drop policy sessions_admin_upd on public.sessions;
drop policy sessions_admin_del on public.sessions;
create policy sessions_ins on public.sessions for insert with check ((select public.can_manage_workshop(workshop_id)));
create policy sessions_upd on public.sessions for update using ((select public.can_manage_workshop(workshop_id))) with check ((select public.can_manage_workshop(workshop_id)));
create policy sessions_del on public.sessions for delete using ((select public.can_manage_workshop(workshop_id)));

drop policy registrations_read         on public.registrations;
drop policy registrations_admin_update on public.registrations;
drop policy registrations_admin_delete on public.registrations;
create policy registrations_read on public.registrations for select using (user_id = (select auth.uid()) or public.can_manage_workshop(workshop_id));
create policy registrations_upd on public.registrations for update using (public.can_manage_workshop(workshop_id)) with check (public.can_manage_workshop(workshop_id));
create policy registrations_del on public.registrations for delete using (public.can_manage_workshop(workshop_id));

drop policy attendance_read on public.attendance;
create policy attendance_read on public.attendance for select using (
  exists (select 1 from public.registrations r where r.id = attendance.registration_id
          and (r.user_id = (select auth.uid()) or public.can_manage_workshop(r.workshop_id))));
drop policy absences_read on public.absences;
create policy absences_read on public.absences for select using (
  exists (select 1 from public.registrations r where r.id = absences.registration_id
          and (r.user_id = (select auth.uid()) or public.can_manage_workshop(r.workshop_id))));

drop policy profiles_read on public.profiles;
create policy profiles_read on public.profiles for select using (
  id = (select auth.uid()) or (select public.is_admin())
  or ((select public.is_staff()) and exists (select 1 from public.registrations r
       where r.user_id = profiles.id and public.can_manage_workshop(r.workshop_id))));
drop policy dependents_read on public.dependents;
create policy dependents_read on public.dependents for select using (
  parent_id = (select auth.uid()) or (select public.is_admin())
  or ((select public.is_staff()) and exists (select 1 from public.registrations r
       where r.dependent_id = dependents.id and public.can_manage_workshop(r.workshop_id))));

-- ---------- Fonksiyonlar ----------
create or replace function public.participant_name(r public.registrations) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select d.first_name || ' ' || d.last_name from public.dependents d where d.id = r.dependent_id),
    (select p.first_name || ' ' || p.last_name from public.participants p where p.id = r.participant_id),
    (select p.first_name || ' ' || p.last_name from public.profiles p where p.id = r.user_id));
$$;

-- Sitedeki liste: yalnız herkese açık dönemler
create or replace function public.get_workshops()
 returns table(id bigint, title text, description text, place text, schedule text, start_date date, capacity integer, image_url text, taken integer, category_id bigint, department_id bigint, department_name text, office_id bigint, office_name text, min_age integer, max_age integer, gender text, education_levels text[], venue_id bigint, venue_name text, room_id bigint, room_name text, session_count integer, first_session timestamp with time zone, next_session timestamp with time zone, last_session timestamp with time zone, program_id bigint, term_label text)
 language sql stable security definer set search_path to '' as $$
  select w.id, w.title, w.description,
         coalesce(v.name || coalesce(' · ' || r.name, ''), w.place, ''),
         w.schedule, w.start_date, w.capacity, w.image_url,
         (select count(*)::int from public.registrations x where x.workshop_id = w.id and x.status = 'kayitli'),
         w.category_id, w.department_id, d.name, w.office_id, o.name,
         w.min_age, w.max_age, w.gender, w.education_levels,
         w.venue_id, v.name, w.room_id, r.name,
         ss.cnt, ss.first_at, ss.next_at, ss.last_at,
         w.program_id, w.term_label
  from public.workshops w
  join public.programs pr   on pr.id = w.program_id and pr.is_active
  join public.categories c  on c.id = w.category_id and c.is_active
  join public.departments d on d.id = w.department_id
  left join public.offices o on o.id = w.office_id
  left join public.venues  v on v.id = w.venue_id
  left join public.rooms   r on r.id = w.room_id
  left join lateral (
    select count(*)::int cnt, min(starts_at) first_at, min(starts_at) filter (where starts_at > now()) next_at, max(starts_at) last_at
    from public.sessions where workshop_id = w.id
  ) ss on true
  where w.is_published and w.visibility = 'public'
  order by ss.next_at nulls last, w.start_date nulls last, w.id;
$$;

create or replace function public.register(p_workshop_id bigint, p_note text default null, p_dependent_id bigint default null, p_accept boolean default false)
 returns text language plpgsql security definer set search_path to '' as $$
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

  select * into w from public.workshops where id = p_workshop_id and is_published and visibility = 'public' for update;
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

-- Personel, hesabı olmayan bir vatandaşı (katılımcı) kaydeder. Kontenjan doluysa yedeğe alınır.
create or replace function public.staff_register(p_workshop_id bigint, p_participant_id bigint, p_note text default null)
 returns text language plpgsql security definer set search_path to '' as $$
declare w public.workshops; pt public.participants; cur public.registrations; taken int; st text;
begin
  if not public.can_manage_workshop(p_workshop_id) then raise exception 'Bu döneme kayıt yetkiniz yok.'; end if;
  if char_length(coalesce(p_note,'')) > 500 then raise exception 'Not en fazla 500 karakter olabilir.'; end if;
  select * into w from public.workshops where id = p_workshop_id for update;
  if not found then raise exception 'Dönem bulunamadı.'; end if;
  select * into pt from public.participants where id = p_participant_id;
  if not found or not public.can_manage_dept(pt.department_id) then raise exception 'Katılımcı bulunamadı.'; end if;
  if pt.consent_at is null then raise exception 'Katılımcının KVKK onayı alınmamış.'; end if;

  select * into cur from public.registrations where workshop_id = p_workshop_id and participant_id = p_participant_id;
  if cur.id is not null and cur.status <> 'iptal' then raise exception 'Bu katılımcı bu döneme zaten kayıtlı.'; end if;
  if cur.id is not null and cur.cancel_reason = 'devamsizlik' then
    raise exception 'Bu katılımcının kaydı devamsızlık nedeniyle iptal edildi; yeniden kayıt olunamaz.';
  end if;

  select count(*) into taken from public.registrations where workshop_id = p_workshop_id and status = 'kayitli';
  st := case when taken < w.capacity then 'kayitli' else 'yedek' end;
  if cur.id is not null then
    update public.registrations set status = st, note = nullif(trim(p_note),''), cancel_reason = null, cancelled_at = null,
           created_at = now(), updated_at = now() where id = cur.id;
  else
    insert into public.registrations (workshop_id, participant_id, note, status, terms_accepted_at)
    values (p_workshop_id, p_participant_id, nullif(trim(p_note),''), st, now());
  end if;
  return st;
end;
$$;
revoke execute on function public.staff_register(bigint, bigint, text) from public, anon;

create or replace function public.cancel_registration(p_id bigint)
 returns void language plpgsql security definer set search_path to '' as $$
declare
  r public.registrations; ru public.rules; nxt timestamptz; scount int; prior int; title text; own boolean;
begin
  select * into r from public.registrations where id = p_id;
  if not found then raise exception 'Kayıt bulunamadı.'; end if;
  own := coalesce(r.user_id = auth.uid(), false);
  if not own and not public.can_manage_workshop(r.workshop_id) then raise exception 'Yetkiniz yok.'; end if;
  if r.status = 'iptal' then return; end if;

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

-- Yoklama
create or replace function public.checker_workshops()
 returns table(id bigint, title text, place text, schedule text, start_date date, is_published boolean, term_label text)
 language plpgsql stable security definer set search_path to '' as $$
begin
  if not public.is_checker() then raise exception 'Bilet kontrol yetkiniz yok.'; end if;
  return query
    select w.id, w.title, coalesce(v.name || coalesce(' · ' || rm.name, ''), w.place, ''), w.schedule, w.start_date, w.is_published, w.term_label
    from public.workshops w
    left join public.venues v on v.id = w.venue_id
    left join public.rooms rm on rm.id = w.room_id
    where public.can_check_workshop(w.id)
    order by w.is_published desc, w.start_date desc nulls last, w.title;
end;
$$;

create or replace function public.attendance_list(p_session_id bigint)
 returns table(registration_id bigint, participant text, is_child boolean, parent_name text, phone text, status text, checked_at timestamp with time zone, method text, absences integer)
 language plpgsql stable security definer set search_path to '' as $$
declare s public.sessions;
begin
  select * into s from public.sessions where id = p_session_id;
  if s.id is null or not public.can_check_workshop(s.workshop_id) then raise exception 'Bilet kontrol yetkiniz yok.'; end if;
  return query
    select r.id, public.participant_name(r), r.dependent_id is not null or pt.guardian_name is not null,
           coalesce(p.first_name || ' ' || p.last_name, pt.guardian_name),
           coalesce(p.phone, pt.phone, pt.guardian_phone), r.status, a.checked_at, a.method,
           (select count(*)::int from public.absences b where b.registration_id = r.id and not b.excused)
    from public.registrations r
    left join public.profiles p on p.id = r.user_id
    left join public.participants pt on pt.id = r.participant_id
    left join public.attendance a on a.registration_id = r.id and a.session_id = s.id
    where r.workshop_id = s.workshop_id and r.status in ('kayitli','yedek')
    order by r.status, case when r.status = 'yedek' then r.created_at end, public.participant_name(r);
end;
$$;

create or replace function public.check_in(p_session_id bigint, p_code text, p_method text default 'qr')
 returns json language plpgsql security definer set search_path to '' as $$
declare
  code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  s public.sessions; r public.registrations; a public.attendance; other text; who text; parent text; child boolean;
begin
  if not public.is_checker() then raise exception 'Bilet kontrol yetkiniz yok.'; end if;
  if p_method not in ('qr','kod','manuel') then p_method := 'qr'; end if;
  select * into s from public.sessions where id = p_session_id;
  if not found then raise exception 'Seans bulunamadı.'; end if;
  if not public.can_check_workshop(s.workshop_id) then raise exception 'Bu dönemin yoklamasını alma yetkiniz yok.'; end if;
  if s.starts_at > now() + interval '12 hours' then raise exception 'Bu seans henüz başlamadı; yoklama seans günü alınabilir.'; end if;
  if s.ends_at < now() - interval '60 days' then raise exception 'Bu seans çok eski; yoklaması değiştirilemez.'; end if;

  select * into r from public.registrations where ticket_code = code;
  if not found then return json_build_object('result','invalid','message','Geçersiz bilet. Bu kodla bir kayıt bulunamadı.'); end if;
  who := public.participant_name(r);
  if r.participant_id is not null then
    select pt.guardian_name, pt.guardian_name is not null into parent, child from public.participants pt where pt.id = r.participant_id;
  else
    child := r.dependent_id is not null;
    select p.first_name || ' ' || p.last_name into parent from public.profiles p where p.id = r.user_id;
  end if;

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
  delete from public.absences where registration_id = r.id and session_id = s.id;

  if a.id is null then
    select * into a from public.attendance where registration_id = r.id and session_id = s.id;
    return json_build_object('result','already','name',who,'child',child,'parent',parent,'registration_id',r.id,
      'checked_at',a.checked_at,'message','Bu bilet bu seans için zaten okutuldu.');
  end if;
  return json_build_object('result','ok','name',who,'child',child,'parent',parent,'registration_id',r.id,'checked_at',a.checked_at);
end;
$$;

create or replace function public.check_in_registration(p_registration_id bigint, p_session_id bigint)
 returns json language plpgsql security definer set search_path to '' as $$
declare r public.registrations;
begin
  select * into r from public.registrations where id = p_registration_id;
  if not found then raise exception 'Kayıt bulunamadı.'; end if;
  if not public.can_check_workshop(r.workshop_id) then raise exception 'Bilet kontrol yetkiniz yok.'; end if;
  return public.check_in(p_session_id, r.ticket_code, 'manuel');
end;
$$;

create or replace function public.admit_waitlisted(p_registration_id bigint, p_session_id bigint)
 returns json language plpgsql security definer set search_path to '' as $$
declare r public.registrations; s public.sessions;
begin
  select * into s from public.sessions where id = p_session_id;
  select * into r from public.registrations where id = p_registration_id for update;
  if s.id is null or r.id is null or r.workshop_id <> s.workshop_id then raise exception 'Kayıt bu seansa ait değil.'; end if;
  if not public.can_check_workshop(s.workshop_id) then raise exception 'Bilet kontrol yetkiniz yok.'; end if;
  if r.status <> 'yedek' then raise exception 'Bu kişi yedek listede değil.'; end if;
  update public.registrations set status = 'kayitli', updated_at = now() where id = r.id;
  return public.check_in(p_session_id, r.ticket_code, 'manuel');
end;
$$;

create or replace function public.undo_check_in(p_registration_id bigint, p_session_id bigint)
 returns void language plpgsql security definer set search_path to '' as $$
declare s public.sessions;
begin
  select * into s from public.sessions where id = p_session_id;
  if s.id is null or not public.can_check_workshop(s.workshop_id) then raise exception 'Bilet kontrol yetkiniz yok.'; end if;
  delete from public.attendance where registration_id = p_registration_id and session_id = p_session_id;
end;
$$;

-- Devamsızlık işleme: hesapsız katılımcılara uyarı puanı yazılmaz (puan üyelik hesabına bağlıdır)
create or replace function public.process_attendance()
 returns integer language plpgsql security definer set search_path to '' as $$
declare
  ru public.rules; s record; r record; single boolean; aid bigint; title text; n int := 0;
begin
  select * into ru from public.rules;
  for s in select * from public.sessions where processed_at is null and ends_at < now() order by ends_at for update skip locked loop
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
        if single and r.user_id is not null then
          insert into public.strikes (user_id, dependent_id, registration_id, absence_id, workshop_title, kind, points, expires_at)
          values (r.user_id, r.dependent_id, r.id, aid, title, 'gelmedi', 1, now() + make_interval(days => ru.strike_expiry_days));
        end if;
      end if;
    end loop;
    update public.sessions set processed_at = now() where id = s.id;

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

-- ---------- Personel yönetimi ----------
drop function if exists public.admin_list_staff();
create function public.admin_list_staff()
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
    order by 4, 3;
end;
$$;

drop function if exists public.admin_grant_role(text, text);
create function public.admin_grant_role(p_email text, p_role text, p_department_id bigint default null)
 returns void language plpgsql security definer set search_path to '' as $$
declare uid uuid;
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  if p_role not in ('admin','unit','checker') then raise exception 'Geçersiz yetki.'; end if;
  if p_role = 'unit' and (p_department_id is null or not exists (select 1 from public.departments where id = p_department_id)) then
    raise exception 'Birim personeli için müdürlük seçin.';
  end if;
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then raise exception 'Bu e-posta ile kayıtlı bir üye bulunamadı. Personelin önce siteden üye olması gerekir.'; end if;
  if p_role = 'checker' then
    insert into public.checkers(user_id) values (uid) on conflict do nothing;
  else
    if uid = auth.uid() and p_role = 'unit' then raise exception 'Kendi genel yönetici yetkinizi birim yetkisine çeviremezsiniz.'; end if;
    insert into public.admins(user_id, department_id) values (uid, case when p_role = 'unit' then p_department_id end)
    on conflict (user_id) do update set department_id = excluded.department_id;
  end if;
end;
$$;

create or replace function public.admin_revoke_role(p_user_id uuid, p_role text)
 returns void language plpgsql security definer set search_path to '' as $$
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  if p_role in ('admin','unit') then
    if p_user_id = auth.uid() then raise exception 'Kendi yönetici yetkinizi kaldıramazsınız.'; end if;
    delete from public.admins where user_id = p_user_id;
  elsif p_role = 'checker' then
    delete from public.checkers where user_id = p_user_id;
  end if;
end;
$$;

revoke execute on function public.admin_list_staff() from public, anon;
revoke execute on function public.admin_grant_role(text, text, bigint) from public, anon;
grant execute on function public.admin_list_staff() to authenticated;
grant execute on function public.admin_grant_role(text, text, bigint) to authenticated;
grant execute on function public.staff_register(bigint, bigint, text) to authenticated;

-- Birim personeli program görseli yükleyebilir (yalnız media/programlar/)
create policy media_staff_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = 'programlar' and (select public.is_staff()));
