-- =====================================================================
-- 020: Yıllık plandaki etkinliklerin katılım sayıları
-- 019'dan SONRA çalıştırılır.
-- =====================================================================
alter table public.plan_items add column attendance int check (attendance is null or attendance between 0 and 1000000);
