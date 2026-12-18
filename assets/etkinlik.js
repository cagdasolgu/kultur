// Kültür-sanat etkinlikleri (sinema, tiyatro, konser, Pancar Deposu) — bilet.nilufer.bel.tr'den günde üç kez çekilir.
import { sb, esc, $, errMsg, mountChrome, initAccount, eventCard, isUpcoming, dayKey, fmtDay, registerDepts } from './lib.js?v=103';

mountChrome('etkinlik');
initAccount();

let cats = [], items = [], cat = 0;
const params = new URLSearchParams(location.search);
const DAY = 864e5;

async function load() {
  const [c, x, dp] = await Promise.all([
    sb.from('categories').select('id,name,color,description,sort,kind,is_active').eq('is_active', true).eq('kind', 'etkinlik').order('sort').order('name'),
    sb.from('external_events').select('id,title,url,image_url,summary,category_id,department_id,venue_names,sessions,next_at,details')
      .is('removed_at', null).eq('is_visible', true).order('next_at', { nullsFirst: false }),
    sb.from('departments').select('id,name,logo_url'),
  ]);
  registerDepts(dp.data);
  const err = c.error || x.error;
  if (err) { $('#list').innerHTML = `<div class="empty">Yüklenemedi: ${esc(errMsg(err))}</div>`; return; }
  cats = (c.data || []).filter((k) => k.kind === 'etkinlik');
  const ids = new Set(cats.map((k) => k.id));
  // Geçmiş tarihli etkinlikler gösterilmez; tarihi henüz açıklanmayanlar en sonda
  items = (x.data || []).filter((e) => ids.has(e.category_id) && (isUpcoming(e) || !e.next_at)).map((e) => ({
    ...e, _q: `${e.title} ${e.summary || ''} ${Object.values(e.details || {}).join(' ')} ${(e.sessions || []).map((s) => s.venue).join(' ')}`.toLocaleLowerCase('tr'),
  }));
  const want = +params.get('c');
  cat = cats.some((k) => k.id === want) ? want : 0;
  const venues = [...new Set(items.flatMap((i) => (i.sessions || []).map((s) => s.venue.split(' : ')[0])).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'tr'));
  $('#fVenue').innerHTML = '<option value="">Tüm mekanlar</option>' + venues.map((v) => `<option>${esc(v)}</option>`).join('');
  render();
}

function render() {
  const q = $('#fQ').value.toLocaleLowerCase('tr').trim(), ven = $('#fVenue').value, per = $('#fWhen').value;
  const limit = per === 'bugun' ? 1 : per === 'hafta' ? 7 : per === 'ay' ? 31 : 0;
  const today = dayKey(new Date());
  const inPeriod = (iso) => !limit || (per === 'bugun' ? dayKey(iso) === today : Date.parse(iso) - Date.now() <= limit * DAY);
  const base = items.filter((i) => (!q || i._q.includes(q)) && (!ven || (i.sessions || []).some((s) => s.venue.startsWith(ven))));
  $('#chips').innerHTML = [{ id: 0, name: 'Tümü' }, ...cats].map((c) => {
    const n = base.filter((i) => !c.id || i.category_id === c.id).length;
    return `<button class="chip ${cat === c.id ? 'on' : ''}" data-c="${c.id}">${esc(c.name)} <span class="qcount">(${n})</span></button>`;
  }).join('');
  const list = base.filter((i) => !cat || i.category_id === cat);
  const catOf = (id) => cats.find((k) => k.id === id);

  // Seanslı etkinlikler: güne göre program
  const days = new Map();
  for (const i of list) {
    const ss = (i.sessions || []).filter((s) => Date.parse(s.at) >= Date.now() - 3 * 3600e3 && inPeriod(s.at) && (!ven || s.venue.startsWith(ven)));
    for (const k of new Set(ss.map((s) => dayKey(s.at)))) { if (!days.has(k)) days.set(k, []); days.get(k).push(i); }
    if (!(i.sessions || []).length && i.next_at && inPeriod(i.next_at)) {   // seans saati olmayan, tarihi duyurulmuş
      const k = dayKey(i.next_at); if (!days.has(k)) days.set(k, []); days.get(k).push(i);
    }
  }
  const tomorrow = dayKey(new Date(Date.now() + DAY));
  let html = [...days.keys()].sort().map((k) => {
    const xs = days.get(k).sort((a, b) => firstAt(a, k).localeCompare(firstAt(b, k)));
    const label = k === today ? `Bugün <small>${fmtDay(k + 'T12:00:00+03:00')}</small>` : k === tomorrow ? `Yarın <small>${fmtDay(k + 'T12:00:00+03:00')}</small>` : fmtDay(k + 'T12:00:00+03:00');
    return `<div class="cat-section"><h3 class="cat-title"><i style="background:var(--primary)"></i>${label} <small>${xs.length} etkinlik</small></h3>
      <div class="grid hcards">${xs.map((x) => eventCard(x, catOf(x.category_id), k)).join('')}</div></div>`;
  }).join('');
  const pending = limit ? [] : list.filter((i) => !i.next_at);
  if (pending.length) html += `<div class="cat-section"><h3 class="cat-title"><i style="background:#9ca3af"></i>Tarihi yakında açıklanacak <small>${pending.length} etkinlik</small></h3>
      <div class="grid hcards">${pending.map((x) => eventCard(x, catOf(x.category_id))).join('')}</div></div>`;
  $('#list').innerHTML = html || '<div class="empty" style="margin-top:20px">Bu kriterlere uygun etkinlik bulunamadı.</div>';
}
const firstAt = (x, k) => (x.sessions || []).find((s) => dayKey(s.at) === k)?.at || x.next_at || '';

$('#chips').addEventListener('click', (e) => {
  const b = e.target.closest('[data-c]'); if (!b) return;
  cat = +b.dataset.c;
  const u = new URL(location.href); cat ? u.searchParams.set('c', cat) : u.searchParams.delete('c'); history.replaceState(null, '', u);
  render();
});
['#fVenue', '#fWhen'].forEach((s) => $(s).addEventListener('change', render));
$('#fQ').addEventListener('input', render);
$('#fClear').addEventListener('click', () => { $('#fQ').value = ''; $('#fVenue').value = ''; $('#fWhen').value = ''; render(); });

load();
