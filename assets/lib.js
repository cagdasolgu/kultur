import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js?v=48';

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

export const LOGO_HEADER = 'https://apispor.nilufer.bel.tr/files/activity-files/00000000-0000-4000-a000-000000000002/CONTACT_LOGO/2026/10/01/a78322859118d28616ac3641aefc7538.png';
export const LOGO_FOOTER = LOGO_HEADER;

/** Güvenli CSS url() değeri (yalnızca https) */
export const cssUrl = (u) => /^https:\/\//.test(u || '') ? `url('${encodeURI(u).replace(/'/g, '%27')}')` : 'none';
export const safeHref = (u) => /^(https?:\/\/|[a-z0-9_-]+\.html|#)/i.test(u || '') ? u : '#';

/** Yönetim panelinden değiştirilen logo vb. ayarları uygular */
export async function applySettings() {
  const { data } = await sb.from('site_settings').select('key,value');
  const s = Object.fromEntries((data || []).map((r) => [r.key, r.value]));
  if (s.logo_url) document.querySelectorAll('header .logos img').forEach((i) => (i.src = s.logo_url));
  if (s.footer_logo_url || s.logo_url) document.querySelectorAll('footer .f-logos img').forEach((i) => (i.src = s.footer_logo_url || s.logo_url));
  return s;
}

/** Görseli Supabase Storage'a yükler, herkese açık adresini döndürür */
export async function uploadImage(file, folder) {
  if (!file) throw new Error('Dosya seçilmedi.');
  if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) throw new Error('Yalnızca JPG, PNG, WEBP veya GIF yükleyebilirsiniz.');
  if (file.size > 5 * 1024 * 1024) throw new Error('Görsel en fazla 5 MB olabilir.');
  const ext = file.name.split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await sb.storage.from('media').upload(path, file, { cacheControl: '31536000', contentType: file.type });
  if (error) throw error;
  return sb.storage.from('media').getPublicUrl(path).data.publicUrl;
}

/* ---------- Katılımcı bilgileri ve etkinlik şartları ---------- */
export const GENDERS = { kadin: 'Kadın', erkek: 'Erkek' };
export const EDUCATION = {
  yok: 'Okula gitmiyor / eğitimi yok', okul_oncesi: 'Okul öncesi', ilkokul: 'İlkokul', ortaokul: 'Ortaokul',
  lise: 'Lise', onlisans: 'Ön lisans', lisans: 'Lisans', lisansustu: 'Yüksek lisans / Doktora',
};
export const options = (map, first = 'Seçiniz') => `<option value="">${first}</option>` +
  Object.entries(map).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');

/** Belirli bir tarihteki yaş (veritabanındaki age_on ile aynı) */
export function ageOn(birth, ref = new Date()) {
  if (!birth) return null;
  const b = new Date(birth + 'T00:00:00'), r = new Date(ref);
  let a = r.getFullYear() - b.getFullYear();
  if (r.getMonth() < b.getMonth() || (r.getMonth() === b.getMonth() && r.getDate() < b.getDate())) a--;
  return a;
}
const refDate = (w) => {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const s = w.start_date ? new Date(w.start_date + 'T00:00:00') : today;
  return s > today ? s : today;
};
/** Uygunsa null, değilse gerekçe (veritabanındaki eligibility_error ile aynı mantık) */
export function eligibility(w, person) {
  if (w.min_age != null || w.max_age != null) {
    if (!person.birth_date) return 'Doğum tarihi bilgisi eksik.';
    const a = ageOn(person.birth_date, refDate(w));
    if (w.min_age != null && a < w.min_age) return `${w.min_age} yaş ve üzeri içindir (${a} yaşında olacak).`;
    if (w.max_age != null && a > w.max_age) return `En fazla ${w.max_age} yaş içindir (${a} yaşında olacak).`;
  }
  if (w.gender && person.gender !== w.gender) return `Yalnızca ${GENDERS[w.gender].toLocaleLowerCase('tr')} katılımcılar içindir.`;
  if (w.education_levels?.length && !w.education_levels.includes(person.education)) return 'Eğitim durumu şartı karşılanmıyor.';
  return null;
}
/** Etkinlik şartlarını kısa metin parçaları olarak döndürür */
export function requirementParts(w) {
  const out = [];
  if (w.min_age != null && w.max_age != null) out.push(w.min_age === w.max_age ? `${w.min_age} yaş` : `${w.min_age}–${w.max_age} yaş`);
  else if (w.min_age != null) out.push(`${w.min_age}+ yaş`);
  else if (w.max_age != null) out.push(`${w.max_age} yaş ve altı`);
  if (w.gender) out.push(GENDERS[w.gender]);
  if (w.education_levels?.length) out.push(w.education_levels.map((e) => EDUCATION[e]).join(', '));
  return out;
}
export const isChildEvent = (w) => w.max_age != null && w.max_age < 18;
export const profileComplete = (p) => !!(p && p.first_name && p.last_name && /^05\d{9}$/.test(p.phone || '') && p.birth_date && p.gender && p.education);

/** Bilet kodunu okunaklı yazar: K7P29XQM → K7P2-9XQM */
export const fmtTicket = (c) => (c || '').replace(/^(.{4})(.{4})$/, '$1-$2');
/** QR kodu (data URL) üretir — kütüphane yalnızca gerektiğinde yüklenir */
export async function qrDataUrl(text, size = 260) {
  const { default: QRCode } = await import('https://esm.sh/qrcode@1.5.4');
  return QRCode.toDataURL(text, { width: size, margin: 1, errorCorrectionLevel: 'M' });
}
export const todayISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

export const STATUS = { kayitli: 'Kayıtlı', yedek: 'Yedek liste', iptal: 'İptal edildi' };
export const NEIGHBORHOODS = ['Ataevler','Balat','Beşevler','Çamlıca','Dumlupınar','Ertuğrul','Fethiye','Görükle','Hasanağa','İhsaniye','Kayapa','Konak','Minareliçavuş','Odunluk','Özlüce','Üçevler','Yolçatı','Diğer'];

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const $ = (s, el = document) => el.querySelector(s);

/** Supabase hata mesajlarını Türkçeleştirir */
export function errMsg(e) {
  const m = (e && (e.message || e.error_description)) || String(e || 'Bilinmeyen hata');
  const map = [
    [/Invalid login credentials/i, 'E-posta veya şifre hatalı.'],
    [/Email not confirmed/i, 'E-posta adresiniz henüz doğrulanmadı. Gelen kutunuzu kontrol edin.'],
    [/User already registered/i, 'Bu e-posta ile zaten bir hesap var. Giriş yapmayı deneyin.'],
    [/Password should be at least/i, 'Şifre en az 8 karakter olmalıdır.'],
    [/rate limit|too many/i, 'Çok fazla deneme yapıldı. Lütfen biraz sonra tekrar deneyin.'],
    [/Unable to validate email|invalid format/i, 'Geçerli bir e-posta adresi girin.'],
    [/Failed to fetch|NetworkError/i, 'Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.'],
    [/violates foreign key/i, 'Bu kayda bağlı etkinlikler var. Önce o etkinlikleri başka bir yere taşıyın veya silin.'],
    [/duplicate key|already exists/i, 'Bu ad zaten kullanılıyor.'],
    [/row-level security/i, 'Bu işlem için yetkiniz yok.'],
    [/exceeded the maximum allowed size|Payload too large/i, 'Görsel en fazla 5 MB olabilir.'],
  ];
  for (const [re, tr] of map) if (re.test(m)) return tr;
  return m;
}

export function toast(msg, type = 'ok') {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.className = 'show ' + type;
  clearTimeout(t._h); t._h = setTimeout(() => (t.className = ''), 3800);
}

export const normPhone = (v) => {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length === 10 && d.startsWith('5')) d = '0' + d;
  if (d.startsWith('90') && d.length === 12) d = '0' + d.slice(2);
  return d;
};
export const validPhone = (v) => /^05\d{9}$/.test(normPhone(v));

/* ---------- Ortak üst/alt bölüm ---------- */
const I = {
  search: '<svg class="i" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>',
  phone: '<svg class="i" viewBox="0 0 24 24"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/></svg>',
  fb: '<svg class="i" viewBox="0 0 24 24"><path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/></svg>',
  ig: '<svg class="i" viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r=".5"/></svg>',
  user: '<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
  menu: '<svg class="i" style="width:26px;height:26px" viewBox="0 0 24 24"><path d="M3 6h18M3 12h18M3 18h18"/></svg>',
  close: '<svg class="i" style="width:26px;height:26px" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
};
export { I as ICONS };

/* Mobil menü: sağdan açılan panel; üst başlık ve logo görünür kalır, alt menüler dokununca açılır */
function mobileNav() {
  const nav = $('#mainNav'), burger = $('#burger');
  if (!nav || !burger) return;
  const mq = matchMedia('(max-width:960px)');
  const back = document.createElement('div'); back.className = 'nav-backdrop'; document.body.append(back);
  const setOpen = (on) => {
    const hb = document.querySelector('header')?.getBoundingClientRect().bottom || 72;
    document.documentElement.style.setProperty('--hh', `${Math.max(0, Math.round(hb))}px`);
    nav.classList.toggle('open', on); document.body.classList.toggle('nav-open', on);
    burger.setAttribute('aria-expanded', String(on)); burger.setAttribute('aria-label', on ? 'Menüyü kapat' : 'Menü');
    burger.innerHTML = on ? I.close : I.menu;
    if (!on) nav.querySelectorAll('.dd.open').forEach((d) => d.classList.remove('open'));
  };
  burger.addEventListener('click', () => setOpen(!nav.classList.contains('open')));
  back.addEventListener('click', () => setOpen(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && nav.classList.contains('open')) setOpen(false); });
  mq.addEventListener?.('change', () => setOpen(false));
  nav.addEventListener('click', (e) => {
    if (!mq.matches) return;
    const top = e.target.closest('.dd-top');
    if (top) {   // ilk dokunuş alt menüyü açar (alt menünün ilk satırı zaten "Tümü")
      e.preventDefault();
      const dd = top.parentElement, was = dd.classList.contains('open');
      nav.querySelectorAll('.dd.open').forEach((d) => d.classList.remove('open'));
      dd.classList.toggle('open', !was);
      top.blur();
      return;
    }
    if (e.target.closest('a')) setOpen(false);
  });
}

export function mountChrome(active = '') {
  const h = $('#site-header');
  if (h) h.outerHTML = `
<header>
  <div class="header-in">
    <a href="index.html" class="logos"><img src="${LOGO_HEADER}" alt="Nilüfer Belediyesi"></a>
    <div class="header-right">
      <div class="topbar">
        <a href="index.html#sss" class="hide-m">${I.search}Nasıl yardımcı olabiliriz?</a>
        <a href="tel:4441603" aria-label="Çağrı merkezi 444 16 03">${I.phone}<span class="tb-txt">444 16 03</span></a>
        <span class="social hide-m"><a href="https://www.facebook.com/nilufersanat" target="_blank" rel="noopener" aria-label="Nilüfer Sanat Facebook">${I.fb}</a><a href="https://www.instagram.com/nilufersanat" target="_blank" rel="noopener" aria-label="Nilüfer Sanat Instagram">${I.ig}</a></span>
        <span class="acc-wrap" id="accWrap"><a href="giris.html" class="acc" id="accBtn">${I.user}<span id="accName">Giriş / Üye Ol</span></a></span>
      </div>
      <div class="navrow">
        <nav class="main" id="mainNav">
          <div class="dd"><a href="etkinlikler.html" class="dd-top ${active === 'etkinlik' ? 'active' : ''}" aria-haspopup="true"><span data-group-menu="etkinlik">Etkinlikler</span> <span class="caret">⌄</span></a>
            <div class="dd-menu" id="ddEv"><a href="etkinlikler.html">Tümü</a></div></div>
          <div class="dd"><a href="ucretsiz.html" class="dd-top ${['ucretsiz', 'ucretli'].includes(active) ? 'active' : ''}" aria-haspopup="true"><span data-group-menu="egitim">Atölye ve Eğitimler</span> <span class="caret">⌄</span></a>
            <div class="dd-menu mega">
              <div class="mcol"><a href="ucretsiz.html" class="mhead"><span data-group-menu="kisa">Kısa Dönem Atölyeler</span><small data-group-note="kisa">Ücretsiz</small></a><div id="ddFree"></div></div>
              <div class="mcol"><a href="atolyeler.html" class="mhead"><span data-group-menu="uzun">Uzun Dönem Sanat Eğitimleri</span><small data-group-note="uzun">Aylık ücretli</small></a><div id="ddPaid"></div></div>
              <span id="ddCustom" style="display:contents"></span>
            </div></div>
          <div class="dd"><a href="studyo.html" class="dd-top ${['studyo', 'salon', 'sanatci'].includes(active) ? 'active' : ''}" aria-haspopup="true">Başvurular <span class="caret">⌄</span></a>
            <div class="dd-menu"><a href="studyo.html">23 Nisan Müzik Stüdyosu<small class="dd-sub">Prova ve kayıt randevusu</small></a><a href="salon.html">Salon Tahsis Başvurusu<small class="dd-sub">Kurum ve kişiler için salon/sahne talebi</small></a><a href="sanatci.html">Sanatçı Başvurusu<small class="dd-sub">Belediye etkinliklerinde yer almak isteyen sanatçılar</small></a></div></div>
          <div class="dd"><a href="index.html#tesisler" class="dd-top ${active === 'tesis' ? 'active' : ''}" aria-haspopup="true">Tesisler <span class="caret">⌄</span></a>
            <div class="dd-menu" id="ddVen"><a href="index.html#tesisler">Tüm tesisler</a></div></div>
          <a href="hesabim.html" ${active === 'hesap' ? 'class="active"' : ''}>Kayıtlarım</a>
          <a href="index.html#sss">S.S.S.</a>
          <div class="nav-foot"><a href="tel:4441603">${I.phone}Çağrı Merkezi 444 16 03</a>
            <span><a href="https://www.facebook.com/nilufersanat" target="_blank" rel="noopener" aria-label="Facebook">${I.fb}</a><a href="https://www.instagram.com/nilufersanat" target="_blank" rel="noopener" aria-label="Instagram">${I.ig}</a></span></div>
        </nav>
        <button class="burger" id="burger" aria-label="Menü" aria-expanded="false" aria-controls="mainNav">${I.menu}</button>
      </div>
    </div>
  </div>
</header>`;
  const f = $('#site-footer');
  if (f) f.outerHTML = `
<footer>
  <div class="container">
    <div class="f-top">
      <div class="f-logos"><img src="${LOGO_FOOTER}" alt="Nilüfer Belediyesi"></div>
      <div class="f-call">${I.phone.replace('class="i"', 'class="i big"')}<div><small>Çağrı Merkezi</small><strong><a href="tel:4441603">444 16 03</a></strong></div></div>
      <div class="stores">
        <a href="#" class="store"><div><small>App Store'dan</small><b>İndirin</b></div></a>
        <a href="#" class="store"><div><small>Play Store'dan</small><b>İndirin</b></div></a>
        <a href="#" class="store"><div><small>AppGallery</small><b>ile Keşfedin</b></div></a>
      </div>
    </div>
    <div class="f-links">
      <a href="index.html#sss">Sıkça Sorulan Sorular</a><a href="#">Kullanım Koşulları</a><a href="#">Gizlilik Politikası</a><a href="#">Çerez Politikası</a><a href="kvkk.html">KVKK Aydınlatma Metni</a>
    </div>
    <p class="copy">Nilüfer Belediyesi. Copyright ©${new Date().getFullYear()} Tüm Hakları Saklıdır.</p>
  </div>
</footer>`;
  mobileNav();
  fillCategoryMenus().catch(() => {});
  applyGroupNames().catch(() => {});
  applySettings().catch(() => {});
}

/* ---------- Üst kategoriler (top_groups; Yönetim Paneli → Kategoriler'den düzenlenir, yenisi eklenir) ---------- */
export const GROUP_DEFAULTS = {
  etkinlik: { key: 'etkinlik', kind: 'etkinlik', name: 'Kültür-Sanat Etkinlikleri', menu: 'Kültür-Sanat Etkinlikleri', note: 'Biletli', desc: 'Sinema, tiyatro, konser ve Pancar Deposu. Biletler bilet.nilufer.bel.tr üzerinden.', color: '#1d4ed8', sort: 1, builtin: true, is_active: true },
  kisa: { key: 'kisa', kind: 'kisa', name: 'Kısa Dönem Atölyeler', menu: 'Kısa Dönem Atölyeler', note: 'Ücretsiz', desc: 'Kısa dönem, ücretsiz atölye ve kurslar; kaydınızı bu sitede yaparsınız.', color: '#0092a8', sort: 2, builtin: true, is_active: true },
  uzun: { key: 'uzun', kind: 'uzun', name: 'Uzun Dönem Sanat Eğitimleri', menu: 'Uzun Dönem Sanat Eğitimleri', note: 'Aylık ücretli', desc: 'Enstrüman, dans, güzel sanatlar, drama ve korolar; aylık ücretli, kayıt Nilüfer Sanat Atölyeleri üzerinden.', color: '#7c3aed', sort: 3, builtin: true, is_active: true },
  egitim: { key: 'egitim', kind: 'egitim', name: 'Atölye ve Eğitimler', menu: 'Atölye ve Eğitimler', note: '', desc: '', color: '#0092a8', sort: 0, builtin: true, is_active: true },   // üst menüdeki ortak başlık
};
let groupsPromise = null;
/** Üst kategoriler: { etkinlik, kisa, uzun, egitim, <eklenenler> } → { key, kind, name, menu, note, desc, color, sort, is_active, builtin }
 *  _custom: personelin eklediği (tür 'ozel') üst kategoriler, sıralı */
export function loadGroups(fresh = false) {
  if (fresh) groupsPromise = null;
  groupsPromise ||= sb.from('top_groups').select('*').order('sort').order('name')
    .then(({ data, error }) => {
      const out = { ...GROUP_DEFAULTS };
      if (!error) for (const g of data || []) out[g.key] = { ...g, note: g.note || '', desc: g.descr || '' };
      Object.defineProperty(out, '_custom', { value: Object.values(out).filter((g) => g.kind === 'ozel').sort((a, b) => a.sort - b.sort), enumerable: false });
      return out;
    })
    .catch(() => { const o = { ...GROUP_DEFAULTS }; Object.defineProperty(o, '_custom', { value: [], enumerable: false }); return o; });
  return groupsPromise;
}
/** Sayfadaki [data-group-name|menu|desc|note="kisa"] öğelerini üst kategori bilgileriyle doldurur. */
export async function applyGroupNames() {
  const g = await loadGroups();
  for (const [attr, field] of [['data-group-name', 'name'], ['data-group-menu', 'menu'], ['data-group-desc', 'desc'], ['data-group-note', 'note']]) {
    document.querySelectorAll(`[${attr}]`).forEach((el) => { const x = g[el.getAttribute(attr)]; if (x) el.textContent = x[field]; });
  }
  const t = document.querySelector('[data-group-title]');
  if (t && g[t.dataset.groupTitle]) document.title = `${g[t.dataset.groupTitle].name} | Nilüfer Belediyesi Kültür ve Sanat`;
  return g;
}

/** Üst menüdeki üst kategori açılır listelerini alt kategorilerle doldurur. */
async function fillCategoryMenus() {
  const { data } = await sb.from('categories').select('id,name,kind,sort').eq('is_active', true).order('sort').order('name');
  if (!data) return;
  const link = (href, name) => `<a href="${href}">${esc(name)}</a>`;
  const free = data.filter((c) => (c.kind || 'kisa') === 'kisa'), paid = data.filter((c) => c.kind === 'uzun' || c.kind === 'koro');
  const ev = data.filter((c) => c.kind === 'etkinlik');
  if ($('#ddEv')) $('#ddEv').innerHTML = link('etkinlikler.html', 'Tümü') + ev.map((c) => link(`etkinlikler.html?c=${c.id}`, c.name)).join('');
  if ($('#ddFree')) $('#ddFree').innerHTML = free.map((c) => link(`ucretsiz.html?k=${c.id}`, c.name)).join('');
  if ($('#ddPaid')) $('#ddPaid').innerHTML = paid.map((c) => link(`atolyeler.html?b=${c.id}`, c.name)).join('');
  // Personelin eklediği üst kategoriler: "Atölye ve Eğitimler" altında ayrı sütun
  const g = await loadGroups();
  if ($('#ddCustom')) $('#ddCustom').innerHTML = g._custom.filter((x) => x.is_active).map((x) => {
    const cs = data.filter((c) => c.kind === x.key);
    return `<div class="mcol"><a href="ucretsiz.html?g=${encodeURIComponent(x.key)}" class="mhead"><span>${esc(x.menu)}</span>${x.note ? `<small>${esc(x.note)}</small>` : ''}</a>
      <div>${cs.map((c) => link(`ucretsiz.html?g=${encodeURIComponent(x.key)}&k=${c.id}`, c.name)).join('')}</div></div>`;
  }).join('');
  const { data: ven } = await sb.from('venues').select('id,name,sort').eq('is_active', true).order('sort').order('name');
  if ($('#ddVen') && ven?.length) $('#ddVen').innerHTML = ven.map((v) => link(`tesis.html?id=${v.id}`, v.name)).join('');
}

/** Oturum durumuna göre sağ üstteki hesap menüsünü günceller. Profil ve admin bilgisini döndürür. */
export async function initAccount() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return { session: null, profile: null, isAdmin: false, isChecker: false };
  const [{ data: profile }, { data: isAdmin }, { data: isChecker }] = await Promise.all([
    sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle(),
    sb.rpc('is_admin'),
    sb.rpc('is_checker'),
  ]);
  const name = profile?.first_name ? `${profile.first_name} ${profile.last_name}` : session.user.email;
  const wrap = $('#accWrap');
  if (wrap) {
    wrap.innerHTML = `
      <button class="acc" id="accBtn" aria-haspopup="true">${I.user}<span>${esc(name)}</span> ⌄</button>
      <div class="acc-menu" id="accMenu">
        <a href="hesabim.html">Kayıtlarım ve Profilim</a>
        ${isChecker ? '<a href="yoklama.html">Bilet Kontrol / Yoklama</a>' : ''}
        ${isAdmin ? '<a href="admin.html">Yönetim Paneli</a>' : ''}
        <button id="logoutBtn">Çıkış Yap</button>
      </div>`;
    $('#accBtn').addEventListener('click', (e) => { e.stopPropagation(); $('#accMenu').classList.toggle('open'); });
    document.addEventListener('click', () => $('#accMenu')?.classList.remove('open'));
    $('#logoutBtn').addEventListener('click', async () => { await sb.auth.signOut(); location.href = 'index.html'; });
  }
  return { session, profile, isAdmin: !!isAdmin, isChecker: !!isChecker };
}

export const fmtDate = (d) => d ? new Date(d).toLocaleDateString('tr-TR', { day: '2-digit', month: 'long', year: 'numeric' }) : '';
export const fmtDateTime = (d) => d ? new Date(d).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' }) : '';

/* ---------- Biletli kültür-sanat etkinlikleri (bilet.nilufer.bel.tr) ---------- */
export const dayKey = (d) => new Date(d).toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
export const fmtTime = (d) => new Date(d).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' });
export const fmtDay = (d) => new Date(d).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long', timeZone: 'Europe/Istanbul' });
const fmtShortDay = (d) => new Date(d).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', weekday: 'short', timeZone: 'Europe/Istanbul' });
const TICKET = '<svg class="i" viewBox="0 0 24 24"><path d="M3 9a3 3 0 0 0 0 6v3a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-3a3 3 0 0 0 0-6V6a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1z"/><path d="M13 5v2M13 11v2M13 17v2"/></svg>';
const PIN_I = '<svg class="i" viewBox="0 0 24 24"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/></svg>';
const CAL_I = '<svg class="i" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>';

/**
 * Biletli etkinlik kartı. `day` verilirse yalnızca o günün seans saatleri öne çıkar.
 * x: external_events satırı (sessions, details, next_at), cat: kategori ({name,color})
 */
export function eventCard(x, cat, day = null) {
  const d = x.details || {};
  const sess = x.sessions || [];
  const today = day ? sess.filter((s) => dayKey(s.at) === day) : [];
  const venues = [...new Set((today.length ? today : sess).map((s) => (s.venue || '').split(' : ')[0].trim()).filter(Boolean))];   // yalnız bina adı
  const info = [d.format, d.yas && (/^\+?\d/.test(d.yas) ? `${d.yas} yaş` : d.yas), d.sure].filter(Boolean).join(' · ');
  const others = day ? [...new Set(sess.filter((s) => dayKey(s.at) !== day).map((s) => dayKey(s.at)))] : [];
  const when = today.length
    ? `<div class="times">${today.map((s) => `<span>${fmtTime(s.at)}</span>`).join('')}</div>`
    : sess.length
      ? `<div class="meta">${CAL_I}<span>${[...new Set(sess.map((s) => dayKey(s.at)))].slice(0, 4).map((k) => fmtShortDay(k + 'T12:00:00+03:00')).join(', ')}${new Set(sess.map((s) => dayKey(s.at))).size > 4 ? '…' : ''}</span></div>
         <div class="times">${sess.filter((s) => dayKey(s.at) === dayKey(sess[0].at)).map((s) => `<span>${fmtTime(s.at)}</span>`).join('')}</div>`
      : x.next_at ? `<div class="meta">${CAL_I}<span>${fmtDay(x.next_at)}</span></div>` : `<div class="meta">${CAL_I}<span>Seans tarihleri yakında</span></div>`;
  return `<article class="wcard ev">
    <div class="wimg ${x.image_url ? 'poster' : ''}" style="${x.image_url ? `--img:${cssUrl(x.image_url)}` : `background:${esc(cat?.color || '#0092a8')}`}">
      <span class="badge" style="color:${esc(cat?.color || 'var(--primary)')}">${esc(cat?.name || 'Etkinlik')}</span></div>
    <div class="dept">Kültür-Sanat Etkinliği</div>
    <h3>${esc(x.title)}</h3>
    ${info ? `<div class="ev-info">${esc(info)}</div>` : ''}
    ${venues.length ? `<div class="meta">${PIN_I}<span>${esc(venues.join(', '))}</span></div>` : ''}
    ${when}
    ${others.length ? `<div class="seat-txt" style="margin-top:4px">Diğer günler: ${others.slice(0, 3).map((k) => fmtShortDay(k + 'T12:00:00+03:00')).join(', ')}${others.length > 3 ? '…' : ''}</div>` : ''}
    <a class="btn" href="${esc(safeHref(x.url))}" target="_blank" rel="noopener">${TICKET} ${sess.length ? 'Bilet Al' : 'Ayrıntılar'} ↗</a>
  </article>`;
}
/** Bir etkinlik "yaklaşan" mı? (gelecekte seansı ya da duyurulmuş tarihi var) */
export const isUpcoming = (x) => !!x.next_at && Date.parse(x.next_at) >= Date.now() - 3 * 3600e3;
