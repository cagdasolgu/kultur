-- =====================================================================
-- 007: Programlar (kurs şablonu) ve dönemler
-- 006'dan SONRA çalıştırılır.
--   * programs: kursun değişmeyen bilgileri ve katılım şartları
--   * workshops = dönem/grup: programa bağlı; mekan, kontenjan, seanslar, yayın durumu
--   * Program bilgileri (ad, açıklama, kategori, müdürlük/büro, görsel, şartlar) dönemlere
--     tetikleyiciyle otomatik kopyalanır; dönemde ayrıca değiştirilemez.
-- =====================================================================

create table public.programs (
  id               bigint generated always as identity primary key,
  title            text not null check (char_length(title) between 2 and 120),
  description      text,
  category_id      bigint not null references public.categories(id) on delete restrict,
  department_id    bigint not null references public.departments(id) on delete restrict,
  office_id        bigint,
  image_url        text,
  min_age          int check (min_age between 0 and 120),
  max_age          int check (max_age between 0 and 120),
  gender           text check (gender in ('kadin','erkek')),
  education_levels text[] check (education_levels <@ array['yok','okul_oncesi','ilkokul','ortaokul','lise','onlisans','lisans','lisansustu']),
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  check (min_age is null or max_age is null or min_age <= max_age),
  constraint programs_office_fk foreign key (office_id, department_id) references public.offices(id, department_id) on delete restrict
);
create index programs_category_idx on public.programs(category_id);
alter table public.programs enable row level security;
create policy "programs_read" on public.programs for select using (is_active or (select public.is_admin()));
create policy "programs_admin_ins" on public.programs for insert with check ((select public.is_admin()));
create policy "programs_admin_upd" on public.programs for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "programs_admin_del" on public.programs for delete using ((select public.is_admin()));

alter table public.workshops
  add column program_id bigint references public.programs(id) on delete restrict,
  add column term_label text check (term_label is null or char_length(term_label) <= 80);
create index workshops_program_idx on public.workshops(program_id);

-- Mevcut her etkinlik → bir program + o programın ilk dönemi
do $$
declare w record; pid bigint;
begin
  for w in select * from public.workshops where program_id is null order by id loop
    insert into public.programs (title, description, category_id, department_id, office_id, image_url,
                                 min_age, max_age, gender, education_levels)
    values (w.title, w.description, w.category_id, w.department_id, w.office_id, w.image_url,
            w.min_age, w.max_age, w.gender, w.education_levels)
    returning id into pid;
    update public.workshops set program_id = pid, term_label = coalesce(term_label, '1. Dönem') where id = w.id;
  end loop;
end $$;
alter table public.workshops alter column program_id set not null;

-- Dönem eklenirken/güncellenirken program bilgilerini kopyala
create or replace function public.workshop_from_program()
returns trigger language plpgsql security definer set search_path = '' as $$
declare p public.programs;
begin
  select * into p from public.programs where id = new.program_id;
  if not found then raise exception 'Program bulunamadı.'; end if;
  new.title := p.title; new.description := p.description; new.category_id := p.category_id;
  new.department_id := p.department_id; new.office_id := p.office_id; new.image_url := p.image_url;
  new.min_age := p.min_age; new.max_age := p.max_age; new.gender := p.gender; new.education_levels := p.education_levels;
  return new;
end;
$$;
create trigger workshops_from_program before insert or update on public.workshops
  for each row execute function public.workshop_from_program();

-- Program değişince tüm dönemlerini güncelle
create or replace function public.program_to_workshops()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.workshops set program_id = program_id where program_id = new.id;   -- tetikleyici kopyalar
  return null;
end;
$$;
create trigger programs_sync after update on public.programs
  for each row execute function public.program_to_workshops();
revoke execute on function public.workshop_from_program(), public.program_to_workshops() from public, anon, authenticated;

-- Kamuya açık liste: program ve dönem bilgisiyle; programı pasif olan dönemler gizli
drop function public.get_workshops();
create function public.get_workshops()
returns table (id bigint, title text, description text, place text, schedule text, start_date date,
               capacity int, image_url text, taken int,
               category_id bigint, department_id bigint, department_name text,
               office_id bigint, office_name text,
               min_age int, max_age int, gender text, education_levels text[],
               venue_id bigint, venue_name text, room_id bigint, room_name text,
               session_count int, first_session timestamptz, next_session timestamptz, last_session timestamptz,
               program_id bigint, term_label text)
language sql stable security definer set search_path = '' as $$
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
  where w.is_published
  order by ss.next_at nulls last, w.start_date nulls last, w.id;
$$;
revoke execute on function public.get_workshops() from public;
grant execute on function public.get_workshops() to anon, authenticated;

-- Yoklama personeli için dönem adıyla liste
drop function public.checker_workshops();
create function public.checker_workshops()
returns table (id bigint, title text, place text, schedule text, start_date date, is_published boolean, term_label text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_checker() then raise exception 'Bilet kontrol yetkiniz yok.'; end if;
  return query
    select w.id, w.title, coalesce(v.name || coalesce(' · ' || rm.name, ''), w.place, ''), w.schedule, w.start_date, w.is_published, w.term_label
    from public.workshops w
    left join public.venues v on v.id = w.venue_id
    left join public.rooms rm on rm.id = w.room_id
    order by w.is_published desc, w.start_date desc nulls last, w.title;
end;
$$;
revoke execute on function public.checker_workshops() from public, anon;
grant execute on function public.checker_workshops() to authenticated;

-- Kayıt engelleme mesajı: devamsızlık iptali yalnızca o dönem için geçerli (yeni dönemde kayıt olunabilir)
