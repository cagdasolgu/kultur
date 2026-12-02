-- =====================================================================
-- 010: bilet.nilufer.bel.tr köprüsü — sinema, tiyatro, konser, Pancar Deposu
-- 009'dan SONRA çalıştırılır. Veriler `biletnilufer-sync` Edge Function'ı ile günde üç kez güncellenir.
--   kind = 'etkinlik' : Kültür-sanat etkinlikleri (biletli; bilet kaynak sitede alınır)
-- =====================================================================

alter table public.categories drop constraint categories_kind_check;
alter table public.categories add constraint categories_kind_check check (kind in ('kisa', 'uzun', 'koro', 'etkinlik'));

insert into public.categories (name, color, sort, kind)
select v.name, v.color, v.sort, 'etkinlik'
from (values ('Sinema', '#1d4ed8', 30), ('Tiyatro', '#b91c1c', 31), ('Konser', '#0f766e', 32), ('Pancar Deposu', '#a16207', 33)) v(name, color, sort)
where not exists (select 1 from public.categories c where lower(c.name) = lower(v.name));

-- Tarihli etkinlikler için seanslar
alter table public.external_events
  add column sessions jsonb not null default '[]',   -- [{at: ISO, venue}]
  add column next_at  timestamptz,                    -- sıradaki seans (yoksa duyurulan tarih)
  add column details  jsonb not null default '{}';    -- {format, yas, sure, yonetmen, yazar, tarih}
create index external_events_next_idx on public.external_events(next_at);

-- Zamanlayıcı: her gün 07:41, 12:41, 17:41 (Türkiye saati)
select cron.schedule('biletnilufer-esitle', '41 4,9,14 * * *', $cron$
  select net.http_post(
    url := 'https://arhemujgagimxkrpudao.supabase.co/functions/v1/biletnilufer-sync',
    headers := jsonb_build_object('Content-Type','application/json',
      'Authorization','Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFyaGVtdWpnYWdpbXhrcnB1ZGFvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxMDYwOTcsImV4cCI6MjExMTY4MjA5N30.wvazIU7_WBnlGBrcJcgiQw2EQRxXAbua7eLAMPVmhGo',
      'x-sync-secret',(select decrypted_secret from vault.decrypted_secrets where name='sanatatolye_sync_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 120000);
$cron$);
