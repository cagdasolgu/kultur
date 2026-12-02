-- =====================================================================
-- 009: Vitrinler — kategori türü (ücretsiz kurs / sanat atölyesi / koro)
-- 008'den SONRA çalıştırılır.
--   kisa : Ücretsiz Kurs ve Atölyeler (bu sitede kayıt)
--   uzun : Sanat Atölyeleri (uzun dönem, ücretli; nilufersanatatolye.com)
--   koro : Korolar (ayrı başvuru süreci; nilufersanatatolye.com)
-- =====================================================================

alter table public.categories
  add column kind text not null default 'kisa' check (kind in ('kisa', 'uzun', 'koro'));

-- 008'de eklenen kaynak grup kategorileri → Sanat Atölyeleri branşları
update public.categories set name = 'Enstrüman Atölyeleri', kind = 'uzun', sort = 10 where name = 'Müzik';
update public.categories set name = 'Dans Atölyeleri',      kind = 'uzun', sort = 11 where name = 'Dans';
update public.categories set name = 'Güzel Sanatlar',       kind = 'uzun', sort = 12 where name = 'Görsel Sanatlar';
update public.categories set name = 'Drama ve Sahne',       kind = 'uzun', sort = 13 where name = 'Drama';
insert into public.categories (name, color, sort, kind, description)
select 'Korolar', '#9333ea', 20, 'koro',
       'Korolarımızın başvuru ve kabul süreci kurslardan farklıdır; koşullar ve seçme tarihleri her koronun kendi sayfasında yer alır.'
where not exists (select 1 from public.categories where name = 'Korolar');

-- Koroları Korolar kategorisine taşı (yönetici sonradan değiştirebilir)
update public.external_events
   set category_id = (select id from public.categories where name = 'Korolar')
 where title ~* 'koro';
