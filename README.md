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
| `admin.html` | Personel paneli: atölye ekle/düzenle/yayından kaldır, kayıt listesi, CSV dışa aktarma |
| `kvkk.html` | KVKK aydınlatma metni (**yer tutucu – resmi metinle değiştirilmeli**) |

## Nasıl çalışır?

- Vatandaş e-posta + şifre ile üye olur (ad, soyad, telefon, doğum yılı, mahalle, KVKK onayı). Supabase doğrulama e-postası gönderir.
- Kayıt `register()` veritabanı fonksiyonuyla yapılır: kontenjan satır kilidiyle kontrol edilir, doluysa kişi **yedek listeye** alınır.
- Asıl listeden biri iptal edince (`cancel_registration()`), yedekteki ilk kişi **otomatik** asıl listeye geçer.
- Kişisel verileri RLS kuralları korur: vatandaş yalnızca kendi bilgilerini görür, personel (`admins` tablosu) hepsini görür.

## Kurulum

### 1. Veritabanı
`supabase/schema.sql` Supabase projesine uygulanmıştır. Yeni bir projeye kurmak için SQL Editor'de çalıştırın; örnek veri için `supabase/seed.sql`.

### 2. Personel (yönetici) ekleme
Personel önce siteden normal şekilde üye olur, sonra Supabase SQL Editor'de:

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

## Yapılandırma
`assets/config.js` içinde Supabase adresi ve **publishable** anahtar bulunur. Bu anahtarın tarayıcıda görünmesi normaldir.
`service_role` / secret anahtarı **asla** bu depoya eklenmemelidir.

## Yapılacaklar
- [ ] Resmi KVKK metni (`kvkk.html`)
- [ ] Banner görseli ve yalnızca belediye logosu (şu an spor sitesindeki birleşik logo kullanılıyor)
- [ ] Belediye SMTP sunucusu ve Türkçe e-posta şablonları
- [ ] Mahalle listesinin tamamlanması (`assets/lib.js` → `NEIGHBORHOODS`)
- [ ] Gerçek atölye verileri
