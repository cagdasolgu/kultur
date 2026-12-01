-- =====================================================================
-- 004: Mekanlar ve mekanların içindeki odalar
-- 003'ten SONRA çalıştırılır.
-- =====================================================================

create table public.venues (                      -- Mekanlar
  id         bigint generated always as identity primary key,
  name       text not null unique check (char_length(name) between 2 and 120),
  address    text check (char_length(address) <= 300),
  map_url    text check (map_url is null or map_url ~ '^https://'),
  sort       int  not null default 0,
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.rooms (                       -- Mekanın içindeki odalar / salonlar
  id         bigint generated always as identity primary key,
  venue_id   bigint not null references public.venues(id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 120),
  capacity   int check (capacity is null or capacity > 0),
  notes      text check (char_length(notes) <= 300),
  sort       int  not null default 0,
  created_at timestamptz not null default now(),
  unique (venue_id, name),
  unique (id, venue_id)                           -- etkinlikte oda-mekan tutarlılığı için
);
create index rooms_venue_idx on public.rooms(venue_id);

-- Etkinlik → mekan (+ isteğe bağlı oda). Oda başka mekana ait olamaz.
alter table public.workshops
  add column venue_id bigint references public.venues(id) on delete restrict,
  add column room_id  bigint;
alter table public.workshops
  add constraint workshops_room_fk foreign key (room_id, venue_id) references public.rooms(id, venue_id) on delete restrict;
create index workshops_venue_idx on public.workshops(venue_id);
create index workshops_room_idx  on public.workshops(room_id);

-- Mevcut "place" metinlerini mekan kaydına dönüştür
insert into public.venues (name)
select distinct trim(place) from public.workshops where coalesce(trim(place),'') <> ''
on conflict (name) do nothing;
update public.workshops w set venue_id = v.id from public.venues v where v.name = trim(w.place);

-- place artık serbest metin değil; eski istemcilerle uyum için boş bırakılabilir tutuluyor
alter table public.workshops alter column place drop not null;

-- RLS
alter table public.venues enable row level security;
alter table public.rooms  enable row level security;
create policy "venues_read" on public.venues for select using (is_active or (select public.is_admin()));
create policy "rooms_read"  on public.rooms  for select using (true);
create policy "venues_admin_ins" on public.venues for insert with check ((select public.is_admin()));
create policy "venues_admin_upd" on public.venues for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "venues_admin_del" on public.venues for delete using ((select public.is_admin()));
create policy "rooms_admin_ins" on public.rooms for insert with check ((select public.is_admin()));
create policy "rooms_admin_upd" on public.rooms for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "rooms_admin_del" on public.rooms for delete using ((select public.is_admin()));

-- Kamuya açık liste: place = "Mekan · Oda", ayrıca mekan/oda alanları
drop function public.get_workshops();
create function public.get_workshops()
returns table (id bigint, title text, description text, place text, schedule text, start_date date,
               capacity int, image_url text, taken int,
               category_id bigint, department_id bigint, department_name text,
               office_id bigint, office_name text,
               min_age int, max_age int, gender text, education_levels text[],
               venue_id bigint, venue_name text, venue_address text, venue_map_url text,
               room_id bigint, room_name text)
language sql stable security definer set search_path = '' as $$
  select w.id, w.title, w.description,
         coalesce(v.name || coalesce(' · ' || r.name, ''), w.place, ''),
         w.schedule, w.start_date, w.capacity, w.image_url,
         (select count(*)::int from public.registrations x where x.workshop_id = w.id and x.status = 'kayitli'),
         w.category_id, w.department_id, d.name, w.office_id, o.name,
         w.min_age, w.max_age, w.gender, w.education_levels,
         w.venue_id, v.name, v.address, v.map_url, w.room_id, r.name
  from public.workshops w
  join public.categories c  on c.id = w.category_id and c.is_active
  join public.departments d on d.id = w.department_id
  left join public.offices o on o.id = w.office_id
  left join public.venues v  on v.id = w.venue_id
  left join public.rooms r   on r.id = w.room_id
  where w.is_published
  order by w.start_date nulls last, w.id;
$$;
revoke execute on function public.get_workshops() from public;
grant execute on function public.get_workshops() to anon, authenticated;
