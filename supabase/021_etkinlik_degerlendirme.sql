-- =====================================================================
-- 021: Etkinlik raporları (katılım ve değerlendirme)
-- 020'den SONRA çalıştırılır.
--   Yıllık plan (H3.01.F01) üst yönetime etkinliklerden ÖNCE gönderilir; katılım ve
--   değerlendirme bilgileri plan dosyalarına yazılmaz, ayrı "Etkinlik Raporları" sayfasında tutulur.
-- =====================================================================
alter table public.plan_items
  add column eval_score   smallint check (eval_score is null or eval_score between 1 and 4),   -- 4 Çok başarılı … 1 Geliştirilmeli
  add column eval_text    text check (eval_text is null or length(eval_text) <= 2000),         -- Değerlendirme
  add column improve_text text check (improve_text is null or length(improve_text) <= 2000),   -- İyileştirme önerileri
  add column report_notes text check (report_notes is null or length(report_notes) <= 2000),   -- Notlar
  add column reported_by  uuid references auth.users(id) on delete set null,
  add column reported_at  timestamptz;
create index plan_items_rby_idx on public.plan_items(reported_by);

-- Rapor alanlarından biri değişince kimin/ne zaman girdiği tutulur
create or replace function public.plan_items_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  if (new.attendance, new.eval_score, new.eval_text, new.improve_text, new.report_notes)
     is distinct from (old.attendance, old.eval_score, old.eval_text, old.improve_text, old.report_notes) then
    new.reported_at := now();
    new.reported_by := coalesce(auth.uid(), new.reported_by);
  end if;
  return new;
end $$;
revoke execute on function public.plan_items_touch() from public, anon, authenticated;
