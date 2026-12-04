-- 026: T.C. kimlik numarası ve personelin üyelik için gereken tüm bilgileri girebilmesi
-- * profiles.tc_no (üyelik için zorunlu; benzersiz), participants.tc_no (birim içinde benzersiz)
-- * participants: birth_date ve education (üyelik açarken profile aktarılır)
-- * register(): profilde T.C. kimlik no da aranır

create or replace function public.tc_valid(t text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare d int[]; i int; s1 int; s2 int;
begin
  if t is null or t !~ '^[1-9][0-9]{10}$' then return false; end if;
  for i in 1..11 loop d[i] := substr(t, i, 1)::int; end loop;
  s1 := d[1] + d[3] + d[5] + d[7] + d[9];
  s2 := d[2] + d[4] + d[6] + d[8];
  if ((s1 * 7 - s2) % 10 + 10) % 10 <> d[10] then return false; end if;
  if (s1 + s2 + d[10]) % 10 <> d[11] then return false; end if;
  return true;
end;
$$;

alter table public.profiles add column if not exists tc_no text check (tc_no is null or public.tc_valid(tc_no));
create unique index if not exists profiles_tc_idx on public.profiles(tc_no) where tc_no is not null;

alter table public.participants add column if not exists tc_no text check (tc_no is null or public.tc_valid(tc_no));
alter table public.participants add column if not exists birth_date date check (birth_date is null or birth_date between '1900-01-01' and current_date);
alter table public.participants add column if not exists education text
  check (education is null or education in ('yok','okul_oncesi','ilkokul','ortaokul','lise','onlisans','lisans','lisansustu'));
create unique index if not exists participants_dept_tc_idx on public.participants(department_id, tc_no) where tc_no is not null;

-- Siteden üye olurken T.C. kimlik no da alınır; başka üyelikte kayıtlıysa üyelik açılmaz
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb); tc text := nullif(regexp_replace(coalesce(m->>'tc_no',''), '\D', '', 'g'), '');
begin
  if tc is not null and not public.tc_valid(tc) then tc := null; end if;
  if tc is not null and exists (select 1 from public.profiles where tc_no = tc) then
    raise exception 'TC_KAYITLI: Bu T.C. kimlik numarasıyla kayıtlı bir üyelik var.';
  end if;
  insert into public.profiles (id, email, first_name, last_name, phone, birth_date, gender, education, neighborhood, kvkk_accepted_at, tc_no)
  values (
    new.id, coalesce(new.email,''),
    left(trim(coalesce(m->>'first_name','')), 60),
    left(trim(coalesce(m->>'last_name','')), 60),
    left(regexp_replace(coalesce(m->>'phone',''), '\D', '', 'g'), 11),
    case when (m->>'birth_date') ~ '^\d{4}-\d{2}-\d{2}$' then (m->>'birth_date')::date end,
    case when (m->>'gender') in ('kadin','erkek') then m->>'gender' end,
    case when (m->>'education') in ('yok','okul_oncesi','ilkokul','ortaokul','lise','onlisans','lisans','lisansustu') then m->>'education' end,
    nullif(left(trim(coalesce(m->>'neighborhood','')), 60), ''),
    case when (m->>'kvkk') = 'true' then now() end,
    tc
  );
  return new;
end;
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
     or p.birth_date is null or p.gender is null or p.education is null or p.tc_no is null then
    raise exception 'Lütfen önce profil bilgilerinizi (ad, soyad, T.C. kimlik no, telefon, doğum tarihi, cinsiyet, eğitim durumu) tamamlayın.';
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
