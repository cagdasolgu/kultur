// Ücretli Atölye ve Kurslar: alt kategoriler (Enstrüman, Dans, Güzel Sanatlar, Drama, Korolar).
// Veriler nilufersanatatolye.com'dan günde iki kez çekilir (external_events); kayıt kaynak sitede yapılır.
import { sb, esc, $, errMsg, mountChrome, initAccount, cssUrl, safeHref } from './lib.js?v=103';

const PAID = ['uzun', 'koro'];            // koro: ayrı başvuru süreci, farklı kart
mountChrome('ucretli');
initAccount();

const PIN = '<svg class="i" viewBox="0 0 24 24"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/></svg>';
const CAL = '<svg class="i" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>';
const USERS = '<svg class="i" viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/></svg>';
const EXT = '<svg class="i" viewBox="0 0 24 24"><path d="M14 3h7v7M10 14 21 3M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/></svg>';
const STAR = '<svg class="i" viewBox="0 0 24 24"><path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/></svg>';
const tl = (n) => Number(n).toLocaleString('tr-TR') + '₺';
const lower = (s) => (s || '').toLocaleLowerCase('tr');

/* ---------- Seans etiketlerinden yaş grubu ve gün çıkarımı ---------- */
export const AGE_GROUPS = [
  { key: 'okuloncesi', label: 'Okul öncesi (3–6)', min: 0, max: 6 },
  { key: 'cocuk', label: 'Çocuk (7–12)', min: 7, max: 12 },
  { key: 'genc', label: 'Genç (13–17)', min: 13, max: 17 },
  { key: 'yetiskin', label: 'Yetişkin (18+)', min: 18, max: 120 },
];
const DAYS = [
  ['pazartesi', 'Pazartesi', /pazartesi/], ['sali', 'Salı', /salı|sali\b/], ['carsamba', 'Çarşamba', /çarşamba|carsamba/],
  ['persembe', 'Perşembe', /perşembe|persembe/], ['cuma', 'Cuma', /cuma(?!rtesi)/], ['cumartesi', 'Cumartesi', /cumartesi/],
  ['pazar', 'Pazar', /pazar(?!tesi)/],
];
export function agesOf(text) {
  const t = lower(text), out = new Set();
  const add = (a, b) => AGE_GROUPS.forEach((g) => { if (a <= g.max && b >= g.min) out.add(g.key); });
  for (const m of t.matchAll(/(\d{1,2})\s*[-–]\s*(\d{1,2})\s*yaş/g)) add(+m[1], +m[2]);
  for (const m of t.matchAll(/(\d{1,2})\s*yaş\s*(?:ve\s*)?(?:üstü|üzeri|\+)/g)) add(+m[1], 120);
  if (/yetişkin|büyükler/.test(t)) out.add('yetiskin');
  if (/\bgenç/.test(t)) out.add('genc');
  if (/okul öncesi|anaokul/.test(t)) out.add('okuloncesi');
  return out;
}
const daysOf = (text) => new Set(DAYS.filter(([, , re]) => re.test(lower(text))).map(([k]) => k));

/* ---------- Veri ---------- */
let cats = [], items = [];
const params = new URLSearchParams(location.search);

async function load() {
  const [c, x] = await Promise.all([
    sb.from('categories').select('id,name,color,description,image_url,sort,kind').eq('is_active', true).in('kind', PAID).order('sort').order('name'),
    sb.from('external_events').select('id,title,url,image_url,summary,category_id,groups,venue_names,min_fee,max_fee,open_count')
      .is('removed_at', null).eq('is_visible', true).order('title'),
  ]);
  const err = c.error || x.error;
  if (err) { $('#list').innerHTML = `<div class="empty">Yüklenemedi: ${esc(errMsg(err))}</div>`; return; }
  cats = (c.data || []).filter((k) => PAID.includes(k.kind) && k.is_active !== false);
  const ids = new Set(cats.map((k) => k.id));
  items = (x.data || []).filter((e) => ids.has(e.category_id)).map((e) => {
    const labels = e.groups.flatMap((g) => g.sessions.map((s) => s.label));
    const openLabels = e.groups.filter((g) => !g.full).flatMap((g) => g.sessions.map((s) => s.label));
    const ageText = `${labels.join(' ')} ${e.summary || ''}`;
    return {
      ...e, labels, openLabels,
      ages: agesOf(ageText), days: daysOf(labels.join(' ')),
      teachers: [...new Set(e.groups.map((g) => g.teacher).filter(Boolean))],
      _q: lower(`${e.title} ${e.summary || ''} ${e.venue_names.join(' ')} ${e.groups.map((g) => g.teacher).join(' ')}`),
    };
  });
  // Açık olanlar önce
  items.sort((a, b) => (b.open_count > 0) - (a.open_count > 0) || a.title.localeCompare(b.title, 'tr'));
  setupFilters();
}

/* ---------- Sanat Atölyeleri ---------- */
let branch = 0;
function setupFilters() {
  const bp = params.get('b');
  const want = bp === 'koro' ? cats.find((c) => c.kind === 'koro')?.id : +bp;
  branch = cats.some((c) => c.id === want) ? want : 0;
  const venues = [...new Set(items.flatMap((i) => i.venue_names))].sort((a, b) => a.localeCompare(b, 'tr'));
  $('#fAge').innerHTML = '<option value="">Tüm yaş grupları</option>' + AGE_GROUPS.map((g) => `<option value="${g.key}">${g.label}</option>`).join('');
  $('#fVenue').innerHTML = '<option value="">Tüm tesisler</option>' + venues.map((v) => `<option>${esc(v)}</option>`).join('');
  $('#fDay').innerHTML = '<option value="">Tüm günler</option>' + DAYS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('');
  ['#fAge', '#fVenue', '#fDay', '#fOpen'].forEach((s) => $(s).addEventListener('change', render));
  $('#fQ').addEventListener('input', render);
  $('#fClear').addEventListener('click', () => {
    $('#fQ').value = ''; $('#fAge').value = ''; $('#fVenue').value = ''; $('#fDay').value = ''; $('#fOpen').checked = false; render();
  });
  $('#branches').addEventListener('click', (e) => {
    const b = e.target.closest('[data-b]'); if (!b) return;
    branch = +b.dataset.b;
    const u = new URL(location.href); branch ? u.searchParams.set('b', branch) : u.searchParams.delete('b');
    history.replaceState(null, '', u);
    render();
  });
  render();
}

function filtered() {
  const q = lower($('#fQ').value).trim(), age = $('#fAge').value, ven = $('#fVenue').value, day = $('#fDay').value, open = $('#fOpen').checked;
  return items.filter((i) => (!q || i._q.includes(q)) && (!age || i.ages.has(age)) && (!ven || i.venue_names.includes(ven)) &&
    (!day || i.days.has(day)) && (!open || i.open_count > 0));
}

function render() {
  const list = filtered();
  $('#branches').innerHTML = [{ id: 0, name: 'Tümü' }, ...cats].map((c) => {
    const n = c.id ? list.filter((i) => i.category_id === c.id).length : list.length;
    if (c.id && !items.some((i) => i.category_id === c.id)) return '';
    return `<button class="chip ${branch === c.id ? 'on' : ''}" data-b="${c.id}">${esc(c.name)} <span class="qcount">(${n})</span></button>`;
  }).join('');
  const shown = cats.filter((c) => !branch || c.id === branch);
  const html = shown.map((c) => {
    const xs = list.filter((i) => i.category_id === c.id);
    if (!xs.length) return '';
    const koro = c.kind === 'koro';
    return `<div class="cat-section" id="kategori-${c.id}"><h3 class="cat-title"><i style="background:${esc(c.color)}"></i>${esc(c.name)} <small>${xs.length} ${koro ? 'koro' : 'atölye'}</small></h3>
      ${c.description ? `<p class="muted" style="margin:-8px 0 14px">${esc(c.description)}</p>` : ''}
      ${koro ? `<div class="koro-list hcards">${xs.map(koroCard).join('')}</div>` : `<div class="grid hcards">${xs.map(card).join('')}</div>`}</div>`;
  }).join('');
  $('#list').innerHTML = html || '<div class="empty" style="margin-top:20px">Bu kriterlere uygun atölye bulunamadı.</div>';
}

function feeText(i) {
  if (i.min_fee == null) return '';
  return i.min_fee === i.max_fee ? `Aylık ${tl(i.min_fee)}` : `Aylık ${tl(i.min_fee)}–${tl(i.max_fee)}`;
}
const ageChips = (i) => AGE_GROUPS.filter((g) => i.ages.has(g.key)).map((g) => `<span class="req">${g.label.split(' (')[0]}</span>`).join('');
const dayText = (i) => DAYS.filter(([k]) => i.days.has(k)).map(([, l]) => l).join(', ');

function card(i) {
  const c = cats.find((k) => k.id === i.category_id) || { color: '#0092a8', name: '' };
  const open = i.open_count > 0;
  const bg = i.image_url ? `background-image:${cssUrl(i.image_url)}` : `background:${c.color}`;
  return `<article class="wcard ext">
    <div class="wimg" style="${bg};background-size:cover;background-position:center">${i.image_url ? '' : STAR}
      <span class="badge ${open ? 'paid' : 'full'}">${open ? (feeText(i) || 'Ücretli') : 'Tüm gruplar dolu'}</span></div>
    <div class="dept">${esc(c.name)}</div>
    <h3>${esc(i.title)}</h3>
    ${i.ages.size ? `<div class="reqs" style="margin-top:0">${ageChips(i)}</div>` : ''}
    ${i.venue_names.length ? `<div class="meta">${PIN}<span>${esc(i.venue_names.join(', '))}</span></div>` : ''}
    ${i.days.size ? `<div class="meta">${CAL}<span>${esc(dayText(i))}</span></div>` : ''}
    <div class="meta">${USERS}<span>${i.groups.length ? `${i.groups.length} grup · ${open ? `<b style="color:var(--text)">${i.open_count} grup kayda açık</b>` : 'kontenjanlar dolu'}` : 'Gruplar yakında açıklanacak'}</span></div>
    <button class="btn" data-open="${i.id}">Gruplar ve saatler</button>
  </article>`;
}

/* ---------- Korolar (ayrı başvuru süreci) ---------- */
function koroCard(i) {
  const open = i.open_count > 0;
  const venue = i.venue_names.join(', ');
  return `<article class="koro">
    <div class="koro-img" style="${i.image_url ? `background-image:${cssUrl(i.image_url)}` : 'background:#9333ea'}">${i.image_url ? '' : STAR}</div>
    <div class="koro-body">
      <span class="status ${open ? 'kayitli' : 'iptal'}">${open ? 'Başvuruya açık' : 'Şu an başvuru alınmıyor'}</span>
      <h3>${esc(i.title)}</h3>
      ${i.ages.size ? `<div class="reqs">${ageChips(i)}</div>` : ''}
      ${venue ? `<div class="meta">${PIN}<span>${esc(venue)}</span></div>` : ''}
      ${i.teachers.length ? `<div class="meta">${USERS}<span>Şef / eğitmen: ${esc(i.teachers.join(', '))}</span></div>` : ''}
      ${i.labels.length ? `<div class="meta">${CAL}<span>${i.labels.map(esc).join('<br>')}</span></div>` : ''}
      ${i.summary ? `<p class="muted" style="margin-top:8px;font-size:13px">${esc(i.summary)}</p>` : ''}
      ${i.min_fee != null ? `<p class="muted" style="font-size:12px;margin-top:6px">Aidat: ${esc(feeText(i))}</p>` : ''}
      <div class="koro-actions">
        <a class="btn" href="${esc(safeHref(i.url))}" target="_blank" rel="noopener">Başvuru koşulları ve kayıt ${EXT}</a>
      </div>
    </div></article>`;
}

/* ---------- Ayrıntı penceresi ---------- */
const overlay = $('#overlay');
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-open]');
  if (b) return openDetail(items.find((i) => i.id === +b.dataset.open));
  if (e.target === overlay || e.target.closest('[data-close]')) overlay.classList.remove('open');
});
document.addEventListener('keydown', (e) => e.key === 'Escape' && overlay.classList.remove('open'));

function openDetail(i) {
  if (!i) return;
  $('#dTitle').textContent = i.title;
  $('#dSub').textContent = [feeText(i), i.venue_names.join(', ')].filter(Boolean).join(' · ');
  $('#dSummary').textContent = i.summary || '';
  $('#dGroups').innerHTML = i.groups.length ? i.groups.map((g) => `
    <div class="grp ${g.full ? 'is-full' : ''}">
      <div class="grp-head"><b>${esc(g.venue || 'Mekan belirtilmemiş')}</b>${g.teacher ? ` <span class="muted">· ${esc(g.teacher)}</span>` : ''}
        <span class="status ${g.full ? 'iptal' : 'kayitli'}">${g.full ? 'Dolu' : 'Kayda açık'}</span></div>
      ${g.sessions.length ? `<ul>${g.sessions.map((s) => `<li><span>${esc(s.label)}</span>${s.fee != null ? `<b>${tl(s.fee)}/ay</b>` : ''}</li>`).join('')}</ul>`
        : '<p class="muted" style="font-size:12px;margin-top:4px">Bu grubun tüm seansları dolu.</p>'}
    </div>`).join('') : '<p class="muted">Gruplar henüz açıklanmadı.</p>';
  const a = $('#dGo');
  a.href = safeHref(i.url);
  a.innerHTML = `${i.open_count ? 'Kayıt için Nilüfer Sanat\'a git' : 'Kaynak sayfayı aç'} ${EXT}`;
  overlay.classList.add('open');
}

load();
