# kultur – Nilüfer Belediyesi Atölye ve Eğitim Kayıt Sitesi

Vatandaşların Nilüfer Belediyesi'nin ücretsiz atölye ve eğitimlerine çevrimiçi kayıt olduğu site.
Görsel yapı [spor.nilufer.bel.tr](https://spor.nilufer.bel.tr) ile aynıdır.

- **Ön yüz:** Sade HTML / CSS / JavaScript (derleme adımı yok) → GitHub Pages
- **Arka uç:** Supabase (PostgreSQL + Auth). Proje: `nilufer-atolye` (`arhemujgagimxkrpudao`, Frankfurt)

## Sayfalar

| Sayfa | Açıklama |
|---|---|
| `index.html` | Atölye ve eğitim listesi, kategori filtresi, kayıt |
| `giris.html` | Giriş, üye olma, şifre sıfırlama |
| `hesabim.html` | Vatandaşın profil bilgileri ve kayıtları (iptal) |
| `admin.html` | Personel paneli (sol menü): etkinlikler, kayıtlar (CSV), kategoriler, müdürlük ve bürolar, mekanlar ve odalar, bannerlar, site görselleri (logo) |
| `yoklama.html` | Bilet kontrol / yoklama paneli (kamera ile QR okutma, kod girişi, katılımcı listesi) |
| `tesis.html` | Tesis detayı: resim galerisi, adres/harita, salonlar, o tesisteki etkinlikler |
| `kvkk.html` | KVKK aydınlatma metni (**yer tutucu – resmi metinle değiştirilmeli**) |

## Nasıl çalışır?

- Vatandaş e-posta + şifre ile üye olur (ad, soyad, telefon, doğum yılı, mahalle, KVKK onayı). Supabase doğrulama e-postası gönderir.
- Kayıt `register()` veritabanı fonksiyonuyla yapılır: kontenjan satır kilidiyle kontrol edilir, doluysa kişi **yedek listeye** alınır.
- Asıl listeden biri iptal edince (`cancel_registration()`), yedekteki ilk kişi **otomatik** asıl listeye geçer.
- Kişisel verileri RLS kuralları korur: vatandaş yalnızca kendi bilgilerini görür, personel (`admins` tablosu) hepsini görür.

## Kurulum

### 1. Veritabanı
Supabase projesine uygulanmıştır. Yeni bir projeye kurmak için SQL Editor'de sırayla çalıştırın:
1. `supabase/schema.sql` – tablolar, RLS, kayıt fonksiyonları
2. `supabase/002_mudurluk_kategori_medya.sql` – müdürlük/büro, kategoriler, bannerlar, site ayarları, `media` görsel deposu
3. `supabase/003_yas_cocuk_sartlar.sql` – yalnızca yetişkin üyelik, çocuklar (bağımlılar), etkinlik katılım şartları
4. `supabase/004_mekanlar_odalar.sql` – mekanlar (tesisler), mekan resimleri, odalar; etkinlik → mekan/oda
5. `supabase/005_bilet_yoklama.sql` – QR bilet kodları, yoklama, bilet kontrol personeli, personel yetki yönetimi
6. `supabase/006_seans_devamsizlik.sql` – seanslar, kayıt onayı, devamsızlık kuralları, uyarı puanları, `pg_cron` zamanlayıcısı
7. `supabase/007_programlar_donemler.sql` – programlar (kurs şablonu) ve dönemler/gruplar
8. `supabase/008_dis_etkinlikler.sql` – nilufersanatatolye.com köprüsü: `external_events` tablosu, Müzik/Dans/Görsel Sanatlar/Drama kategorileri, Vault anahtarı, `pg_net` + `pg_cron` zamanlayıcısı (Edge Function `supabase/functions/sanatatolye-sync` yayınlandıktan sonra)

9. `supabase/009_vitrinler.sql` – kategori vitrini (`kind`: kisa / uzun / koro), Sanat Atölyeleri branşları ve Korolar
10. `supabase/010_bilet_etkinlikleri.sql` – bilet.nilufer.bel.tr köprüsü: `kind = 'etkinlik'`, Sinema/Tiyatro/Konser/Pancar Deposu, seans alanları, zamanlayıcı (Edge Function `supabase/functions/biletnilufer-sync`)
11. `supabase/011_muzik_studyosu.sql` – 23 Nisan Müzik Stüdyosu randevu sistemi: hizmetler, çalışma saatleri, kapalı günler, randevular (çakışma veritabanında engellenir), `studio_busy`, `book_studio`, `cancel_studio_booking`, `admin_studio_bookings`
12. `supabase/012_salon_tahsis.sql` – salon tahsis başvuruları: `rooms.tahsis_open/features/tahsis_info`, `hall_settings`, `hall_applications` (onaylı tahsisler çakışamaz), `hall_app_events`, `hall_blocks`, `email_outbox` (otomatik e-posta kuyruğu), özel `tahsis` depolama alanı, `hall_busy`, `submit_hall_application`, `my_hall_applications`, `reply_hall_application`, `cancel_hall_application`, `admin_set_hall_status`
13. `supabase/013_salon_takip.sql` – birim içi salon takip çizelgesi (eski Google E-Tablolar listesinin yerine): `rooms.in_tracker`, `hall_alloc_types` (etkinlik türleri: belediye / dış kurum / kapalı), `hall_allocs` (aynı salonda çakışma engelli; teknik, sözleşme, ücret, tahsilat, opsiyon/kesin/iptal), `hall_alloc_log` (değişiklik geçmişi). Onaylanan çevrimiçi başvurular otomatik olarak çizelgeye eklenir; `hall_busy` çizelgeyi kullanır; `hall_blocks` kaldırılır (kapalı zamanlar artık “Kapalı” grubundan bir tür).
14. `supabase/014_salon_takip_sutunlar.sql` – takip çizelgesi sütunları eski listedeki gibi: DIŞ İŞLER (salon dışı), PANCAR DEPOSU, UĞUR MUMCU, NAZIM HİKMET, KONAK KÜLTÜREVİ, BALABAN (`rooms.tracker_label`, `tracker_sort`); tahsise açık salonlar yalnız bunlar.
15. `supabase/015_sanatci_basvuru.sql` – sanatçı başvuruları: `artist_settings`, `artist_applications` (tanıtım, program, uygun etkinlikler, bağlantılar, belgeler; durum: alındı → inceleniyor / ek bilgi → sanatçı havuzu / seçildi / olumsuz / geri çekildi), `artist_app_events`, özel `sanatci` depolama alanı, otomatik e-postalar (`email_outbox.artist_app_id`), `submit_artist_application`, `my_artist_applications`, `reply_artist_application`, `withdraw_artist_application`, `admin_set_artist_status`, `admin_set_artist_meta`. Sayfa: `sanatci.html`.
16. `supabase/016_ust_kategoriler.sql` – üst kategoriler `top_groups` tablosunda (ad, menü adı, kısa not, açıklama, renk, sıra); hazır olanlar etkinlik / kisa / uzun / egitim, personel yeni üst kategori (tür `ozel`, kaydı bu sitede alınan programlar) ekleyebilir. `categories.kind` artık bu tablodaki anahtarlar + `koro`. Eklenen üst kategorinin sayfası: `ucretsiz.html?g=<anahtar>`.
17. `supabase/017_bilet_kategori_esitleme.sql` – `categories.source_slug`, `source_active`: bilet.nilufer.bel.tr üst menüsündeki kategoriler `biletnilufer-sync` ile otomatik eşitlenir (yeni → eklenir, menüden kalkan → pasif, geri gelen → aktif; yalnız kaynakta durum değişince).
18. `supabase/018_yillik_plan.sql` – yıllık etkinlik planı `plan_items` (tarih/bitiş, saat, ad, alan, sorumlu büro, açıklama, durum). Yönetimde ay ay görüntülenir; her ay kalite dokümanı H3.01.F01 şablonuyla (`assets/sablon/etkinlik-programi.xlsx`, doldurma: `assets/xlsx-sablon.js`) Excel olarak indirilir.
19. `supabase/019_buro_sorumlulari.sql` – `offices.manager_name` (büro sorumlusu); Kültür ve Sosyal İşler Müdürlüğü büroları ve sorumluları eklenir; `plan_items.office_id` (yıllık planda büro listeden seçilir).
20. `supabase/020_plan_katilim.sql` – `plan_items.attendance` (etkinlik katılımcı sayısı); yıllık planda girilir, “Katılım raporu” görünümünde Excel/PDF olarak alınır.
21. `supabase/021_etkinlik_degerlendirme.sql` – plan etkinlikleri için değerlendirme puanı, değerlendirme, iyileştirme önerileri ve notlar; “Etkinlik Raporları” sayfasında girilir. Plan Excel/PDF dosyalarına katılım ve değerlendirme yazılmaz.
22. `supabase/022_kontrol_listeleri.sql` – etkinlik kontrol listeleri (`plan_checks`, H3.01.F04) ve hazır maddeler (`check_library`). Aynı adlı etkinlik (adındaki sayılar yok sayılır) ertesi yıl plana girince önceki yılın listesi durumları sıfırlanarak otomatik kopyalanır; `plan_checks_ensure`, `plan_checks_copy_from`.
23. `supabase/023_haberler.sql` – `news` tablosu ve günlük eşitleme zamanlaması. Edge Function `nilufer-haber-sync`, nilufer.bel.tr/haberler “Kültür ve Sanat Kenti” (kategori 3) haberlerini aktarır (`{"gun":61}` ile geçmişe dönük). Sayfalar: `haberler.html`, `haber.html?s=<kısa ad>`; ana sayfada Haberler şeridi.
24. `supabase/024_birimler_ic_kayit.sql` – Birim personeli ve personel üzerinden kayıt. `admins.department_id` boşsa genel yönetici, doluysa birim personeli (yalnız kendi müdürlüğünün programları, dönemleri, kayıtları ve katılımcıları; kendi dönemlerinin yoklaması). `programs.visibility`: `public` / `internal` (yalnız personel kaydı, sitede görünmez). `participants` tablosu: siteye üye olmayan vatandaşlar (KVKK onay zamanı ile); `staff_register` RPC ile döneme kayıt (kontenjan doluysa yedek).
25. `supabase/025_uyelik_sms.sql` – Personelin vatandaş adına telefonla üyelik açması. Giriş e-postası `05xxxxxxxxx@telefon.invalid` (gerçek adres değil); vatandaş telefon + şifre ile girer. `sms_outbox`, `password_tokens`; Edge Function `uyelik` (create / resend / forgot / set_password; verify_jwt kapalı, kendi yetki kontrolü). SMS: Dataport REST API — gizli değişkenler `DATAPORT_USERNAME`, `DATAPORT_PASSWORD`, `DATAPORT_SCOPE`, `DATAPORT_ORIGINATOR` (isteğe bağlı `DATAPORT_SHORT_NUMBER`, `DATAPORT_BASE_URL`, `SITE_URL`). Tanımlı değilse SMS kuyrukta bekler, bağlantı personele gösterilir. Sayfa: `sifre.html?t=…`.
26. `supabase/026_tc_kimlik.sql` – T.C. kimlik no (`profiles.tc_no` benzersiz, `participants.tc_no` birim içinde benzersiz; `tc_valid()` denetimi). Personel katılımcıya doğum tarihi ve eğitim durumu da girer; üyelik açılırken hepsi profile aktarılır. Üye olurken ve `register()` ile kayıtta T.C. kimlik no zorunlu.
27. `supabase/027_her_katilimciya_uyelik.sql` – Personelin eklediği her katılımcıya üyelik açılır: yetişkine kendi üyeliği; çocuğa velinin üyeliği (velinin T.C. kimlik no ile bulunur ya da açılır) ve velinin hesabında çocuk kaydı (`participants.guardian_tc`, `participants.dependent_id`). Aynı T.C. ile üye varsa yeni üyelik açılmaz, bağlanır.
28. `supabase/028_uyelik_onayi.sql` – `profiles.member_confirmed_at`: personelin açtığı üyelikte vatandaş SMS’teki bağlantıyla (`sifre.html`) bilgilerini görür, KVKK’yı onaylar ve şifresini belirler. Panelde “onay bekliyor” görünür.
29. `supabase/029_anketler.sql` – Etkinlik değerlendirme anketi (Y1.01.F37): dönemin son seansı bitince kayıtlılara (yoklama alındıysa gelenlere) SMS ile anket bağlantısı (`anket.html?k=…`); `surveys` tablosu (`source` site/bilet — bilet sitesi verileri ileride API ile), görüş/öneri/şikâyetlere SMS ile dönüş (`survey_reply`). Edge Function `sms-kuyruk` (Dataport) 15 dakikada bir `survey_queue()` çalıştırıp bekleyen SMS’leri 10:00–20:00 arasında gönderir. Programda `survey_enabled`.
30. `supabase/030_maliyet.sql` – Etkinlik maliyetleri: `event_costs` (yıllık plan etkinliği ya da atölye dönemi başına kalemler: kategori, kaynak — doğrudan alım / sözleşme payı / sponsor / kurum içi —, tutar KDV dahil, belge no); `costs_replace` RPC. Etkinlik başına ve katılımcı başına maliyet; kasadan çıkan ile toplam değer ayrı.
31. `supabase/031_kutuphaneler.sql` – Tesis türü (`venues.kind`: kültürevi / kütüphane) ve Nilüfer Belediyesi kütüphaneleri ile yazıevleri (9 tesis, nilufer.bel.tr bilgileri ve resimleriyle). Üst menüde Tesisler iki sütun: Kültürevleri ve Kütüphaneler ve Yazıevleri.
32. `supabase/032_birim_logolari.sql` – Düzenleyen birimin logosu (`departments.logo_url`); Nilüfer Kent Konseyi ile Kütüphane ve Müzeler Müdürlüğü logolarıyla eklendi. Etkinlik kartlarında ve kayıt penceresinde logo, logo yoksa birimin adı görünür; logo Yönetim > Müdürlükler ve Bürolar bölümünden yüklenir.
33. `supabase/033_tahakkuk.sql` + `functions/tahakkuk-senkron` – Salon ücreti tahakkuk / tahsilat takibi: `hall_allocs` mali alanları, gelir sisteminden gelen ham kayıtlar (`fin_records`), senkron günlüğü (`fin_sync_runs`), `fin_apply` (tahakkuk no ya da vergi no + tarihle eşleştirme), `fin_import` (Excel/CSV), `fin_match` (elle eşleştirme), saatlik cron. API bilgileri Edge Function Secrets’a girilir (BELEDIYE_API_URL vb., ayrıntı fonksiyonun başında). Arayüz: Salon Takip > Tahakkuk.
34. `supabase/034_teknik_ekip.sql` – Teknik ekip çalışma programı: `tech_staff` (teknik ekip / sorumlu), `tech_assignments` (salon takip kaydına ya da yıllık plan etkinliğine atama), `tech_team`, `tech_events`; Personel ve Yetkiler’e “Teknik Ekip” ve “Teknik Ekip Sorumlusu” yetkileri (cep telefonuyla da verilebilir). Sayfa: teknik.html (Programım, Ekip takvimi, Görev dağıtımı).
35. `supabase/035_sahne_yetkileri.sql` – Salon Takip Çizelgesi’nde sahne bazında yetki (`hall_editors`; `room_id` boşsa Dış İşler / salon dışı). Sahne yetkilisi çizelgenin tamamını görür, yalnız yetkili olduğu sahnelerde yazar; yönetim panelinde yalnız bu bölümü görür. Yetkiler: Salon Takip > Yetkiler (genel yönetici).
36. `supabase/036_salon_notlari.sql` – Salon Takip kayıtlarına ekip notları (`hall_alloc_comments`, `hall_comments`): çizelgeyi gören herkes, değiştiremediği sahnelerde de not ekler; kişi kendi notunu, genel yönetici her notu siler.

**Takvim aboneliği** – `supabase/functions/takvim` (JWT doğrulaması kapalı, yalnız herkese açık veriler): biletli etkinlik seansları ve ücretsiz atölye seanslarından iCalendar akışı üretir (`?tur=etkinlik` / `?tur=atolye`). Ana sayfadaki “Etkinlikleri takviminize ekleyin” bölümü bu adrese Google Takvim, Apple Takvim (webcal) ve Outlook abonelik bağlantıları verir.

**Sayfa yapısı:**
- `index.html` → **Etkinlikler**: yalnızca önümüzdeki 7 gün içinde seansı olan ücretsiz etkinlikler, güne göre (Bugün / Yarın / gün adı); üstte iki üst kategori kartı ve alt kategori bağlantıları.
- `etkinlikler.html` → **Kültür-Sanat Etkinlikleri** (bilet.nilufer.bel.tr): Sinema, Tiyatro, Konser, Pancar Deposu; güne göre program, `?c=<kategori>`. Bu haftanın seansları ana sayfadaki haftalık programa da girer.
- `studyo.html` → **23 Nisan Müzik Stüdyosu**: hizmet seçimi, aylık takvimde boş günler, saat seçimi ve randevu talebi (onayla kesinleşir). Yönetim → Müzik Stüdyosu: randevu onay/ret, çalışma saatleri, kapalı günler, hizmet ve ücretler, ayarlar.
- `salon.html` → **Salon Tahsis Başvurusu**: tahsise açık salonlar, salon takvimi (dolu / başvuru var / boş), başvuru formu (nilufersanatatolye.com/sahne-talebi formundaki alanlar + salon, saat, kurulum, teknik ihtiyaç, belge), başvuru takibi ve ek bilgi yanıtı. Her başvuru ve durum değişikliği `email_outbox`'a e-posta olarak düşer; gönderim hesabı tanımlanınca gönderilir. Yönetim → Salon Tahsisi.
- `ucretsiz.html` → **Ücretsiz Atölye ve Kurslar**: tüm ücretsiz dönemler alt kategorilere göre (`?k=<kategori>`); kayıt bu sitede.
- `atolyeler.html` → **Ücretli Atölye ve Kurslar**: Enstrüman, Dans, Güzel Sanatlar, Drama ve Sahne, Korolar (`?b=<kategori>` veya `?b=koro`); korolar başvuru kartıyla listelenir. `korolar.html` buraya yönlendirir.
- Üst menüde iki açılır liste: Ücretsiz / Ücretli Atölye ve Kurslar → alt kategoriler.
- Üst kategori adları (menü, banner, sayfa başlıkları) Yönetim Paneli → Kategoriler → “Üst kategoriler”den değiştirilir (`site_settings.ust_kategoriler`).
- Kategorinin üst kategorisi (`kind`: kisa = ücretsiz, uzun = ücretli, koro = ücretli · koro) Yönetim Paneli → Kategoriler'den seçilir.

**Nilüfer Sanat Atölyeleri köprüsü:**
- `sanatatolye-sync` Edge Function'ı nilufersanatatolye.com'daki atölyeleri (ad, görsel, kısa özet, mekan/öğretmen grupları, seans etiketleri, aylık ücret, doluluk) günde iki kez (07:37 ve 16:37) çeker. Kaynakta kaldırılan atölyeler gizlenir.
- Ana sayfada kategori bölümlerinde “Nilüfer Sanat Atölyeleri” etiketli, ücretli kartlar olarak listelenir; “Detay ve Kayıt” bağlantısı kaynak sayfayı yeni sekmede açar. Kayıt ve ödeme kaynak sitede yapılır.
- Yönetim Paneli → **Dış Kaynaklar**: gizle/göster, kategori değiştir (sonraki eşitlemelerde korunur), son eşitleme durumu ve “Şimdi güncelle”.

**Programlar ve dönemler:**
- **Program**: kursun değişmeyen bilgileri — ad, açıklama, kategori, müdürlük/büro, görsel ve katılım şartları (yaş, cinsiyet, eğitim; tüm dönemlerde sabit).
- **Dönem / grup** (`workshops`): programa bağlı her açılış — dönem/grup adı, mekan/oda, kontenjan, seanslar, yayın durumu. Kayıt, bilet, yoklama ve devamsızlık dönem bazındadır.
- Program bilgileri dönemlere veritabanı tetikleyicisiyle otomatik kopyalanır; program değişince tüm dönemleri güncellenir.
- Aynı programın aynı anda birden fazla grubu açık olabilir. “Yeni Dönem / Grup” önceki dönemin mekan, oda, kontenjan ve gün/saat bilgilerini kopyalar; yeni seanslar girilir.
- Bir dönemde devamsızlıktan düşen katılımcı sonraki döneme yeniden kayıt olabilir.

**Seanslar ve devam kuralları** (değerler Yönetim Paneli → Katılım Kuralları'ndan değiştirilebilir):
- Seanslar tek tek ya da **tekrarlanan ders günleriyle** (ör. Pzt + Çar + Cum, her gün için ayrı saat; toplam seans sayısı veya son tarihe kadar) oluşturulur.
- Her etkinliğin en az bir **seansı** olmalıdır; seansı olmayan veya ileri tarihli seansı kalmamış etkinliğe kayıt alınmaz. Etkinliğin başlangıç tarihi ilk seanstan otomatik gelir.
- Kayıt ekranında tüm seans tarihleri gösterilir; katılımcı devam kurallarını **onaylamadan** kayıt olamaz (onay zamanı saklanır).
- Yoklama seans bazlıdır. Yoklaması alınmış seans bittikten sonra okutulmayanlara devamsızlık yazılır (`process_attendance()`, 10 dakikada bir). **Yoklaması hiç alınmamış seans kimsenin aleyhine sayılmaz.** Sonradan alınan yoklama devamsızlığı siler.
- **Çok seanslı kurs:** 3 devamsızlıkta kayıt iptal edilir, yedekteki ilk kişi asıl listeye geçer; aynı katılımcı o kursa yeniden kayıt olamaz.
- **Tek seanslık etkinlik:** habersiz gelmeme 1 uyarı puanı. 2 puanda 30 gün, 3 puanda 90 gün yeni kayıt kısıtı. Puanlar 180 gün sonra silinir. Son 24 saatte yapılan ilk iptal cezasız, sonrakiler 1 puan.
- Kısıtlar katılımcı bazındadır. Yönetici, Devamsızlık ve Uyarılar bölümünden devamsızlık veya puanı **mazeretli** sayabilir.
- Yoklama sayfasında yedek liste görünür; gelmeyenlerin yerine kapıdaki yedekler **Yedekten al** ile asıl listeye alınıp girişleri yapılabilir.

**Bilet ve yoklama:**
- Asıl listedeki her kayda 8 karakterlik benzersiz bir bilet kodu verilir (ör. `K7P2-9XQM`). Vatandaş Hesabım → Kayıtlarım → **Bileti Göster** ile QR kodunu açar.
- `yoklama.html`: Bilet kontrol personeli (veya yönetici) etkinliği ve tarihi seçer, kamerayla QR okutur ya da kodu elle girer, listeden elle “Geldi” işaretleyebilir. Yoklama her gün için ayrı tutulur.
- Sonuçlar: geçerli · bugün zaten okutuldu · başka etkinliğin bileti · yedek/iptal · geçersiz.
- Personel yetkileri Yönetim Paneli → **Personel ve Yetkiler**'den verilir (Yönetici / Bilet Kontrol). Personelin önce siteden üye olması gerekir.

**Üyelik ve katılım kuralları:**
- Yalnızca **18 yaş ve üzeri** üye olabilir (veritabanı tetikleyicisi engeller). Üyelikte doğum tarihi, cinsiyet ve eğitim durumu istenir.
- Üyeler 18 yaş altındaki **çocuklarını** hesaplarına ekler (Hesabım → Çocuklarım) ve onları etkinliklere kaydeder.
- Etkinliklerin isteğe bağlı **yaş aralığı, cinsiyet ve eğitim durumu** şartları vardır. Yaş, etkinliğin başlangıç tarihine göre hesaplanır.
- Şartları karşılamayan katılımcı kayıt ekranında seçilemez; `register()` fonksiyonu aynı kontrolü (`eligibility_error()`) veritabanında da yapar.

**Yapı:** Her etkinlik bir **kategoriye** ve bir **müdürlüğe** bağlıdır; isteğe bağlı olarak o müdürlüğün bir **bürosuna** da bağlanabilir (başka müdürlüğün bürosu seçilemez — veritabanı engeller). Görseller Supabase Storage'daki herkese açık `media` deposuna yüklenir (en fazla 5 MB; JPG, PNG, WEBP, GIF), yalnızca yöneticiler yükleyebilir.

### 2. Personel (yönetici / bilet kontrol) ekleme
Personel önce siteden normal şekilde üye olur. Sonra bir yönetici, Yönetim Paneli → **Personel ve Yetkiler**'den e-postasıyla yetki verir. İlk yönetici için Supabase SQL Editor'de:

```sql
insert into public.admins (user_id)
select id from auth.users where email = 'personel@nilufer.bel.tr';
```

Yetkiyi kaldırmak için: `delete from public.admins where user_id = (select id from auth.users where email = '...');`

### 3. Supabase Auth ayarları (Dashboard → Authentication)
- **URL Configuration → Site URL:** sitenin yayın adresi (ör. `https://cagdasolgu.github.io/kultur/`)
- **Redirect URLs:** aynı adresin altına `https://cagdasolgu.github.io/kultur/**`
- **SMTP:** Supabase'in yerleşik e-posta servisi saatte birkaç e-postayla sınırlıdır; canlıya almadan önce belediyenin SMTP sunucusunu (Authentication → Emails → SMTP Settings) tanımlayın ve e-posta şablonlarını Türkçeleştirin.

### 4. Yayın (GitHub Pages)
Depo → Settings → Pages → *Deploy from a branch* → `main` / `(root)`.

## Güncelleme yayınlarken
Tarayıcı önbelleği yüzünden eski dosyaların yüklenmemesi için HTML ve JS dosyalarındaki `?v=11` sürüm numarasını her yayında bir artırın (tüm dosyalarda aynı olmalı).

## Yapılandırma
`assets/config.js` içinde Supabase adresi ve **publishable** anahtar bulunur. Bu anahtarın tarayıcıda görünmesi normaldir.
`service_role` / secret anahtarı **asla** bu depoya eklenmemelidir.

## Yapılacaklar
- [ ] Resmi KVKK metni (`kvkk.html`)
- [ ] Bannerlar ve yalnızca belediye logosu — yönetim panelinden yüklenebilir (şu an spor sitesindeki birleşik logo varsayılan)
- [ ] Belediye SMTP sunucusu ve Türkçe e-posta şablonları
- [ ] Mahalle listesinin tamamlanması (`assets/lib.js` → `NEIGHBORHOODS`)
- [ ] Gerçek müdürlük, büro, kategori ve etkinlik verileri (yönetim panelinden)
- [ ] (İsteğe bağlı) Her müdürlük personelinin yalnızca kendi etkinliklerini yönetmesi
