-- =====================================================================
-- 017: bilet.nilufer.bel.tr kategorilerinin otomatik eşitlenmesi
-- 016'dan SONRA çalıştırılır.
--   Bilet sitesinin üst menüsünde görünen kategoriler (/kategori/<kısa ad>) bu sitede "Kültür-Sanat
--   Etkinlikleri" altında kategori olarak otomatik açılır; bilet sitesinde menüden kalkan kategori burada
--   pasif olur, yeniden eklenince yeniden aktif olur. Yalnız bilet sitesindeki durum DEĞİŞTİĞİNDE
--   dokunulur; yöneticinin elle yaptığı aktif/pasif seçimi bir sonraki değişikliğe kadar korunur.
-- =====================================================================
alter table public.categories
  add column source_slug   text unique check (source_slug is null or source_slug ~ '^[a-z0-9-]{1,60}$'),
  add column source_active boolean;

update public.categories c set source_slug = x.slug, source_active = true
  from (values ('Sinema', 'sinema'), ('Tiyatro', 'tiyatro'), ('Konser', 'konser'), ('Pancar Deposu', 'pancardeposu')) as x(name, slug)
 where c.kind = 'etkinlik' and c.name = x.name;
