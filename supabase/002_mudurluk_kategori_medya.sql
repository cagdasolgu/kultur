-- =====================================================================
-- 002: Müdürlük / büro, yönetilebilir kategoriler, bannerlar, site ayarları, görsel deposu
-- schema.sql'den SONRA çalıştırılır.
-- =====================================================================

-- ---------- YENİ TABLOLAR ----------
create table public.departments (                -- Müdürlükler
  id         bigint generated always as identity primary key,
  name       text not null unique check (char_length(name) between 2 and 120),
  sort       int  not null default 0,
  created_at timestamptz not null default now()
);

create table public.offices (                    -- Müdürlüğe bağlı bürolar
  id            bigint generated always as identity primary key,
  department_id bigint not null references public.departments(id) on delete cascade,
  name          text not null check (char_length(name) between 2 and 120),
  sort          int  not null default 0,
  created_at    timestamptz not null default now(),
  unique (department_id, name),
  unique (id, department_id)                     -- etkinlikte büro-müdürlük tutarlılığı için
);

create table public.categories (                 -- Etkinlik kategorileri
  id          bigint generated always as identity primary key,
  name        text not null unique check (char_length(name) between 2 and 80),
  description text,
  image_url   text,
  color       text not null default '#0092a8' check (color ~ '^#[0-9a-fA-F]{6}$'),
  sort        int  not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create table public.banners (                    -- Ana sayfa slider
  id         bigint generated always as identity primary key,
  image_url  text not null,
  title      text,
  link_url   text,
  sort       int  not null default 0,
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.site_settings (              -- logo vb. anahtar/değer ayarları
  key        text primary key check (key ~ '^[a-z_]+$'),
  value      text,
  updated_at timestamptz not null default now()
);

-- ---------- ETKİNLİKLERE BAĞLANTILAR ----------
alter table public.workshops
  add column category_id   bigint references public.categories(id) on delete restrict,
  add column department_id bigint references public.departments(id) on delete restrict,
  add column office_id     bigint;
alter table public.workshops
  add constraint workshops_office_fk foreign key (office_id, department_id)
  references public.offices(id, department_id) on delete restrict;
create index workshops_category_idx   on public.workshops(category_id);
create index workshops_department_idx on public.workshops(department_id);
create index workshops_office_idx     on public.workshops(office_id);
create index offices_department_idx   on public.offices(department_id);

-- ---------- MEVCUT VERİYİ TAŞI ----------
insert into public.categories (name, color, sort) values
  ('Sanat Atölyeleri',   '#ef4444', 1),
  ('Dijital Beceriler',  '#2563eb', 2),
  ('Dil Eğitimleri',     '#0f766e', 3),
  ('El Sanatları',       '#db2777', 4),
  ('Eğitim Programları', '#0092a8', 5);

insert into public.departments (name, sort) values ('Kültür ve Sosyal İşler Müdürlüğü', 1);

update public.workshops w set
  category_id = (select id from public.categories c where c.name = case w.category
                   when 'sanat' then 'Sanat Atölyeleri' when 'dijital' then 'Dijital Beceriler'
                   when 'dil' then 'Dil Eğitimleri' when 'el' then 'El Sanatları' else 'Eğitim Programları' end),
  department_id = (select id from public.departments limit 1);

alter table public.workshops
  alter column category_id set not null,
  alter column department_id set not null,
  drop column kind,
  drop column category;

-- ---------- RLS ----------
alter table public.departments   enable row level security;
alter table public.offices       enable row level security;
alter table public.categories    enable row level security;
alter table public.banners       enable row level security;
alter table public.site_settings enable row level security;

create policy "departments_read" on public.departments for select using (true);
create policy "offices_read"     on public.offices     for select using (true);
create policy "categories_read"  on public.categories  for select using (is_active or (select public.is_admin()));
create policy "banners_read"     on public.banners     for select using (is_active or (select public.is_admin()));
create policy "settings_read"    on public.site_settings for select using (true);

create policy "departments_admin_ins" on public.departments for insert with check ((select public.is_admin()));
create policy "departments_admin_upd" on public.departments for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "departments_admin_del" on public.departments for delete using ((select public.is_admin()));
create policy "offices_admin_ins" on public.offices for insert with check ((select public.is_admin()));
create policy "offices_admin_upd" on public.offices for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "offices_admin_del" on public.offices for delete using ((select public.is_admin()));
create policy "categories_admin_ins" on public.categories for insert with check ((select public.is_admin()));
create policy "categories_admin_upd" on public.categories for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "categories_admin_del" on public.categories for delete using ((select public.is_admin()));
create policy "banners_admin_ins" on public.banners for insert with check ((select public.is_admin()));
create policy "banners_admin_upd" on public.banners for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "banners_admin_del" on public.banners for delete using ((select public.is_admin()));
create policy "settings_admin_ins" on public.site_settings for insert with check ((select public.is_admin()));
create policy "settings_admin_upd" on public.site_settings for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "settings_admin_del" on public.site_settings for delete using ((select public.is_admin()));

-- ---------- KAMUYA AÇIK ETKİNLİK LİSTESİ (yeni alanlarla) ----------
drop function public.get_workshops();
create function public.get_workshops()
returns table (id bigint, title text, description text, place text, schedule text, start_date date,
               capacity int, image_url text, taken int,
               category_id bigint, department_id bigint, department_name text,
               office_id bigint, office_name text)
language sql stable security definer set search_path = '' as $$
  select w.id, w.title, w.description, w.place, w.schedule, w.start_date, w.capacity, w.image_url,
         (select count(*)::int from public.registrations r where r.workshop_id = w.id and r.status = 'kayitli'),
         w.category_id, w.department_id, d.name, w.office_id, o.name
  from public.workshops w
  join public.categories c  on c.id = w.category_id and c.is_active
  join public.departments d on d.id = w.department_id
  left join public.offices o on o.id = w.office_id
  where w.is_published
  order by w.start_date nulls last, w.id;
$$;
revoke execute on function public.get_workshops() from public;
grant execute on function public.get_workshops() to anon, authenticated;

-- ---------- GÖRSEL DEPOSU ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 5242880, array['image/jpeg','image/png','image/webp','image/gif'])
on conflict (id) do nothing;

-- Herkes görselleri URL ile görebilir (public bucket); yükleme/değiştirme/silme yalnızca yönetici.
create policy "media_admin_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (select public.is_admin()));
create policy "media_admin_update" on storage.objects for update to authenticated
  using (bucket_id = 'media' and (select public.is_admin())) with check (bucket_id = 'media' and (select public.is_admin()));
create policy "media_admin_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (select public.is_admin()));
create policy "media_admin_select" on storage.objects for select to authenticated
  using (bucket_id = 'media' and (select public.is_admin()));
