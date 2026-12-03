-- =====================================================================
-- 023: Haberler (nilufer.bel.tr → "Kültür ve Sanat Kenti" kategorisi)
-- 022'den SONRA çalıştırılır.
--   Edge Function nilufer-haber-sync, nilufer.bel.tr/haberler sayfasındaki "Kültür ve Sanat Kenti"
--   haberlerini her gün okur; yeni haberleri bu tabloya ekler. Görseller kaynak sitede kalır.
-- =====================================================================
create table public.news (
  id            bigint generated always as identity primary key,
  source        text not null default 'nilufer',
  slug          text not null unique check (length(slug) between 1 and 300),
  url           text not null,
  title         text not null check (length(title) between 1 and 500),
  published_on  date not null,
  image_url     text,
  summary       text,
  body_html     text,                                   -- yalnız p, strong, em, br, a, ul/ol/li (fonksiyonda temizlenir)
  images        text[] not null default '{}',
  tags          text[] not null default '{}',
  is_visible    boolean not null default true,
  synced_at     timestamptz not null default now(),
  created_at    timestamptz not null default now()
);
create index news_pub_idx on public.news(published_on desc, id desc);
alter table public.news enable row level security;
create policy "news_read" on public.news for select using (is_visible or (select public.is_admin()));
create policy "news_admin_upd" on public.news for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "news_admin_del" on public.news for delete using ((select public.is_admin()));
grant select on public.news to anon, authenticated;
grant update, delete on public.news to authenticated;

-- Her gün 07:23 ve 17:23 (TSİ) yeni haberleri kontrol et
select cron.schedule('nilufer-haber-esitle', '23 4,14 * * *', $cron$
  select net.http_post(
    url := 'https://arhemujgagimxkrpudao.supabase.co/functions/v1/nilufer-haber-sync',
    headers := jsonb_build_object('Content-Type','application/json',
      'Authorization','Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFyaGVtdWpnYWdpbXhrcnB1ZGFvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxMDYwOTcsImV4cCI6MjExMTY4MjA5N30.wvazIU7_WBnlGBrcJcgiQw2EQRxXAbua7eLAMPVmhGo',
      'x-sync-secret',(select decrypted_secret from vault.decrypted_secrets where name='sanatatolye_sync_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 120000);
$cron$);
