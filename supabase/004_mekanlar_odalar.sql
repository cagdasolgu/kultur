-- =====================================================================
-- 004: Mekanlar (tesisler), mekan resimleri, mekan içindeki odalar
-- 003'ten SONRA çalıştırılır.
-- =====================================================================

create table public.venues (                       -- Mekanlar / tesisler
  id          bigint generated always as identity primary key,
  name        text not null unique check (char_length(name) between 2 and 120),
  address     text,
  phone       text,
  map_url     text check (map_url is null or map_url ~ '^https://'),
  description text,
  sort        int not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create table public.venue_images (                 -- Mekan resimleri (ilk sıradaki kapak olur)
  id         bigint generated always as identity primary key,
  venue_id   bigint not null references public.venues(id) on delete cascade,
  image_url  text not null check (image_url ~ '^https://'),
  sort       int not null default 0,
  created_at timestamptz not null default now()
);
create index venue_images_venue_idx on public.venue_images(venue_id);

create table public.rooms (                        -- Mekan içindeki salon / oda / atölye alanları
  id          bigint generated always as identity primary key,
  venue_id    bigint not null references public.venues(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 120),
  capacity    int check (capacity is null or capacity > 0),
  sort        int not null default 0,
  created_at  timestamptz not null default now(),
  unique (venue_id, name),
  unique (id, venue_id)
);
create index rooms_venue_idx on public.rooms(venue_id);

-- Etkinlik → mekan (+ isteğe bağlı oda). Oda, seçilen mekana ait olmak zorunda.
alter table public.workshops
  add column venue_id bigint references public.venues(id) on delete restrict,
  add column room_id  bigint,
  add constraint workshops_room_fk foreign key (room_id, venue_id) references public.rooms(id, venue_id) on delete restrict;
alter table public.workshops alter column place drop not null;   -- eski serbest metin; artık mekan kullanılıyor
create index workshops_venue_idx on public.workshops(venue_id);
create index workshops_room_idx  on public.workshops(room_id);

-- Mevcut "yer" metinlerinden mekan oluştur ve bağla
insert into public.venues (name, sort)
select place, row_number() over (order by place) from (select distinct place from public.workshops where place is not null) t;
update public.workshops w set venue_id = v.id from public.venues v where v.name = w.place;

-- ---------- RLS ----------
alter table public.venues       enable row level security;
alter table public.venue_images enable row level security;
alter table public.rooms        enable row level security;

create policy "venues_read"       on public.venues       for select using (is_active or (select public.is_admin()));
create policy "venue_images_read" on public.venue_images for select using (true);
create policy "rooms_read"        on public.rooms        for select using (true);

create policy "venues_admin_ins" on public.venues for insert with check ((select public.is_admin()));
create policy "venues_admin_upd" on public.venues for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "venues_admin_del" on public.venues for delete using ((select public.is_admin()));
create policy "venue_images_admin_ins" on public.venue_images for insert with check ((select public.is_admin()));
create policy "venue_images_admin_upd" on public.venue_images for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "venue_images_admin_del" on public.venue_images for delete using ((select public.is_admin()));
create policy "rooms_admin_ins" on public.rooms for insert with check ((select public.is_admin()));
create policy "rooms_admin_upd" on public.rooms for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "rooms_admin_del" on public.rooms for delete using ((select public.is_admin()));

-- ---------- KAMUYA AÇIK LİSTE (mekan/oda ile) ----------
-- "place" alanı geriye uyumluluk için mekan + oda adından üretilir.
drop function public.get_workshops();
create function public.get_workshops()
returns table (id bigint, title text, description text, place text, schedule text, start_date date,
               capacity int, image_url text, taken int,
               category_id bigint, department_id bigint, department_name text,
               office_id bigint, office_name text,
               min_age int, max_age int, gender text, education_levels text[],
               venue_id bigint, venue_name text, room_id bigint, room_name text)
language sql stable security definer set search_path = '' as $$
  select w.id, w.title, w.description,
         coalesce(v.name || coalesce(' · ' || r.name, ''), w.place, ''),
         w.schedule, w.start_date, w.capacity, w.image_url,
         (select count(*)::int from public.registrations x where x.workshop_id = w.id and x.status = 'kayitli'),
         w.category_id, w.department_id, d.name, w.office_id, o.name,
         w.min_age, w.max_age, w.gender, w.education_levels,
         w.venue_id, v.name, w.room_id, r.name
  from public.workshops w
  join public.categories c  on c.id = w.category_id and c.is_active
  join public.departments d on d.id = w.department_id
  left join public.offices o on o.id = w.office_id
  left join public.venues  v on v.id = w.venue_id
  left join public.rooms   r on r.id = w.room_id
  where w.is_published
  order by w.start_date nulls last, w.id;
$$;
revoke execute on function public.get_workshops() from public;
grant execute on function public.get_workshops() to anon, authenticated;
