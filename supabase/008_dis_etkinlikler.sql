-- =====================================================================
-- 008: Dış kaynak etkinlikleri (köprü) — nilufersanatatolye.com
-- 007'den SONRA çalıştırılır. Veriler `sanatatolye-sync` Edge Function'ı ile günde iki kez güncellenir.
-- Kayıt bu sitede değil, kaynak sitede yapılır; kartlar kaynak sayfaya yönlendirir.
-- =====================================================================

create table public.external_events (
  id             bigint generated always as identity primary key,
  source         text not null default 'nilufersanatatolye',
  external_id    text not null,
  title          text not null,
  url            text not null check (url ~ '^https://'),
  image_url      text check (image_url is null or image_url ~ '^https://'),
  summary        text,
  source_group   text,                          -- kaynak sitedeki çalışma grubu (Müzik, Dans...)
  category_id    bigint references public.categories(id) on delete set null,
  department_id  bigint references public.departments(id) on delete set null,
  groups         jsonb not null default '[]',   -- [{venue, teacher, full, sessions:[{label, fee}]}]
  venue_names    text[] not null default '{}',
  min_fee        int,
  max_fee        int,
  open_count     int not null default 0,        -- kayda açık grup sayısı
  is_visible     boolean not null default true, -- yönetici gizleyebilir
  synced_at      timestamptz,
  removed_at     timestamptz,                   -- kaynakta artık yoksa
  created_at     timestamptz not null default now(),
  unique (source, external_id)
);
create index external_events_category_idx on public.external_events(category_id);
alter table public.external_events enable row level security;
create policy "external_read" on public.external_events for select
  using ((is_visible and removed_at is null) or (select public.is_admin()));
create policy "external_admin_upd" on public.external_events for update
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke insert, update, delete on public.external_events from anon, authenticated;
grant update (is_visible, category_id, department_id) on public.external_events to authenticated;

-- Kaynak sitedeki çalışma gruplarına karşılık kategoriler
insert into public.categories (name, color, sort)
select v.name, v.color, v.sort
from (values ('Müzik', '#7c3aed', 10), ('Dans', '#e11d48', 11),
             ('Görsel Sanatlar', '#ea580c', 12), ('Drama', '#0891b2', 13)) v(name, color, sort)
where not exists (select 1 from public.categories c where lower(c.name) = lower(v.name));

-- Eşitleme isteğini doğrulamak için gizli anahtar (yalnızca veritabanında ve zamanlayıcıda)
select vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'sanatatolye_sync_secret',
                           'nilufersanatatolye.com eşitleme isteği anahtarı');
create or replace function public.sync_secret_ok(p text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'sanatatolye_sync_secret' and decrypted_secret = p);
$$;
revoke execute on function public.sync_secret_ok(text) from public, anon, authenticated;
grant execute on function public.sync_secret_ok(text) to service_role;

-- Zamanlayıcı (fonksiyon yayınlandıktan sonra): her gün 07:37 ve 16:37 (Türkiye saati)
create extension if not exists pg_net;
select cron.schedule('sanatatolye-esitle', '37 4,13 * * *', $cron$
  select net.http_post(
    url := 'https://arhemujgagimxkrpudao.supabase.co/functions/v1/sanatatolye-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFyaGVtdWpnYWdpbXhrcnB1ZGFvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxMDYwOTcsImV4cCI6MjExMTY4MjA5N30.wvazIU7_WBnlGBrcJcgiQw2EQRxXAbua7eLAMPVmhGo',
      'x-sync-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'sanatatolye_sync_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000);
$cron$);
