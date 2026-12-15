-- 031: Tesis türü ve Nilüfer Belediyesi kütüphaneleri / yazıevleri
-- Kaynak: https://www.nilufer.bel.tr/kategoriler/tesisler/kutuphaneler-ve-yazievleri (14.12.2026)
-- Üst menüde tesisler iki başlıkta listelenir: Kültürevleri ve Kütüphaneler ve Yazıevleri.

alter table public.venues add column if not exists kind text not null default 'kulturevi' check (kind in ('kulturevi','kutuphane'));

with v(name, address, phone, description, sort, imgs) as (values
  ('Akkılıç Kütüphanesi', 'Ataevler Mah. Yılmaz Akkılıç Cd. Basın Kültür Sarayı Kat: 2, Nilüfer/Bursa', '0224 441 01 42',
   E'Yılmaz Akkılıç''ın bağışladığı kitaplarla 2007''de açılan, yaklaşık 1.000 m²''lik kütüphane; 42.000 civarında kitap, Cumhuriyet gazetesi ve yerel gazete arşivleri, çocuk, sanat, görsel-işitsel ve görme engelliler bölümleri bulunur.\n\nÇalışma saatleri: Hafta içi 09.00–21.00, hafta sonu 10.00–18.00', 1,
   array['https://www.nilufer.bel.tr/i/bursanin/193.jpg','https://www.nilufer.bel.tr/i/fotogaleri/1091/175.jpg','https://www.nilufer.bel.tr/i/fotogaleri/1091/171.jpg','https://www.nilufer.bel.tr/i/fotogaleri/1091/Ana.jpg']),
  ('Koza Kütüphane', 'Görükle Mah. Üniversite Cd. No: 6/2, Nilüfer/Bursa', '0224 502 54 97',
   E'Gençlerin yoğun yaşadığı Görükle''de, gençlik projelerine ve kuşaklar arası etkinliklere öncelik veren, belediyenin en büyük kütüphanesi. Çocuk ve genç bölümleri, okuma salonları ve etkinlik atölyeleri; yaklaşık 15.000 kitap, zengin süreli yayın ve çizgi roman koleksiyonu.\n\nÇalışma saatleri: Hafta içi 09.00–00.00, hafta sonu 10.00–00.00', 2,
   array['https://www.nilufer.bel.tr/i/bursanin/476.jpg','https://www.nilufer.bel.tr/i/fotogaleri/9495/koza%202.jpg','https://www.nilufer.bel.tr/i/fotogaleri/9495/koza%203.jpg','https://www.nilufer.bel.tr/i/fotogaleri/9495/koza%204.jpg']),
  ('Şiir Kütüphanesi', 'Yüzüncüyıl Mah. Uğur Mumcu Blv. No: 7, Nâzım Hikmet Kültürevi, Nilüfer/Bursa', '0224 413 27 37',
   E'Nâzım Hikmet Kültürevi içinde, şiir alanında Türkçe yayımlanmış tüm kaynakları toplamayı amaçlayan 600 m²''lik ihtisas kütüphanesi: şiir kitapları, antolojiler, eleştiri, tez, dergi, mektup ve ses-görüntü kayıtları. Açık raf düzeniyle ödünç verir; söyleşi, atölye ve sempozyumlara ev sahipliği yapar.\n\nÇalışma saatleri: Hafta içi 09.00–00.00, hafta sonu 10.00–00.00', 3,
   array['https://www.nilufer.bel.tr/i/bursanin/190.jpg','https://www.nilufer.bel.tr/i/fotogaleri/1088/IMG_9581.JPG','https://www.nilufer.bel.tr/i/fotogaleri/1088/IMG_1285.JPG','https://www.nilufer.bel.tr/i/fotogaleri/1088/IMG_1289.JPG']),
  ('Üçevler Kütüphanesi', 'Üçevler Mah. Ülman Sok. No: 6, Nilüfer/Bursa', '0224 441 81 89',
   E'Üçevler, Beşevler, Çalı ve Konak''a hizmet veren, iki katlı, 700 m²''lik kütüphane; gazeteci Yüksel Baysal''ın kişisel kitaplığı da burada. Ödünç kitap, internet, araştırma desteği, atölye ve okuma buluşmaları.\n\nÇalışma saatleri: Hafta içi 09.00–21.00, hafta sonu 10.00–18.00', 4,
   array['https://www.nilufer.bel.tr/i/bursanin/194.jpg','https://www.nilufer.bel.tr/i/fotogaleri/1092/137.jpg','https://www.nilufer.bel.tr/i/fotogaleri/1092/138.jpg','https://www.nilufer.bel.tr/i/fotogaleri/1092/143.jpg']),
  ('Çocuk Kütüphanesi', 'Gümüştepe Mah. Pınar Cd. No: 1, Nilüfer/Bursa', '0224 486 62 46',
   E'Misi''de restore edilmiş eski bir Bursa evinde, çocukların merakını destekleyen kütüphane: her yaşa uygun kitaplar, bulmaca ve oyuncaklı üç çalışma odası, internet ve süreli yayınlar. 2011''de hizmete başladı, 2014''ten beri bu binada.\n\nÇalışma saatleri: Hafta içi 09.00–18.00, hafta sonu 10.00–18.00', 5,
   array['https://www.nilufer.bel.tr/i/bursanin/192.jpg','https://www.nilufer.bel.tr/i/fotogaleri/1090/b%20(5).jpg','https://www.nilufer.bel.tr/i/fotogaleri/1090/b%20(3).JPG','https://www.nilufer.bel.tr/i/fotogaleri/1090/b%20(1).JPG']),
  ('Demirci Kütüphanesi', 'Demirci Mah. Dere Sok. No: 2, Nilüfer/Bursa', '0224 494 19 54',
   E'1326 yapımı Demirci (Sultan Alaaddin) Hamamı''nın restorasyonuyla 2014''te açılan kütüphane; büyüyen hobi kitapları koleksiyonu, kadınlar ve çocuklar için atölye, etkinlik ve projeler.\n\nÇalışma saatleri: Hafta içi 09.00–18.00', 6,
   array['https://www.nilufer.bel.tr/i/bursanin/223.jpg','https://www.nilufer.bel.tr/i/fotogaleri/1119/b%20(1).JPG','https://www.nilufer.bel.tr/i/fotogaleri/1119/b%20(2).JPG','https://www.nilufer.bel.tr/i/fotogaleri/1119/b%20(3).JPG']),
  ('Gezici Kütüphane', 'Üçevler Mah. Ülman Sok. No: 6, Nilüfer/Bursa', '0553 819 21 30',
   E'Temmuz 2020''den beri Nilüfer''in tüm mahallelerine kitap götüren gezici kütüphane; çocuk, genç ve kadınlara yönelik kitaplar, kişisel gelişim, hobi ve çizgi roman. Her durağa yaklaşık 15 günde bir uğrar; program duraklarda ve sosyal medyada duyurulur.\n\nÇalışma saatleri: Belirlenen programa göre ziyaret noktaları duyurulur.', 7,
   array['https://www.nilufer.bel.tr/i/bursanin/412.jpg']),
  ('Misi Yazıevi', 'Gümüştepe Mah. İpekyolu Sok., Nilüfer/Bursa', '0224 413 27 37',
   E'2018''de açılan, Türkiye''den ve dünyadan yazar, şair, çevirmen ve araştırmacıları ağırlayan iki katlı eski Türk evi; yaklaşık 217 m² iç alan, 130 m² avlu, iki oda ve ortak çalışma ve etkinlik salonları.\n\nZiyarete açık değildir.', 8,
   array['https://www.nilufer.bel.tr/i/bursanin/391.jpg','https://www.nilufer.bel.tr/i/fotogaleri/6626/misi%20(2).jpg','https://www.nilufer.bel.tr/i/fotogaleri/6626/misi%20(5).jpg','https://www.nilufer.bel.tr/i/fotogaleri/6626/misi%20(6).JPG']),
  ('Göl Yazıevi', 'Gölyazı Mah. 2 No''lu Çıkmaz Sok., Nilüfer/Bursa', '0224 413 27 37',
   E'2014''ten beri Gölyazı''da, Aziz Panteleimon Kilisesi''nin yanında yazar, şair, çevirmen, akademisyen ve araştırmacıları ev ortamında ağırlayan iki katlı, yaklaşık 100 m²''lik yazıevi. Başvurular yazievleri.nilufer.bel.tr üzerinden alınır.\n\nZiyarete açık değildir.', 9,
   array['https://www.nilufer.bel.tr/i/bursanin/351.jpg','https://www.nilufer.bel.tr/i/fotogaleri/1974/gol%20(1).jpg','https://www.nilufer.bel.tr/i/fotogaleri/1974/gol%20(4).jpg','https://www.nilufer.bel.tr/i/fotogaleri/1974/gol%20(5).jpg'])
), ins as (
  insert into public.venues (name, address, phone, description, sort, is_active, kind)
  select name, address, phone, description, sort, true, 'kutuphane' from v
  where not exists (select 1 from public.venues x where x.name = v.name)
  returning id, name
)
insert into public.venue_images (venue_id, image_url, sort)
select ins.id, u.url, u.ord - 1
from ins join v on v.name = ins.name, unnest(v.imgs) with ordinality u(url, ord);
