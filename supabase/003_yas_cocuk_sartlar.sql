-- =====================================================================
-- 003: Yalnızca yetişkin üyelik, çocuk (bağımlı) kayıtları, etkinlik katılım şartları
-- 002'den SONRA çalıştırılır.
-- =====================================================================

-- ---------- SABİTLER ----------
-- Cinsiyet:        kadin | erkek
-- Eğitim durumu:   yok | okul_oncesi | ilkokul | ortaokul | lise | onlisans | lisans | lisansustu

create or replace function public.age_on(p_birth date, p_ref date)
returns int language sql immutable set search_path = '' as $$
  select extract(year from age(p_ref, p_birth))::int;
$$;

-- ---------- PROFİL: doğum tarihi, cinsiyet, eğitim ----------
alter table public.profiles
  add column birth_date date,
  add column gender     text check (gender in ('kadin','erkek')),
  add column education  text check (education in ('yok','okul_oncesi','ilkokul','ortaokul','lise','onlisans','lisans','lisansustu'));
-- Not: birth_year artık kullanılmıyor; eski istemcilerle uyum için bir süre tutuluyor.

revoke update on public.profiles from anon, authenticated;
grant update (first_name, last_name, phone, birth_date, gender, education, neighborhood) on public.profiles to authenticated;

-- Üyeler 18 yaş ve üzeri olmalı
create or replace function public.profiles_adult_check()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.birth_date is not null then
    if new.birth_date > current_date then raise exception 'Doğum tarihi gelecekte olamaz.'; end if;
    if public.age_on(new.birth_date, current_date) < 18 then
      raise exception 'Üyelik yalnızca 18 yaş ve üzeri içindir. Çocuklar, ebeveynlerinin hesabından kaydedilir.';
    end if;
  end if;
  return new;
end;
$$;
create trigger profiles_adult_check before insert or update of birth_date on public.profiles
  for each row execute function public.profiles_adult_check();

-- Yeni kullanıcı → profil (yeni alanlarla)
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into public.profiles (id, email, first_name, last_name, phone, birth_date, gender, education, neighborhood, kvkk_accepted_at)
  values (
    new.id, coalesce(new.email,''),
    left(trim(coalesce(m->>'first_name','')), 60),
    left(trim(coalesce(m->>'last_name','')), 60),
    left(regexp_replace(coalesce(m->>'phone',''), '\D', '', 'g'), 11),
    case when (m->>'birth_date') ~ '^\d{4}-\d{2}-\d{2}$' then (m->>'birth_date')::date end,
    case when (m->>'gender') in ('kadin','erkek') then m->>'gender' end,
    case when (m->>'education') in ('yok','okul_oncesi','ilkokul','ortaokul','lise','onlisans','lisans','lisansustu') then m->>'education' end,
    nullif(left(trim(coalesce(m->>'neighborhood','')), 60), ''),
    case when (m->>'kvkk') = 'true' then now() end
  );
  return new;
end;
$$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- ---------- ÇOCUKLAR (üyenin hesabına bağlı, 18 yaş altı) ----------
create table public.dependents (
  id          bigint generated always as identity primary key,
  parent_id   uuid not null references public.profiles(id) on delete cascade,
  first_name  text not null check (char_length(first_name) between 2 and 60),
  last_name   text not null check (char_length(last_name) between 2 and 60),
  birth_date  date not null,
  gender      text not null check (gender in ('kadin','erkek')),
  education   text not null check (education in ('yok','okul_oncesi','ilkokul','ortaokul','lise','onlisans','lisans','lisansustu')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (id, parent_id)
);
create index dependents_parent_idx on public.dependents(parent_id);

create or replace function public.dependents_minor_check()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.birth_date > current_date then raise exception 'Doğum tarihi gelecekte olamaz.'; end if;
  if public.age_on(new.birth_date, current_date) >= 18 then
    raise exception 'Çocuk olarak yalnızca 18 yaşından küçükler eklenebilir. 18 yaşını doldurmuş kişiler kendi hesaplarını açmalıdır.';
  end if;
  if (select count(*) from public.dependents where parent_id = new.parent_id and id is distinct from new.id) >= 10 then
    raise exception 'Bir hesaba en fazla 10 çocuk eklenebilir.';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger dependents_minor_check before insert or update on public.dependents
  for each row execute function public.dependents_minor_check();

alter table public.dependents enable row level security;
create policy "dependents_read"   on public.dependents for select using (parent_id = (select auth.uid()) or (select public.is_admin()));
create policy "dependents_insert" on public.dependents for insert with check (parent_id = (select auth.uid()));
create policy "dependents_update" on public.dependents for update using (parent_id = (select auth.uid())) with check (parent_id = (select auth.uid()));
create policy "dependents_delete" on public.dependents for delete using (parent_id = (select auth.uid()));

-- ---------- ETKİNLİK ŞARTLARI ----------
alter table public.workshops
  add column min_age int check (min_age between 0 and 120),
  add column max_age int check (max_age between 0 and 120),
  add column gender  text check (gender in ('kadin','erkek')),
  add column education_levels text[] check (education_levels <@ array['yok','okul_oncesi','ilkokul','ortaokul','lise','onlisans','lisans','lisansustu']),
  add constraint workshops_age_range check (min_age is null or max_age is null or min_age <= max_age);

-- ---------- KAYITLAR: katılımcı (kendisi veya çocuğu) ----------
alter table public.registrations add column dependent_id bigint;
alter table public.registrations
  add constraint registrations_dependent_fk foreign key (dependent_id, user_id)
  references public.dependents(id, parent_id) on delete cascade;
alter table public.registrations drop constraint registrations_workshop_id_user_id_key;
alter table public.registrations
  add constraint registrations_participant_unique unique nulls not distinct (workshop_id, user_id, dependent_id);
create index registrations_dependent_idx on public.registrations(dependent_id);

-- ---------- UYGUNLUK KONTROLÜ ----------
-- Uygunsa NULL, değilse Türkçe gerekçe döndürür. Yaş, etkinliğin başlangıç tarihine (geçmişteyse bugüne) göre hesaplanır.
create or replace function public.eligibility_error(w public.workshops, p_birth date, p_gender text, p_edu text)
returns text language plpgsql stable set search_path = '' as $$
declare a int; ref date := greatest(coalesce(w.start_date, current_date), current_date);
begin
  if w.min_age is not null or w.max_age is not null then
    if p_birth is null then return 'Katılımcının doğum tarihi bilgisi eksik.'; end if;
    a := public.age_on(p_birth, ref);
    if w.min_age is not null and a < w.min_age then
      return format('Bu etkinlik %s yaş ve üzeri içindir (katılımcı %s yaşında olacak).', w.min_age, a); end if;
    if w.max_age is not null and a > w.max_age then
      return format('Bu etkinlik en fazla %s yaş içindir (katılımcı %s yaşında olacak).', w.max_age, a); end if;
  end if;
  if w.gender is not null and p_gender is distinct from w.gender then
    return 'Bu etkinlik yalnızca ' || case w.gender when 'kadin' then 'kadın' else 'erkek' end || ' katılımcılar içindir.';
  end if;
  if coalesce(array_length(w.education_levels, 1), 0) > 0 and not coalesce(p_edu = any (w.education_levels), false) then
    return 'Katılımcının eğitim durumu bu etkinliğin şartlarını karşılamıyor.';
  end if;
  return null;
end;
$$;

-- ---------- KAYIT FONKSİYONU (katılımcı seçimli) ----------
drop function public.register(bigint, text);
create function public.register(p_workshop_id bigint, p_note text default null, p_dependent_id bigint default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  uid   uuid := auth.uid();
  p     public.profiles;
  d     public.dependents;
  w     public.workshops;
  taken int;
  st    text;
  cur   public.registrations;
  why   text;
begin
  if uid is null then raise exception 'Kayıt için giriş yapmalısınız.'; end if;
  select * into p from public.profiles where id = uid;
  if not found or p.first_name = '' or p.last_name = '' or p.phone !~ '^05\d{9}$'
     or p.birth_date is null or p.gender is null or p.education is null then
    raise exception 'Lütfen önce profil bilgilerinizi (ad, soyad, telefon, doğum tarihi, cinsiyet, eğitim durumu) tamamlayın.';
  end if;
  if public.age_on(p.birth_date, current_date) < 18 then raise exception 'Kayıt yapabilmek için 18 yaşında olmalısınız.'; end if;
  if p.kvkk_accepted_at is null then raise exception 'KVKK onayı bulunamadı.'; end if;
  if char_length(coalesce(p_note,'')) > 500 then raise exception 'Not en fazla 500 karakter olabilir.'; end if;

  select * into w from public.workshops where id = p_workshop_id and is_published for update;
  if not found then raise exception 'Etkinlik bulunamadı.'; end if;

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

  select * into cur from public.registrations
   where workshop_id = p_workshop_id and user_id = uid and dependent_id is not distinct from p_dependent_id;
  if cur.id is not null and cur.status <> 'iptal' then raise exception 'Bu katılımcı bu etkinliğe zaten kayıtlı.'; end if;

  select count(*) into taken from public.registrations where workshop_id = p_workshop_id and status = 'kayitli';
  st := case when taken < w.capacity then 'kayitli' else 'yedek' end;

  if cur.id is not null then
    update public.registrations set status = st, note = nullif(trim(p_note),''), created_at = now(), updated_at = now() where id = cur.id;
  else
    insert into public.registrations (workshop_id, user_id, dependent_id, note, status)
    values (p_workshop_id, uid, p_dependent_id, nullif(trim(p_note),''), st);
  end if;
  return st;
end;
$$;
revoke execute on function public.register(bigint, text, bigint) from public, anon;
grant execute on function public.register(bigint, text, bigint) to authenticated;

-- ---------- KAMUYA AÇIK LİSTE (şartlarla) ----------
drop function public.get_workshops();
create function public.get_workshops()
returns table (id bigint, title text, description text, place text, schedule text, start_date date,
               capacity int, image_url text, taken int,
               category_id bigint, department_id bigint, department_name text,
               office_id bigint, office_name text,
               min_age int, max_age int, gender text, education_levels text[])
language sql stable security definer set search_path = '' as $$
  select w.id, w.title, w.description, w.place, w.schedule, w.start_date, w.capacity, w.image_url,
         (select count(*)::int from public.registrations r where r.workshop_id = w.id and r.status = 'kayitli'),
         w.category_id, w.department_id, d.name, w.office_id, o.name,
         w.min_age, w.max_age, w.gender, w.education_levels
  from public.workshops w
  join public.categories c  on c.id = w.category_id and c.is_active
  join public.departments d on d.id = w.department_id
  left join public.offices o on o.id = w.office_id
  where w.is_published
  order by w.start_date nulls last, w.id;
$$;
revoke execute on function public.get_workshops() from public;
grant execute on function public.get_workshops() to anon, authenticated;
