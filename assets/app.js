import { sb, esc, $, errMsg, toast, mountChrome, initAccount, STATUS, cssUrl, safeHref, eligibility, requirementParts, isChildEvent, profileComplete, ageOn, loadGroups, eventCard, isUpcoming, dayKey as dKey, fmtDay as fDay, fmtTime, calButton, VENUE_KINDS, registerDepts, orgBadge, deptName } from './lib.js?v=101';
import { SUPABASE_URL } from './config.js?v=101';

const PAGE = document.body.dataset.page === 'free' ? 'free' : 'home';   // home: yakında olanlar · free: tüm ücretsiz kurslar
mountChrome(PAGE === 'free' ? 'ucretsiz' : 'etkinlik');
// Ücretsiz/kayıtlı programlar sayfası: ?g=<üst kategori> ile personelin eklediği üst kategoriler de bu sayfada listelenir
const GROUP = PAGE === 'free' ? (new URLSearchParams(location.search).get('g') || 'kisa').replace(/[^a-z0-9_]/g, '') : 'kisa';
if (PAGE === 'free' && GROUP !== 'kisa') ['#grpName', '#grpDesc'].forEach((s) => { const el = $(s); if (el) for (const a of ['data-group-name', 'data-group-desc', 'data-group-title']) if (el.hasAttribute(a)) el.setAttribute(a, GROUP); });

const PIN = '<svg class="i" viewBox="0 0 24 24"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/></svg>';
const CAL = '<svg class="i" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>';
const ARROW = '<span class="arrow"><svg class="i" viewBox="0 0 24 24"><path d="M5 12h14M12 5l7 7-7 7"/></svg></span>';
const STAR = '<svg class="i" viewBox="0 0 24 24"><path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/></svg>';

let events = [], categories = [], departments = [], offices = [], venues = [], venueImages = [];
let externals = [];
let multiDept = false;        // nilufersanatatolye.com atölyeleri (köprü, kayıt kaynak sitede)
let mine = new Map();      // workshop_id -> [{dependent_id, status}]
let penalties = new Map(); // dependent_id ('' = kendisi) -> {points, ban_until}
let rules = { absence_limit: 3, free_cancel_hours: 24, ban1_points: 2, ban1_days: 30 };
let sessCache = new Map();
let children = [];
let account = { session: null, profile: null };
let current = null;

const shade = (hex) => {           // kategori rengine göre degrade
  const n = parseInt(hex.slice(1), 16), d = (v) => Math.max(0, v - 40);
  return `linear-gradient(135deg,${hex},rgb(${d(n >> 16)},${d((n >> 8) & 255)},${d(n & 255)}))`;
};
const catOf = (id) => categories.find((c) => c.id === id);
const nameKey = (s) => (s || '').toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9çğıöşü ]/g, ' ').split(/\s+/).filter((t) => t.length > 1).sort().join(' ');
const venueIdsOf = (x) => x.venue_names.map((n) => venues.find((v) => nameKey(v.name) === nameKey(n))?.id).filter(Boolean);
const extCount = (pred) => externals.filter(pred).length;

/* ---------- Ana banner: tanıtım + üst kategoriler + yönetici bannerları, 5 sn'de bir değişir ---------- */
const HERO_MS = 5000;
const wdIdx = (d) => (new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7;
let G = null;                              // üst kategori adları (Yönetim → Kategoriler)
function renderHero(banners) {
  const hero = $('#hero');
  if (!hero) return;
  const imgOf = (list) => list.filter((x) => x.image_url).map((x) => x.image_url);
  const sub = (href, name, n) => `<a class="chip" href="${href}">${esc(name)} <span class="qcount">(${n})</span></a>`;
  const slides = [];
  // 2) Üst kategoriler
  const prog = (href, tag, title, text, count, imgs, color, subs) => slides.push(`<div class="slide prog-slide" style="${imgs[0] ? `--img:${cssUrl(imgs[0])}` : ''};--c:${esc(color)}">
      <div class="ps-bg"></div>
      <div class="ps-body"><h2>${title}<span class="ptag">${tag}</span></h2><p>${text}</p>
        <div class="ps-row"><span class="pcount">${count}</span><a class="btn lg" href="${href}">Tümünü gör →</a></div>
        ${subs.length ? `<div class="subs">${subs.join('')}</div>` : ''}</div>
      ${imgs.length > 1 ? `<div class="ps-thumbs">${imgs.slice(0, 3).map((u) => `<span style="background-image:${cssUrl(u)}"></span>`).join('')}</div>` : ''}
    </div>`);
  const ev = shows(), evc = evCats().filter((c) => ev.some((x) => x.category_id === c.id));
  if (ev.length) prog('etkinlikler.html', esc(G.etkinlik.note || 'Biletli'), esc(G.etkinlik.name), esc(G.etkinlik.desc),
    `${ev.length} yaklaşan etkinlik`, imgOf(ev), '#1d4ed8', evc.map((c) => sub(`etkinlikler.html?c=${c.id}`, c.name, ev.filter((x) => x.category_id === c.id).length)));
  const kisaCats = catsOfGroup('kisa'), kisaEv = events.filter((e) => kisaCats.some((c) => c.id === e.category_id) || !catOf(e.category_id));
  const free = kisaCats.filter((c) => events.some((e) => e.category_id === c.id));
  prog('ucretsiz.html', esc(G.kisa.note || 'Ücretsiz'), esc(G.kisa.name), esc(G.kisa.desc),
    `${kisaEv.filter((e) => e.next_session).length} etkinlik kayda açık`, imgOf(kisaEv), G.kisa.color || '#0092a8',
    free.map((c) => sub(`ucretsiz.html?k=${c.id}`, c.name, events.filter((e) => e.category_id === c.id).length)));
  const paidCats = categories.filter((c) => (c.kind === 'uzun' || c.kind === 'koro') && externals.some((x) => x.category_id === c.id));
  const paid = externals.filter((x) => paidCats.some((c) => c.id === x.category_id));
  if (paid.length) prog('atolyeler.html', esc(G.uzun.note || 'Aylık ücretli'), esc(G.uzun.name), esc(G.uzun.desc),
    `${paid.length} atölye · ${paid.filter((x) => x.open_count).length} kayda açık`, imgOf(paid), '#7c3aed',
    paidCats.map((c) => sub(`atolyeler.html?b=${c.id}`, c.name, paid.filter((x) => x.category_id === c.id).length)));
  // Personelin eklediği üst kategoriler (kayıtları bu sitede)
  for (const g of G._custom.filter((x) => x.is_active)) {
    const cs = catsOfGroup(g.key), ge = events.filter((e) => cs.some((c) => c.id === e.category_id));
    if (!ge.length) continue;
    prog(`ucretsiz.html?g=${encodeURIComponent(g.key)}`, esc(g.note || 'Kayıt bu sitede'), esc(g.name), esc(g.desc), `${ge.filter((e) => e.next_session).length} etkinlik kayda açık`,
      imgOf(ge), g.color, cs.filter((c) => ge.some((e) => e.category_id === c.id)).map((c) => sub(`ucretsiz.html?g=${encodeURIComponent(g.key)}&k=${c.id}`, c.name, ge.filter((e) => e.category_id === c.id).length)));
  }
  // Müzik stüdyosu randevusu
  slides.push(`<div class="slide prog-slide" style="--c:#0f766e">
      <div class="ps-bg" style="background:linear-gradient(120deg,#0f766e,#134e4a)"></div>
      <div class="ps-body"><h2>23 Nisan Müzik Stüdyosu<span class="ptag">Randevu</span></h2>
        <p>Prova ve kayıt için boş saatleri takvimden görün, çevrimiçi randevu alın.</p>
        <div class="ps-row"><a class="btn lg" href="studyo.html">Boş saatleri gör →</a></div></div>
    </div>`);
  // 3) Yönetici bannerları
  banners.forEach((b) => {
    const tag = b.link_url ? 'a' : 'div';
    slides.push(`<${tag} class="slide" ${b.link_url ? `href="${esc(safeHref(b.link_url))}"` : ''}
      style="background-image:${cssUrl(b.image_url)}" role="img" aria-label="${esc(b.title || 'Banner')}">
      ${b.title ? `<span class="slide-title">${esc(b.title)}</span>` : ''}</${tag}>`);
  });
  hero.innerHTML = slides.join('');
  const all = [...hero.querySelectorAll('.slide')];
  all[0].classList.add('on');
  const dots = $('#heroDots');
  if (all.length < 2) return;
  dots.innerHTML = all.map((_, i) => `<button class="${i ? '' : 'on'}" data-i="${i}" aria-label="${i + 1}. görsel"></button>`).join('');
  let idx = 0, timer = null;
  const go = (n) => {
    idx = (n + all.length) % all.length;
    all.forEach((s, i) => s.classList.toggle('on', i === idx));
    dots.querySelectorAll('button').forEach((d, i) => d.classList.toggle('on', i === idx));
  };
  const start = () => { clearInterval(timer); timer = setInterval(() => go(idx + 1), HERO_MS); };
  dots.addEventListener('click', (e) => { if (e.target.dataset.i) { go(+e.target.dataset.i); start(); } });
  // Elle kaydırma: kenar okları, dokunmatik kaydırma, klavye
  hero.insertAdjacentHTML('beforeend', `<button type="button" class="hero-arrow prev" data-step="-1" aria-label="Önceki"><svg viewBox="0 0 24 24"><path d="m15 18-6-6 6-6"/></svg></button>
    <button type="button" class="hero-arrow next" data-step="1" aria-label="Sonraki"><svg viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"/></svg></button>`);
  hero.addEventListener('click', (e) => { const b = e.target.closest('[data-step]'); if (!b) return; e.preventDefault(); go(idx + +b.dataset.step); start(); });
  let x0 = null, y0 = null;
  hero.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; clearInterval(timer); }, { passive: true });
  hero.addEventListener('touchend', (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) go(idx + (dx < 0 ? 1 : -1));
    start();
  });
  hero.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { go(idx + (e.key === 'ArrowRight' ? 1 : -1)); } });
  hero.addEventListener('mouseenter', () => clearInterval(timer));
  hero.addEventListener('mouseleave', start);
  hero.addEventListener('focusin', () => clearInterval(timer));
  start();
}

/* ---------- Vitrinler (Ücretsiz Kurslar / Sanat Atölyeleri / Korolar) ---------- */
const freeCats = () => categories.filter((c) => (c.kind || 'kisa') === GROUP);
const catsOfGroup = (k) => categories.filter((c) => (c.kind || 'kisa') === k);
const evCats = () => categories.filter((c) => c.kind === 'etkinlik');
const shows = () => extOf('etkinlik').filter(isUpcoming);          // biletli kültür-sanat etkinlikleri (yaklaşan)
// Önümüzdeki SOON_DAYS gün içinde seansı olan biletli etkinlikler: [{x, day}]
function weekShows() {
  const now = Date.now(), out = [];
  for (const x of shows()) {
    const ss = (x.sessions || []).filter((s) => { const t = Date.parse(s.at); return t >= now - 3 * 3600e3 && t - now <= SOON_DAYS * DAY; });
    for (const d of new Set(ss.map((s) => dKey(s.at)))) out.push({ x, day: d, at: ss.find((s) => dKey(s.at) === d).at });
    if (!(x.sessions || []).length && x.next_at && Date.parse(x.next_at) - now <= SOON_DAYS * DAY) out.push({ x, day: dKey(x.next_at), at: x.next_at });
  }
  return out;
}
const extOf = (kind) => externals.filter((x) => categories.find((c) => c.id === x.category_id)?.kind === kind);
/* ---------- Haberler (nilufer.bel.tr kültür-sanat haberleri) ---------- */
async function renderNews() {
  const sec = $('#haberler'); if (!sec) return;
  const { data } = await sb.from('news').select('slug,title,published_on,image_url').order('published_on', { ascending: false }).order('id', { ascending: false }).limit(12);
  if (!data?.length) return;
  const d = (x) => new Date(`${x}T12:00:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
  $('#newsTrack').innerHTML = data.map((n) => `<a class="ncard" href="haber.html?s=${encodeURIComponent(n.slug)}">
    <div class="nimg" style="background-image:${cssUrl(n.image_url)}"></div>
    <div class="nbody"><time>${esc(d(n.published_on))}</time><h3>${esc(n.title)}</h3></div></a>`).join('');
  sec.style.display = '';
  const track = $('#newsTrack'), step = () => (track.querySelector('.ncard')?.getBoundingClientRect().width || 280) + 14;
  $('#nPrev').onclick = () => track.scrollBy({ left: -step(), behavior: 'smooth' });
  $('#nNext').onclick = () => track.scrollBy({ left: step(), behavior: 'smooth' });
}
if (PAGE === 'home') renderNews().catch(() => {});
/* ---------- Tesisler ---------- */
let facilityKind = new URLSearchParams(location.search).get('tesis') || '';
function renderFacilities() {
  if (!venues.length || !$('#tesisler')) return;
  $('#tesisler').style.display = '';
  // Türe göre: önce kültürevleri, sonra kütüphaneler ve yazıevleri
  const kinds = VENUE_KINDS.filter(([k]) => venues.some((v) => (v.kind || 'kulturevi') === k));
  if (!kinds.some(([k]) => k === facilityKind)) facilityKind = '';
  $('#facilityKinds').innerHTML = kinds.length > 1 ? [['', 'Tümü'], ...kinds].map(([k, t]) =>
    `<button class="chip ${k === facilityKind ? 'on' : ''}" data-fkind="${k}">${esc(t)}</button>`).join('') : '';
  const order = (v) => VENUE_KINDS.findIndex(([k]) => k === (v.kind || 'kulturevi'));
  const list = venues.filter((v) => !facilityKind || (v.kind || 'kulturevi') === facilityKind).sort((a, b) => order(a) - order(b) || a.sort - b.sort);
  $('#facilityTrack').scrollLeft = 0;
  $('#facilityTrack').innerHTML = list.map((v) => {
    const img = venueImages.find((i) => i.venue_id === v.id);
    const n = events.filter((e) => e.venue_id === v.id).length + extCount((x) => x._venues.includes(v.id));
    // telefon: ilk numara (ör. "0224 413 27 37 / 0224 413 36 34"); konum: kayıtlı harita bağlantısı yoksa adresle arama
    const ph = (v.phone || '').split(/[\/,;]| - /)[0].replace(/\D/g, '');
    const tel = ph ? (ph.startsWith('0') ? `+9${ph}` : ph.length === 10 ? `+90${ph}` : ph) : '';
    const map = (/^https?:\/\//i.test(v.map_url || '') ? v.map_url : '') || (v.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${v.name}, ${v.address}`)}` : '');
    return `<article class="fcard">
      <div class="fimg" style="background-image:${cssUrl(img?.image_url)}">${img ? '' : STAR}</div>
      <h3><a class="fcard-link" href="tesis.html?id=${v.id}">${esc(v.name)}</a></h3>
      <div class="meta faddr">${PIN}<span>${esc(v.address || 'Nilüfer')}</span></div>
      <div class="ffoot"><span class="fcount">${n ? n + ' etkinlik' : v.kind === 'kutuphane' ? 'Kütüphane / yazıevi' : 'Şu an açık etkinlik yok'}</span>
        <span class="facts">${tel ? `<a class="fact" href="tel:${tel}" aria-label="${esc(v.name)} telefon: ${esc(v.phone)}" title="Ara: ${esc(v.phone)}"><svg viewBox="0 0 24 24"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg></a>` : ''}
        ${map ? `<a class="fact" href="${esc(map)}" target="_blank" rel="noopener" aria-label="${esc(v.name)} konumu haritada aç" title="Haritada aç"><svg viewBox="0 0 24 24"><path d="M12 22s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12z"/><circle cx="12" cy="10" r="2.6"/></svg></a>` : ''}</span></div>
    </article>`;
  }).join('');
  $('#facilityKinds').onclick = (e) => { const b = e.target.closest('[data-fkind]'); if (b) { facilityKind = b.dataset.fkind; renderFacilities(); } };
  const track = $('#facilityTrack');
  const step = () => track.querySelector('.fcard')?.getBoundingClientRect().width + 14 || 300;
  $('#fPrev').onclick = () => track.scrollBy({ left: -step(), behavior: 'smooth' });
  $('#fNext').onclick = () => track.scrollBy({ left: step(), behavior: 'smooth' });
}

/* ---------- Filtreler ---------- */
function fillFilters() {
  const pool = PAGE === 'home' ? events.filter((e) => ['hafta', 'ay'].includes(bucketOf(e))) : events;
  const wk = PAGE === 'home' ? weekShows() : [];
  const used = [...freeCats().filter((c) => pool.some((e) => e.category_id === c.id)), ...evCats().filter((c) => wk.some((w) => w.x.category_id === c.id))];
  $('#fCat').innerHTML = '<option value="">Tüm kategoriler</option>' + used.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  $('#catChips').innerHTML = used.length > 1 ? [{ id: '', name: 'Tümü' }, ...used].map((c) =>
    `<button class="chip ${String(c.id) === $('#fCat').value ? 'on' : ''}" data-cat="${c.id}">${esc(c.name)}</button>`).join('') : '';
  const usedDepts = departments.filter((d) => events.some((e) => e.department_id === d.id));
  multiDept = usedDepts.length > 1;
  $('#fDept').style.display = multiDept ? '' : 'none';
  $('#fDept').innerHTML = '<option value="">Tüm müdürlükler</option>' + usedDepts.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('');
  const usedVenues = venues.filter((v) => events.some((e) => e.venue_id === v.id) || wk.some((w) => w.x._venues.includes(v.id)));
  $('#fVenue').innerHTML = '<option value="">Tüm tesisler</option>' + usedVenues.map((v) => `<option value="${v.id}">${esc(v.name)}</option>`).join('');
  $('#fVenue').style.display = usedVenues.length ? '' : 'none';
}
function fillOffices() {
  const dep = +$('#fDept').value;
  const list = offices.filter((o) => o.department_id === dep && events.some((e) => e.office_id === o.id));
  $('#fOffice').innerHTML = '<option value="">Tüm bürolar</option>' + list.map((o) => `<option value="${o.id}">${esc(o.name)}</option>`).join('');
  $('#fOffice').disabled = !dep || !list.length;
  $('#fOffice').style.display = multiDept || offices.some((o) => events.some((e) => e.office_id === o.id)) ? '' : 'none';
  if (!multiDept) {         // tek müdürlük: büro filtresi doğrudan o müdürlüğün bürolarıyla
    const l = offices.filter((o) => events.some((e) => e.office_id === o.id));
    $('#fOffice').innerHTML = '<option value="">Tüm bürolar</option>' + l.map((o) => `<option value="${o.id}">${esc(o.name)}</option>`).join('');
    $('#fOffice').disabled = !l.length;
  }
}
$('#fDept').addEventListener('change', () => { fillOffices(); render(); });
['#fCat', '#fOffice', '#fVenue'].forEach((s) => $(s).addEventListener('change', render));
$('#fQ').addEventListener('input', render);
/* Filtre paneli (tesis / müdürlük / büro) */
const fBtn = $('#fBtn'), fPanel = $('#fPanel');
fBtn?.addEventListener('click', (e) => { e.stopPropagation(); fPanel.classList.toggle('open'); fBtn.setAttribute('aria-expanded', fPanel.classList.contains('open')); });
fPanel?.addEventListener('click', (e) => e.stopPropagation());
document.addEventListener('click', () => fPanel?.classList.remove('open'));
function updateBadge() {
  const n = ['#fDept', '#fOffice', '#fVenue'].filter((s) => $(s) && $(s).value).length;
  if ($('#fBadge')) { $('#fBadge').textContent = n || ''; $('#fBadge').style.display = n ? '' : 'none'; }
  // Panelde gösterilecek seçenek yoksa düğmeyi gizle
  const any = ['#fDept', '#fOffice', '#fVenue'].some((s) => $(s) && $(s).style.display !== 'none' && $(s).options.length > 1);
  if (fBtn) fBtn.closest('.fpop').style.display = any ? '' : 'none';
}
$('#fClear').addEventListener('click', () => { $('#fQ').value = ''; $('#fCat').value = ''; $('#fDept').value = ''; $('#fVenue').value = ''; fillOffices(); render(); });
$('#catChips').addEventListener('click', (e) => {
  const c = e.target.closest('[data-cat]'); if (!c) return;
  $('#fCat').value = c.dataset.cat; render();
  if (PAGE === 'free') { const u = new URL(location.href); c.dataset.cat ? u.searchParams.set('k', c.dataset.cat) : u.searchParams.delete('k'); history.replaceState(null, '', u); }
});

/* ---------- Etkinlik kartı ---------- */
/** day: ana sayfa takviminde seçili gün (o günün saati gösterilir; gün tekrar yazılmaz) */
function card(w, day = null) {
  const left = w.capacity - w.taken, full = left <= 0;
  const pct = Math.min(100, Math.round((w.taken / w.capacity) * 100));
  const c = catOf(w.category_id) || { color: '#0092a8' };
  const my = mine.get(w.id) || [];
  const kind = w.session_count > 1 ? `${w.session_count} seanslı kurs` : w.session_count ? 'Tek seans' : '';
  const reqs = [catOf(w.category_id)?.name, kind, ...requirementParts(w)].filter(Boolean);   // kategori artık etiket; üst satırda düzenleyen birim
  // Hesabın kaydı: afişte küçük etiket (ayrıntısı Kayıtlarım sayfasında)
  const myBadge = my.some((r) => r.status === 'kayitli') ? '<span class="badge mine">✓ Kayıtlısınız</span>'
    : my.some((r) => r.status === 'yedek') ? '<span class="badge mine wait">✓ Yedek listedesiniz</span>' : '';
  const bg = w.image_url ? `background-image:${cssUrl(w.image_url)}` : c.image_url ? `background-image:${cssUrl(c.image_url)}` : `background:${shade(c.color)}`;
  const open = !!w.next_session;
  const btn = open ? `<button class="btn ${full ? 'wait' : ''}" data-reg="${w.id}">${full ? 'Yedek Listeye Yazıl' : 'Kayıt Ol'}</button>`
    : `<button class="btn" disabled>${w.session_count ? 'Kayıt dönemi bitti' : 'Tarihler yakında'}</button>`;
  // Tarih ve saat tek satırda (takvimde gün seçiliyse tarih yazılmaz); saat Kültür-Sanat kartlarındaki gibi kutucukta
  const shortDay = (iso) => new Date(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', weekday: 'short', timeZone: 'Europe/Istanbul' });
  const when = w.next_session
    ? `<div class="times when">${day ? '' : `<em>${CAL}${w.session_count > 1 && w.first_session !== w.next_session ? 'Sonraki: ' : ''}${esc(shortDay(w.next_session))}</em>`}<span>${fmtTime(w.next_session)}</span></div>`
    : `<div class="meta">${CAL}<span>${w.session_count ? 'Kayıt dönemi bitti' : 'Seans tarihleri yakında açıklanacak'}</span></div>`;
  return `<article class="wcard">
    <div class="wimg" style="${bg};background-size:cover;background-position:center">${!w.image_url && !c.image_url ? STAR : ''}
      <span class="badge ${full ? 'full' : ''}">${full ? 'Kontenjan doldu' : 'Ücretsiz'}</span>${isChildEvent(w) ? '<span class="badge kid">Çocuk etkinliği</span>' : ''}${myBadge}</div>
    <div class="dept">${esc(deptName(w.department_id) || w.department_name || '')}</div>
    <h3>${esc(w.title)}</h3>
    ${w.term_label ? `<span class="term-chip">${esc(w.term_label)}</span>` : ''}
    <div class="meta">${PIN}<span>${esc(w.place)}</span></div>
    ${when}
    ${w.description ? `<p class="muted" style="margin-top:6px;font-size:12px">${esc(w.description)}</p>` : ''}
    ${reqs.length ? `<div class="reqs">${reqs.map((r) => `<span class="req">${esc(r)}</span>`).join('')}</div>` : ''}
    <div class="seats"><b style="width:${pct}%"></b></div>
    <div class="seat-txt">${full ? 'Yedek listeye kaydolabilirsiniz' : left + ' kişilik yer kaldı'}</div>
    <div class="card-acts">${btn}${w.next_session ? calButton({ title: w.title, url: location.origin + location.pathname.replace(/[^/]*$/, '') + 'ucretsiz.html', loc: w.place || '', mins: 90,
      desc: `${w.session_count > 1 ? `${w.session_count} seanslı kurs — bu, sonraki seans.` : 'Tek seans.'} Ücretsiz; kayıt gerekli.`, slots: [w.next_session] }) : ''}</div>
  </article>`;
}

($('#etkinlikler') || $('#catSections')).addEventListener('click', (e) => {
  const d = e.target.closest('[data-day]');
  if (d) {
    const x = document.querySelector('.daybar')?.scrollLeft || 0;
    selDay = d.dataset.day; daySetByUser = true; render();
    const bar = document.querySelector('.daybar'); if (bar) bar.scrollLeft = x;
    return;
  }
  const ds = e.target.closest('[data-dayscroll]');
  if (ds) { const bar = document.querySelector('.daybar'); bar?.scrollBy({ left: +ds.dataset.dayscroll * bar.clientWidth * 0.8, behavior: 'smooth' }); return; }
  const sl = e.target.closest('[data-slide]');
  if (sl) {
    const t = $('#dayTrack'); if (!t) return;
    const w = t.querySelector('.wcard')?.getBoundingClientRect().width + 14 || 260;
    t.scrollBy({ left: +sl.dataset.slide * w, behavior: 'smooth' });
  }
});

/* ---------- Liste ---------- */
const DAY = 864e5;
const SOON_DAYS = 30;                      // ana sayfa takvimi: önümüzdeki 30 gün
let selDay = null, daySetByUser = false;   // ana sayfa: seçili gün                       // ana sayfa "Etkinlikler": yalnızca bu hafta (7 gün) olanlar
function bucketOf(e) {
  if (!e.next_session) return e.session_count ? 'bitti' : 'yakinda';
  const d = (new Date(e.next_session) - Date.now()) / DAY;
  return d <= 7 ? 'hafta' : d <= SOON_DAYS ? 'ay' : 'sonra';
}

const byDate = (a, b) => (a.next_session || '9999').localeCompare(b.next_session || '9999') || a.title.localeCompare(b.title, 'tr');
const ORDER = { hafta: 0, ay: 0, sonra: 0, yakinda: 1, bitti: 2 };

function render() {
  updateBadge?.();
  const q = $('#fQ').value.toLocaleLowerCase('tr').trim();
  const cat = +$('#fCat').value, dep = +$('#fDept').value, off = +$('#fOffice').value, ven = +$('#fVenue').value;
  document.querySelectorAll('#catChips .chip').forEach((b) => b.classList.toggle('on', b.dataset.cat === $('#fCat').value));
  const list = events.filter((e) =>
    (!cat || e.category_id === cat) && (!dep || e.department_id === dep) && (!off || e.office_id === off) && (!ven || e.venue_id === ven) &&
    (!q || `${e.title} ${e.term_label || ''} ${e.place} ${e.description || ''} ${e.department_name} ${e.office_name || ''} ${catOf(e.category_id)?.name || ''}`.toLocaleLowerCase('tr').includes(q)))
    .sort(byDate);
  let html;
  if (PAGE === 'home') {
    // Bu haftanın programı, güne göre: ücretsiz kurslar + biletli etkinlikler
    const week = list.filter((e) => ['hafta', 'ay'].includes(bucketOf(e))).map((e) => ({ day: dKey(e.next_session), at: e.next_session, html: () => card(e, dKey(e.next_session)) }));
    const wk = dep || off ? [] : weekShows().filter(({ x }) => (!cat || x.category_id === cat) && (!ven || x._venues.includes(ven)) &&
      (!q || x._search.includes(q))).map(({ x, day, at }) => ({ day, at, html: () => eventCard(x, catOf(x.category_id), day) }));
    const all = [...week, ...wk].sort((a, b) => a.at.localeCompare(b.at));
    // Önümüzdeki 30 gün üstte yatay kayan sekmeler; seçilen günün etkinlikleri yatay kayan tek sıra
    const today = dKey(new Date()), tomorrow = dKey(new Date(Date.now() + DAY));
    const days = Array.from({ length: SOON_DAYS }, (_, i) => dKey(new Date(Date.now() + i * DAY)));
    const count = (d) => all.filter((e) => e.day === d).length;
    if (!days.includes(selDay) || (!count(selDay) && !daySetByUser)) selDay = days.find((d) => count(d)) || today;
    const items = all.filter((e) => e.day === selDay);
    const tab = (d, i) => {
      const dt = new Date(d + 'T12:00:00+03:00');
      const wd = d === today ? 'Bugün' : d === tomorrow ? 'Yarın' : dt.toLocaleDateString('tr-TR', { weekday: 'short', timeZone: 'Europe/Istanbul' });
      const n = count(d), first = i === 0 || d.endsWith('-01');
      return `${first ? `<span class="dmon">${dt.toLocaleDateString('tr-TR', { month: 'short', timeZone: 'Europe/Istanbul' })}</span>` : ''}<button class="dchip ${d === selDay ? 'on' : ''} ${n ? 'has' : 'off'} ${wdIdx(d) >= 5 ? 'we' : ''}" data-day="${d}" aria-pressed="${d === selDay}"
        title="${esc(dt.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long', timeZone: 'Europe/Istanbul' }))} — ${n ? `${n} etkinlik` : 'etkinlik yok'}">
        <small>${wd}</small><b>${dt.getUTCDate()}</b><i>${n || ''}</i></button>`;
    };
    const barHtml = `<div class="daybar-wrap">
        <button class="nav-btn day-nav" data-dayscroll="-1" aria-label="Önceki günler"><svg class="i" viewBox="0 0 24 24"><path d="m15 18-6-6 6-6"/></svg></button>
        <div class="daybar" role="tablist" aria-label="Önümüzdeki 30 gün">${days.map((d, i) => tab(d, i)).join('')}</div>
        <button class="nav-btn day-nav" data-dayscroll="1" aria-label="Sonraki günler"><svg class="i" viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"/></svg></button></div>`;
    if ($('#dayBar')) { const x = document.querySelector('.daybar')?.scrollLeft || 0; $('#dayBar').innerHTML = barHtml; const b2 = document.querySelector('.daybar'); if (b2) b2.scrollLeft = x; }
    html = all.length ? `<div class="cat-section">
      <div class="day-head"><h3 class="cat-title"><i style="background:var(--primary)"></i>${fDay(selDay + 'T12:00:00+03:00')} <small>${items.length} etkinlik</small></h3>
</div>
      ${items.length ? `<div class="day-track" id="dayTrack">${items.map((e) => e.html()).join('')}</div>`
        : '<div class="empty">Bu gün için etkinlik yok; üstten başka bir gün seçin.</div>'}</div>` : '';
    if (!html) html = `<div class="empty" style="margin-top:20px">Önümüzdeki ${SOON_DAYS} gün içinde ${cat || q || dep || off || ven ? 'bu kriterlere uygun ' : ''}etkinlik bulunmuyor.
      <a href="etkinlikler.html" style="color:var(--primary);font-weight:600">Tüm etkinlikler →</a> · <a href="ucretsiz.html" style="color:var(--primary);font-weight:600">Kısa dönem atölyeler →</a></div>`;
  } else {
    html = freeCats().map((c) => {
      const items = list.filter((e) => e.category_id === c.id).sort((a, b) => ORDER[bucketOf(a)] - ORDER[bucketOf(b)] || byDate(a, b));
      if (!items.length) return '';
      return `<div class="cat-section" id="kategori-${c.id}">
        <h3 class="cat-title"><i style="background:${esc(c.color)}"></i>${esc(c.name)} <small>${items.length} etkinlik</small></h3>
        ${c.description ? `<p class="muted" style="margin:-8px 0 14px">${esc(c.description)}</p>` : ''}
        <div class="grid hcards">${items.map(card).join('')}</div></div>`;
    }).join('') || '<div class="empty" style="margin-top:20px">Aradığınız kriterlere uygun etkinlik bulunamadı.</div>';
  }
  $('#catSections').innerHTML = html;
}

async function load() {
  const [ev, cats, deps, offs, bans, acc, rl, vens, vimgs, exts, groups] = await Promise.all([
    sb.rpc('get_workshops'),
    sb.from('categories').select('*').eq('is_active', true).order('sort').order('name'),
    sb.from('departments').select('*').order('sort').order('name'),
    sb.from('offices').select('*').order('sort').order('name'),
    sb.from('banners').select('*').eq('is_active', true).order('sort').order('id'),
    initAccount(),
    sb.from('rules').select('*').maybeSingle(),
    sb.from('venues').select('id,name,address,phone,map_url,sort,kind').eq('is_active', true).order('sort').order('name'),
    sb.from('venue_images').select('venue_id,image_url,sort').order('sort').order('id'),
    sb.from('external_events').select('id,title,url,image_url,summary,category_id,department_id,groups,venue_names,min_fee,max_fee,open_count,sessions,next_at,details')
      .is('removed_at', null).eq('is_visible', true).order('title'),
    loadGroups(),
  ]);
  G = groups;
  venues = vens.data || []; venueImages = vimgs.data || [];
  externals = (exts.data || []).map((x) => ({ ...x,      // tablo yoksa ya da hata varsa sessizce atlanır
    _venues: venueIdsOf(x),
    _search: `${x.title} ${x.summary || ''} ${x.venue_names.join(' ')} ${x.groups.map((g) => g.teacher).join(' ')} ${Object.values(x.details || {}).join(' ')}`.toLocaleLowerCase('tr'),
  }));
  externals.sort((a, b) => (b.open_count > 0) - (a.open_count > 0) || a.title.localeCompare(b.title, 'tr'));
  if (rl.data) rules = rl.data;
  document.querySelectorAll('.rule-abs').forEach((x) => (x.textContent = rules.absence_limit));
  document.querySelectorAll('.rule-free').forEach((x) => (x.textContent = rules.free_cancel_hours));
  account = acc;
  const err = ev.error || cats.error;
  if (err) { $('#catSections').innerHTML = `<div class="empty">Etkinlikler yüklenemedi: ${esc(errMsg(err))}</div>`; return false; }
  events = ev.data || []; categories = cats.data || []; departments = deps.data || []; offices = offs.data || []; registerDepts(departments);
  if (account.session) {
    const [{ data: regs }, { data: kids }, { data: pens }] = await Promise.all([
      sb.from('registrations').select('workshop_id,dependent_id,status').neq('status', 'iptal'),
      sb.from('dependents').select('*').order('birth_date', { ascending: false }),
      sb.rpc('my_penalties'),
    ]);
    mine = groupRegs(regs); children = kids || [];
    penalties = new Map((pens || []).map((x) => [String(x.dependent_id ?? ''), x]));
  }
  return bans.data || [];
}

async function refresh() {         // kayıt sonrası sadece listeyi tazele
  const [{ data }, { data: regs }] = await Promise.all([
    sb.rpc('get_workshops'),
    sb.from('registrations').select('workshop_id,dependent_id,status').neq('status', 'iptal'),
  ]);
  events = data || events; mine = groupRegs(regs);
  render();
}

function groupRegs(regs) {
  const m = new Map();
  (regs || []).forEach((r) => { if (!m.has(r.workshop_id)) m.set(r.workshop_id, []); m.get(r.workshop_id).push(r); });
  return m;
}

const fmtDay = (iso) => new Date(iso).toLocaleDateString('tr-TR', { day: '2-digit', month: 'long', year: 'numeric', weekday: 'long' });
const fmtHM = (iso) => new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });

/* ---------- Kayıt akışı ---------- */
const ov = $('#overlay');
function openModal(w) {
  current = w;
  const p = account.profile;
  const taken = mine.get(w.id) || [];
  const people = [
    { id: '', name: `${p.first_name} ${p.last_name}`, tag: 'Kendim', ...p },
    ...children.map((c) => ({ ...c, id: String(c.id), name: `${c.first_name} ${c.last_name}`, tag: `Çocuğum · ${ageOn(c.birth_date)} yaş` })),
  ].map((x) => {
    const reg = taken.find((r) => String(r.dependent_id ?? '') === x.id);
    const ban = penalties.get(x.id)?.ban_until;
    const why = reg ? null : eligibility(w, x) || (ban ? `Uyarı puanları nedeniyle ${new Date(ban).toLocaleDateString('tr-TR')} tarihine kadar yeni kayıt yapamaz.` : null);
    return { ...x, why, reg };
  });
  if (!$('#mOrg')) $('#mTitle').insertAdjacentHTML('beforebegin', '<div id="mOrg"></div>');
  $('#mOrg').innerHTML = orgBadge(w.department_id, 'inline');
  $('#mSub').textContent = `${w.title}${w.term_label ? ' — ' + w.term_label : ''} · ${w.place} · ${w.schedule}`;
  const ok = people.filter((x) => !x.why && !x.reg);
  $('#mPeople').innerHTML = people.map((x) => `
    <label class="person ${x.why ? 'off' : ''} ${x.reg ? 'off done' : ''}">
      <input type="radio" name="who" value="${esc(x.id)}" ${x.why || x.reg ? 'disabled' : ''} ${ok.length === 1 && ok[0] === x ? 'checked' : ''}>
      <span><b>${esc(x.name)}</b> <span class="muted">(${esc(x.tag)})</span>
      <small>${x.reg ? (x.reg.status === 'yedek' ? '✓ Zaten yedek listede' : '✓ Zaten kayıtlı') : x.why ? '✕ ' + esc(x.why) : 'Şartları karşılıyor'}</small></span>
    </label>`).join('') +
    (isChildEvent(w) && !children.length ? '<div class="info">Bu bir çocuk etkinliği. Çocuğunuzu kaydetmek için önce <a href="hesabim.html#cocuklarim" style="font-weight:600;color:var(--primary)">Hesabım → Çocuklarım</a> bölümünden ekleyin.</div>' : '');
  $('#mContact').innerHTML = `İletişim: <b>${esc(p.phone)}</b> · ${esc(account.session.user.email)}`;
  $('#mWait').style.display = w.taken >= w.capacity ? '' : 'none';
  $('#confirmBtn').disabled = !ok.length;
  // Seanslar ve onay metni
  const multi = w.session_count > 1;
  $('#mConsent').checked = false;
  $('#mConsentText').innerHTML = multi
    ? `Yukarıdaki <b>${w.session_count} seansın</b> tarihlerini gördüm. <b>${rules.absence_limit} seansa katılmazsam</b> kaydın iptal edileceğini ve yerin yedek listeye verileceğini kabul ediyorum.`
    : `Etkinlik tarihini gördüm. Katılamayacaksam <b>en geç ${rules.free_cancel_hours} saat önce</b> iptal edeceğim; habersiz gelmezsem <b>uyarı puanı</b> alacağımı ve puanım biriktiğinde bir süre yeni kayıt yapamayacağımı biliyorum.`;
  $('#mSessions').innerHTML = '<span class="muted">Yükleniyor…</span>';
  loadSessions(w.id).then((list) => {
    if (current !== w) return;
    const now = new Date();
    $('#mSessions').innerHTML = list.map((x, i) => `<div class="sess ${new Date(x.starts_at) < now ? 'past' : ''}"><span>${i + 1}.</span><b>${fmtDay(x.starts_at)}</b><span>${fmtHM(x.starts_at)}–${fmtHM(x.ends_at)}</span></div>`).join('')
      || '<span class="muted">Seans bulunamadı.</span>';
  });
  $('#note').value = '';
  $('#mErr').classList.remove('show');
  $('#formView').style.display = '';
  $('#successView').style.display = 'none';
  ov.classList.add('open');
  document.body.style.overflow = 'hidden';
}
function closeModal() { ov.classList.remove('open'); document.body.style.overflow = ''; }
ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-close]')) closeModal(); });
document.addEventListener('keydown', (e) => e.key === 'Escape' && closeModal());

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-reg]');
  if (!b) return;
  const w = events.find((x) => x.id === Number(b.dataset.reg));
  if (!account.session) {
    sessionStorage.setItem('pendingWorkshop', String(w.id));
    location.href = 'giris.html?next=' + encodeURIComponent(PAGE === 'free' ? 'ucretsiz.html' + location.search : 'index.html#etkinlikler');
    return;
  }
  const p = account.profile;
  if (!profileComplete(p)) {
    toast('Kayıt olmadan önce profil bilgilerinizi (doğum tarihi, cinsiyet, eğitim durumu) tamamlayın.', 'err');
    setTimeout(() => (location.href = 'hesabim.html'), 1200);
    return;
  }
  openModal(w);
});

async function loadSessions(wid) {
  if (!sessCache.has(wid)) {
    const { data } = await sb.from('sessions').select('starts_at,ends_at').eq('workshop_id', wid).order('starts_at');
    sessCache.set(wid, data || []);
  }
  return sessCache.get(wid);
}

$('#confirmBtn').addEventListener('click', async () => {
  const btn = $('#confirmBtn');
  if (!$('#mConsent').checked) { const m = $('#mErr'); m.textContent = 'Kayıt için seans tarihlerini ve devam kurallarını onaylamanız gerekir.'; m.classList.add('show'); return; }
  const sel = document.querySelector('input[name=who]:checked');
  if (!sel) { const m = $('#mErr'); m.textContent = 'Lütfen kaydedilecek kişiyi seçin.'; m.classList.add('show'); return; }
  const depId = sel.value ? +sel.value : null;
  const who = sel.closest('.person').querySelector('b').textContent;
  btn.disabled = true; btn.textContent = 'Kaydediliyor…';
  const { data: st, error } = await sb.rpc('register', { p_workshop_id: current.id, p_note: $('#note').value.trim() || null, p_dependent_id: depId, p_accept: true });
  btn.disabled = false; btn.textContent = 'Kaydı Tamamla';
  if (error) { const m = $('#mErr'); m.textContent = errMsg(error); m.classList.add('show'); return; }
  $('#okTitle').textContent = st === 'yedek' ? 'Yedek listeye alındınız' : 'Kaydınız alındı!';
  $('#okText').textContent = st === 'yedek'
    ? `${who}, “${current.title}${current.term_label ? ' — ' + current.term_label : ''}” için yedek listeye alındı. Yer açılırsa otomatik olarak asıl listeye geçecek.`
    : `${who}, “${current.title}${current.term_label ? ' — ' + current.term_label : ''}” etkinliğine kaydedildi. İlk gün kimlik belgesiyle gelmeyi unutmayın.`;
  $('#formView').style.display = 'none';
  $('#successView').style.display = '';
  refresh();
});

/* ---------- Başlat ---------- */
const banners = await load();
if (banners !== false) {
  renderHero(banners); renderFacilities(); fillFilters(); fillOffices();
  const sp = new URLSearchParams(location.search), qv = sp.get('tesis'), kv = sp.get('k');
  if (qv && venues.some((v) => v.id === +qv)) $('#fVenue').value = qv;
  if (kv && [...$('#fCat').options].some((o) => o.value === kv)) $('#fCat').value = kv;
  render();
  if (qv && PAGE === 'home') $('#etkinlikler').scrollIntoView();
  const pending = sessionStorage.getItem('pendingWorkshop');
  if (pending && account.session) {
    sessionStorage.removeItem('pendingWorkshop');
    document.querySelector(`[data-reg="${+pending}"]`)?.click();
  }
}

/* ---------- Takvime abone ol (Google / Apple / Outlook) ---------- */
// Abonelik adresi supabase/functions/takvim: iCalendar akışı; takvim uygulaması düzenli olarak yeniler.
(function calendarSubscribe() {
  const box = $('#calSub'); if (!box) return;
  const NAMES = { '': 'Nilüfer Kültür-Sanat', etkinlik: 'Nilüfer Kültür-Sanat Etkinlikleri', atolye: 'Nilüfer Ücretsiz Atölyeler' };
  const set = (tur) => {
    const https = `${SUPABASE_URL}/functions/v1/takvim${tur ? `?tur=${tur}` : ''}`, webcal = https.replace(/^https:/, 'webcal:');
    $('#calGoogle').href = `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}`;
    $('#calApple').href = webcal;
    $('#calOutlook').href = `https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(https)}&name=${encodeURIComponent(NAMES[tur])}`;
    $('#calCopy').dataset.url = https;
    box.querySelectorAll('[data-tur]').forEach((b) => { const on = b.dataset.tur === tur; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
  };
  $('#calSubTur').addEventListener('click', (e) => { const b = e.target.closest('[data-tur]'); if (b) set(b.dataset.tur); });
  $('#calCopy').addEventListener('click', async () => {
    const u = $('#calCopy').dataset.url;
    try { await navigator.clipboard.writeText(u); toast('Takvim bağlantısı kopyalandı. Takvim uygulamanızda “URL ile takvim ekle / abone ol” bölümüne yapıştırın.'); }
    catch { window.prompt('Takvim bağlantısı:', u); }
  });
  set('');
  // "Takviminize ekleyin" düğmesi küçük bir pencere açar
  const btn = $('#calSubBtn');
  const open = (on) => { box.hidden = !on; btn.setAttribute('aria-expanded', String(on)); btn.classList.toggle('on', on); };
  btn?.addEventListener('click', (e) => { e.stopPropagation(); open(box.hidden); });
  document.addEventListener('click', (e) => { if (!box.hidden && !e.target.closest('#calSub,#calSubBtn')) open(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !box.hidden) { open(false); btn.focus(); } });
  box.addEventListener('click', (e) => { if (e.target.closest('.cal-btn[href]')) setTimeout(() => open(false), 100); });
})();

/* ---------- Sıkça sorulan sorular: ilk 5 soru, kalanı "Tüm soruları göster" ile ---------- */
(function faqMore() {
  const box = $('#faq'), btn = $('#faqMore'); if (!box || !btn) return;
  const n = box.querySelectorAll('details').length;
  if (n <= 5) { btn.remove(); return; }
  const set = (all) => { box.classList.toggle('all', all); btn.setAttribute('aria-expanded', String(all)); btn.textContent = all ? 'Daha az göster ↑' : `Tüm soruları göster (${n}) ↓`; };
  btn.addEventListener('click', () => set(!box.classList.contains('all')));
  set(false);
})();

/* ---------- Kademeli kaydırma: açılış → Etkinlik Takvimi → Tesisler → Nasıl kayıt olurum ---------- */
// Her kaydırma bir sonraki bölümün başlığı üst menünün hemen altına gelince durur; son duraktan sonrası serbest.
// Bir bölüm ekrandan uzunsa içinde normal kaydırılır, sonraki bölüm bir ekran yakına gelince yine o başlıkta durur.
(function stepScroll() {
  const IDS = ['etkinlikler', 'haberler', 'tesisler', 'nasil'];
  if (!$('#etkinlikler')) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hh = () => document.querySelector('header')?.offsetHeight || 0;
  const stops = () => [0, ...IDS.map((id) => document.getElementById(id))
    .filter((el) => el && el.offsetParent !== null && el.getClientRects().length)
    .map((el) => Math.max(0, Math.round(el.getBoundingClientRect().top + scrollY - hh() - 12)))]
    .filter((v, i, a) => a.indexOf(v) === i).sort((x, y) => x - y);
  document.documentElement.style.setProperty('--snap-top', `${hh() + 12}px`);
  let busy = false, quiet = 0;
  const go = (y) => {
    busy = true; scrollTo({ top: y, behavior: reduce ? 'auto' : 'smooth' });
    clearTimeout(quiet); quiet = setTimeout(() => (busy = false), 750);
  };
  /** Gidilecek durak: aşağı/yukarı yöndeki ilk durak, bir ekran yükseklikten yakınsa */
  const next = (dir) => {
    const st = stops(), y = scrollY, room = innerHeight - hh();
    const last = st[st.length - 1];
    if (dir > 0) {
      if (y >= last - 4) return null;                       // son duraktan sonrası serbest
      const n = st.find((v) => v > y + 4);
      return n != null && n - y <= room + 4 ? n : null;
    }
    if (y > last + room) return null;                       // son durağın çok altında: serbest
    const pv = [...st].reverse().find((v) => v < y - 4);
    return pv != null && y - pv <= room + 4 ? pv : null;
  };
  const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable;
  const blocked = () => document.body.classList.contains('nav-open') || document.querySelector('.overlay.open, .cal-pop.open, #calSub:not([hidden])');
  addEventListener('wheel', (e) => {
    if (e.ctrlKey || Math.abs(e.deltaY) < Math.abs(e.deltaX) || blocked()) return;
    if (e.target.closest?.('#dayBar, .facility-track, .news-track, .hsteps')) { if (Math.abs(e.deltaX) > 0) return; }
    if (busy) {   // dokunmatik yüzeyin süren kaydırması (ivme) bitene kadar sayfa durakta kalsın
      e.preventDefault(); clearTimeout(quiet); quiet = setTimeout(() => (busy = false), 250); return;
    }
    const t = next(Math.sign(e.deltaY));
    if (t != null) { e.preventDefault(); go(t); }
  }, { passive: false });
  // Dokunmatik: küçük ya da güçlü her parmak kaydırması tek bir durak ilerler (bölümler arası tek kaydırma)
  let ty = 0, tx = 0, decided = null;
  addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { decided = false; return; }
    ty = e.touches[0].clientY; tx = e.touches[0].clientX; decided = null;
  }, { passive: true });
  addEventListener('touchmove', (e) => {
    if (busy) { e.preventDefault(); return; }
    if (decided === false || e.touches.length !== 1) return;
    if (decided === null) {
      const dy = ty - e.touches[0].clientY, dx = tx - e.touches[0].clientX;
      if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return;
      // yatay kaydırma (banner, gün şeridi, tesisler) ya da açık menü/pencere: normal davranış
      if (Math.abs(dx) > Math.abs(dy) || blocked()) { decided = false; return; }
      const t = next(Math.sign(dy));
      decided = t == null ? false : t;
    }
    if (typeof decided === 'number') e.preventDefault();
  }, { passive: false });
  addEventListener('touchend', () => { if (typeof decided === 'number') go(decided); decided = null; }, { passive: true });
  addEventListener('touchcancel', () => { decided = null; }, { passive: true });
  addEventListener('keydown', (e) => {
    if (typing() || blocked() || e.altKey || e.ctrlKey || e.metaKey) return;
    const dir = ['PageDown', 'ArrowDown'].includes(e.key) || (e.key === ' ' && !e.shiftKey) ? 1
      : ['PageUp', 'ArrowUp'].includes(e.key) || (e.key === ' ' && e.shiftKey) ? -1 : 0;
    if (!dir) return;
    const t = next(dir);
    if (t != null) { e.preventDefault(); go(t); }
  });
})();
