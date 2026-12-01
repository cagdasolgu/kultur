-- =====================================================================
-- 005: Biletler (QR), yoklama / bilet kontrolü, bilet kontrol personeli
-- 004'ten SONRA çalıştırılır.
-- =====================================================================

-- ---------- BİLET KODU ----------
-- 8 karakter, karışması kolay harfler (0/O, 1/I) yok: ör. K7P29XQM (ekranda K7P2-9XQM)
create or replace function public.gen_ticket_code()
returns text language plpgsql volatile set search_path = '' as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  b bytea := extensions.gen_random_bytes(8);
  out text := '';
begin
  for i in 0..7 loop out := out || substr(alphabet, (get_byte(b, i) % 32) + 1, 1); end loop;
  return out;
end;
$$;

alter table public.registrations add column ticket_code text;
update public.registrations set ticket_code = public.gen_ticket_code() where ticket_code is null;
alter table public.registrations
  alter column ticket_code set default public.gen_ticket_code(),
  alter column ticket_code set not null,
  add constraint registrations_ticket_code_key unique (ticket_code);

-- ---------- BİLET KONTROL PERSONELİ ----------
create table public.checkers (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.checkers enable row level security;
create policy "checkers_self" on public.checkers for select using (user_id = (select auth.uid()) or (select public.is_admin()));

create or replace function public.is_checker()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (select 1 from public.checkers where user_id = auth.uid());
$$;

-- ---------- YOKLAMA ----------
create table public.attendance (
  id              bigint generated always as identity primary key,
  registration_id bigint not null references public.registrations(id) on delete cascade,
  workshop_id     bigint not null references public.workshops(id) on delete cascade,
  session_date    date not null,
  method          text not null default 'qr' check (method in ('qr','kod','manuel')),
  checked_at      timestamptz not null default now(),
  checked_by      uuid references auth.users(id) on delete set null,
  unique (registration_id, session_date)
);
create index attendance_workshop_date_idx on public.attendance(workshop_id, session_date);
alter table public.attendance enable row level security;
-- Yönetici hepsini, vatandaş kendi kayıtlarının yoklamasını görür. Yazma yalnızca fonksiyonlarla.
create policy "attendance_read" on public.attendance for select using (
  (select public.is_admin())
  or exists (select 1 from public.registrations r where r.id = registration_id and r.user_id = (select auth.uid())));

-- Katılımcı adı (çocuksa çocuk, değilse üye)
create or replace function public.participant_name(r public.registrations)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select d.first_name || ' ' || d.last_name from public.dependents d where d.id = r.dependent_id),
    (select p.first_name || ' ' || p.last_name from public.profiles p where p.id = r.user_id));
$$;
revoke execute on function public.participant_name(public.registrations) from public, anon, authenticated;

-- Bilet okutma. Sonuç: ok | already | wrong_event | not_registered | invalid
create or replace function public.check_in(p_workshop_id bigint, p_code text, p_date date default current_date, p_method text default 'qr')
returns json language plpgsql security definer set search_path = '' as $$
declare
  code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  r public.registrations; a public.attendance; other text; who text; parent text; child boolean;
begin
  if not public.is_checker() then raise exception 'Bilet kontrol yetkiniz yok.'; end if;
  if p_method not in ('qr','kod','manuel') then p_method := 'qr'; end if;
  if p_date is null or p_date > current_date + 1 or p_date < current_date - 60 then raise exception 'Geçersiz yoklama tarihi.'; end if;

  select * into r from public.registrations where ticket_code = code;
  if not found then return json_build_object('result','invalid','message','Geçersiz bilet. Bu kodla bir kayıt bulunamadı.'); end if;

  who := public.participant_name(r);
  child := r.dependent_id is not null;
  select p.first_name || ' ' || p.last_name into parent from public.profiles p where p.id = r.user_id;

  if r.workshop_id <> p_workshop_id then
    select title into other from public.workshops where id = r.workshop_id;
    return json_build_object('result','wrong_event','name',who,'child',child,
      'message', format('Bu bilet başka bir etkinliğe ait: %s', other));
  end if;
  if r.status <> 'kayitli' then
    return json_build_object('result','not_registered','name',who,'child',child,
      'message', case r.status when 'yedek' then 'Katılımcı yedek listede; asıl listede değil.' else 'Bu kayıt iptal edilmiş.' end);
  end if;

  insert into public.attendance (registration_id, workshop_id, session_date, method, checked_by)
  values (r.id, r.workshop_id, p_date, p_method, auth.uid())
  on conflict (registration_id, session_date) do nothing
  returning * into a;

  if a.id is null then
    select * into a from public.attendance where registration_id = r.id and session_date = p_date;
    return json_build_object('result','already','name',who,'child',child,'parent',parent,'registration_id',r.id,
      'checked_at',a.checked_at,'message','Bu bilet bugün zaten okutuldu.');
  end if;
  return json_build_object('result','ok','name',who,'child',child,'parent',parent,'registration_id',r.id,'checked_at',a.checked_at);
end;
$$;

-- Listeden elle "geldi" işaretleme
create or replace function public.check_in_registration(p_registration_id bigint, p_date date default current_date)
returns json language plpgsql security definer set search_path = '' as $$
declare r public.registrations;
begin
  if not public.is_checker() then raise exception 'Bilet kontrol yetkiniz yok.'; end if;
  select * into r from public.registrations where id = p_registration_id;
  if not found then raise exception 'Kayıt bulunamadı.'; end if;
  return public.check_in(r.workshop_id, r.ticket_code, p_date, 'manuel');
end;
$$;

-- Yanlış işaretlemeyi geri al
create or replace function public.undo_check_in(p_registration_id bigint, p_date date)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_checker() then raise exception 'Bilet kontrol yetkiniz yok.'; end if;
  delete from public.attendance where registration_id = p_registration_id and session_date = p_date;
end;
$$;

-- Seçilen etkinlik + tarih için katılımcı listesi (asıl liste) ve yoklama durumu
create or replace function public.attendance_list(p_workshop_id bigint, p_date date)
returns table (registration_id bigint, participant text, is_child boolean, parent_name text, phone text,
               checked_at timestamptz, method text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_checker() then raise exception 'Bilet kontrol yetkiniz yok.'; end if;
  return query
    select r.id, public.participant_name(r), r.dependent_id is not null,
           p.first_name || ' ' || p.last_name, p.phone, a.checked_at, a.method
    from public.registrations r
    join public.profiles p on p.id = r.user_id
    left join public.attendance a on a.registration_id = r.id and a.session_date = p_date
    where r.workshop_id = p_workshop_id and r.status = 'kayitli'
    order by public.participant_name(r);
end;
$$;

-- Bilet kontrol personelinin seçebileceği etkinlikler (yayında olmayanlar dahil)
create or replace function public.checker_workshops()
returns table (id bigint, title text, place text, schedule text, start_date date, is_published boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_checker() then raise exception 'Bilet kontrol yetkiniz yok.'; end if;
  return query
    select w.id, w.title, coalesce(v.name || coalesce(' · ' || rm.name, ''), w.place, ''), w.schedule, w.start_date, w.is_published
    from public.workshops w
    left join public.venues v on v.id = w.venue_id
    left join public.rooms rm on rm.id = w.room_id
    order by w.is_published desc, w.start_date nulls last, w.title;
end;
$$;

-- ---------- PERSONEL / YETKİ YÖNETİMİ (yalnızca yönetici) ----------
create or replace function public.admin_list_staff()
returns table (user_id uuid, email text, full_name text, role text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  return query
    select a.user_id, u.email::text, coalesce(nullif(trim(p.first_name || ' ' || p.last_name), ''), u.email::text), 'admin'::text, a.created_at
      from public.admins a join auth.users u on u.id = a.user_id left join public.profiles p on p.id = a.user_id
    union all
    select c.user_id, u.email::text, coalesce(nullif(trim(p.first_name || ' ' || p.last_name), ''), u.email::text), 'checker'::text, c.created_at
      from public.checkers c join auth.users u on u.id = c.user_id left join public.profiles p on p.id = c.user_id
    order by 4, 3;
end;
$$;

create or replace function public.admin_grant_role(p_email text, p_role text)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  if p_role not in ('admin','checker') then raise exception 'Geçersiz yetki.'; end if;
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then raise exception 'Bu e-posta ile kayıtlı bir üye bulunamadı. Personelin önce siteden üye olması gerekir.'; end if;
  if p_role = 'admin' then insert into public.admins(user_id) values (uid) on conflict do nothing;
  else insert into public.checkers(user_id) values (uid) on conflict do nothing; end if;
end;
$$;

create or replace function public.admin_revoke_role(p_user_id uuid, p_role text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  if p_role = 'admin' then
    if p_user_id = auth.uid() then raise exception 'Kendi yönetici yetkinizi kaldıramazsınız.'; end if;
    delete from public.admins where user_id = p_user_id;
  elsif p_role = 'checker' then
    delete from public.checkers where user_id = p_user_id;
  end if;
end;
$$;

revoke execute on function public.check_in(bigint,text,date,text), public.check_in_registration(bigint,date),
  public.undo_check_in(bigint,date), public.attendance_list(bigint,date), public.checker_workshops(),
  public.admin_list_staff(), public.admin_grant_role(text,text), public.admin_revoke_role(uuid,text),
  public.gen_ticket_code() from public, anon;
grant execute on function public.check_in(bigint,text,date,text), public.check_in_registration(bigint,date),
  public.undo_check_in(bigint,date), public.attendance_list(bigint,date), public.checker_workshops(),
  public.admin_list_staff(), public.admin_grant_role(text,text), public.admin_revoke_role(uuid,text),
  public.is_checker() to authenticated;
grant execute on function public.is_checker() to anon;
