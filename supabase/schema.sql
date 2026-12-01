-- =====================================================================
-- Nilüfer Belediyesi – Atölye ve Eğitim Kayıt Sistemi
-- Vatandaş hesabı + personel yönetim paneli
-- =====================================================================

-- ---------- TABLOLAR ----------
create table public.workshops (
  id            bigint generated always as identity primary key,
  kind          text not null default 'atolye' check (kind in ('atolye','egitim')),
  category      text not null check (category in ('sanat','dijital','dil','el','egitim')),
  title         text not null check (char_length(title) between 2 and 120),
  description   text,
  place         text not null,
  schedule      text not null,
  start_date    date,
  capacity      int  not null check (capacity > 0),
  image_url     text,
  is_published  boolean not null default true,
  created_at    timestamptz not null default now()
);

-- Vatandaş profili (auth.users ile 1-1). Kayıt olurken otomatik oluşturulur.
create table public.profiles (
  id               uuid primary key references auth.users(id) on delete cascade,
  email            text not null,
  first_name       text not null default '',
  last_name        text not null default '',
  phone            text not null default '',
  birth_year       int check (birth_year is null or birth_year between 1920 and 2025),
  neighborhood     text,
  kvkk_accepted_at timestamptz,
  created_at       timestamptz not null default now()
);

create table public.registrations (
  id           bigint generated always as identity primary key,
  workshop_id  bigint not null references public.workshops(id) on delete cascade,
  user_id      uuid   not null references public.profiles(id) on delete cascade,
  note         text check (note is null or char_length(note) <= 500),
  status       text not null default 'kayitli' check (status in ('kayitli','yedek','iptal')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (workshop_id, user_id)
);
create index registrations_workshop_idx on public.registrations(workshop_id);
create index registrations_user_idx     on public.registrations(user_id);

-- Yönetim paneline girebilen personel
create table public.admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- ---------- YARDIMCI ----------
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- Yeni kullanıcı → profil (bilgiler kayıt formundan user metadata olarak gelir)
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into public.profiles (id, email, first_name, last_name, phone, birth_year, neighborhood, kvkk_accepted_at)
  values (
    new.id, coalesce(new.email,''),
    left(trim(coalesce(m->>'first_name','')), 60),
    left(trim(coalesce(m->>'last_name','')), 60),
    left(regexp_replace(coalesce(m->>'phone',''), '\D', '', 'g'), 11),
    case when (m->>'birth_year') ~ '^\d{4}$' and (m->>'birth_year')::int between 1920 and 2025
         then (m->>'birth_year')::int end,
    nullif(left(trim(coalesce(m->>'neighborhood','')), 60), ''),
    case when (m->>'kvkk') = 'true' then now() end
  );
  return new;
end;
$$;
create trigger on_auth_user_created
  after insert on auth.users for each row execute function public.handle_new_user();

-- ---------- RLS ----------
alter table public.workshops     enable row level security;
alter table public.profiles      enable row level security;
alter table public.registrations enable row level security;
alter table public.admins        enable row level security;

create policy "workshops_read"  on public.workshops for select using (is_published or (select public.is_admin()));
create policy "workshops_insert" on public.workshops for insert with check ((select public.is_admin()));
create policy "workshops_update" on public.workshops for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "workshops_delete" on public.workshops for delete using ((select public.is_admin()));

create policy "profiles_read"   on public.profiles for select using (id = (select auth.uid()) or (select public.is_admin()));
create policy "profiles_update" on public.profiles for update using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Kayıtlar: kişi kendininkini görür, personel hepsini. Yazma işlemleri fonksiyonlarla.
create policy "registrations_read"  on public.registrations for select using (user_id = (select auth.uid()) or (select public.is_admin()));
create policy "registrations_admin_update" on public.registrations for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "registrations_admin_delete" on public.registrations for delete using ((select public.is_admin()));

create policy "admins_self" on public.admins for select using (user_id = (select auth.uid()));

-- Profilde e-posta ve KVKK zamanı kullanıcı tarafından değiştirilemesin
revoke update on public.profiles from anon, authenticated;
grant update (first_name, last_name, phone, birth_year, neighborhood) on public.profiles to authenticated;

-- ---------- FONKSİYONLAR ----------
-- Yayındaki atölyeler + dolu kontenjan (kişisel veri yok)
create or replace function public.get_workshops()
returns table (id bigint, kind text, category text, title text, description text, place text,
               schedule text, start_date date, capacity int, image_url text, taken int)
language sql stable security definer set search_path = '' as $$
  select w.id, w.kind, w.category, w.title, w.description, w.place, w.schedule,
         w.start_date, w.capacity, w.image_url,
         (select count(*)::int from public.registrations r
           where r.workshop_id = w.id and r.status = 'kayitli')
  from public.workshops w
  where w.is_published
  order by w.start_date nulls last, w.id;
$$;

-- Giriş yapmış vatandaş kaydı. Dönüş: 'kayitli' | 'yedek'
create or replace function public.register(p_workshop_id bigint, p_note text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  uid   uuid := auth.uid();
  p     public.profiles;
  w     public.workshops;
  taken int;
  st    text;
  cur   public.registrations;
begin
  if uid is null then raise exception 'Kayıt için giriş yapmalısınız.'; end if;
  select * into p from public.profiles where id = uid;
  if not found or p.first_name = '' or p.last_name = '' or p.phone !~ '^05\d{9}$' then
    raise exception 'Lütfen önce profil bilgilerinizi (ad, soyad, telefon) tamamlayın.';
  end if;
  if p.kvkk_accepted_at is null then raise exception 'KVKK onayı bulunamadı.'; end if;
  if char_length(coalesce(p_note,'')) > 500 then raise exception 'Not en fazla 500 karakter olabilir.'; end if;

  select * into w from public.workshops where id = p_workshop_id and is_published for update;
  if not found then raise exception 'Atölye bulunamadı.'; end if;

  select * into cur from public.registrations where workshop_id = p_workshop_id and user_id = uid;
  if found and cur.status <> 'iptal' then
    raise exception 'Bu atölyeye zaten kaydınız var.';
  end if;

  select count(*) into taken from public.registrations
   where workshop_id = p_workshop_id and status = 'kayitli';
  st := case when taken < w.capacity then 'kayitli' else 'yedek' end;

  if cur.id is not null then
    update public.registrations set status = st, note = nullif(trim(p_note),''), created_at = now(), updated_at = now()
     where id = cur.id;
  else
    insert into public.registrations (workshop_id, user_id, note, status)
    values (p_workshop_id, uid, nullif(trim(p_note),''), st);
  end if;
  return st;
end;
$$;

-- İptal (vatandaş kendi kaydını, personel herhangi birini).
-- Asıl listeden biri çıkarsa yedekteki ilk kişi otomatik asıl listeye alınır.
create or replace function public.cancel_registration(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.registrations; w public.workshops; nxt bigint;
begin
  select * into r from public.registrations where id = p_id;
  if not found then raise exception 'Kayıt bulunamadı.'; end if;
  if r.user_id <> auth.uid() and not public.is_admin() then raise exception 'Yetkiniz yok.'; end if;
  if r.status = 'iptal' then return; end if;

  select * into w from public.workshops where id = r.workshop_id for update;
  update public.registrations set status = 'iptal', updated_at = now() where id = p_id;

  if r.status = 'kayitli' then
    select id into nxt from public.registrations
     where workshop_id = r.workshop_id and status = 'yedek'
     order by created_at limit 1;
    if nxt is not null then
      update public.registrations set status = 'kayitli', updated_at = now() where id = nxt;
    end if;
  end if;
end;
$$;

revoke execute on function public.register(bigint,text), public.cancel_registration(bigint),
                          public.get_workshops(), public.is_admin(), public.handle_new_user() from public, anon;
grant execute on function public.get_workshops(), public.is_admin() to anon, authenticated;
grant execute on function public.register(bigint,text), public.cancel_registration(bigint), public.is_admin() to authenticated;
revoke execute on function public.handle_new_user() from authenticated, anon, public;
