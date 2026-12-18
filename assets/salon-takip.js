// Yönetim paneli: Salon Takip Çizelgesi (birim içi salon tahsis listesi)
import { sb, $, esc, errMsg, toast } from './lib.js?v=100';
import { finState, FIN, renderFin, bindFin } from './tahakkuk.js?v=100';

const TZ = { timeZone: 'Europe/Istanbul' };
const GRP = { belediye: 'Belediye', dis: 'Dış kurum', kapali: 'Kapalı / rezerve' };
const ST = { kesin: 'Kesin', opsiyon: 'Opsiyon', iptal: 'İptal' };
const WD = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

const ymd = (d) => new Date(d).toLocaleDateString('sv-SE', TZ);                       // YYYY-MM-DD (İstanbul)
const hm = (d) => new Date(d).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', ...TZ });
const ts = (day, t) => new Date(`${day}T${t}:00+03:00`);
const addDays = (day, n) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const wdIdx = (day) => (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;            // 0 = Pazartesi
const dayLabel = (day) => new Date(`${day}T12:00:00+03:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', weekday: 'short', ...TZ });
const longDay = (day) => new Date(`${day}T12:00:00+03:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', weekday: 'long', ...TZ });
const money = (n) => Number(n || 0).toLocaleString('tr-TR', { style: 'currency', currency: 'TRY', maximumFractionDigits: 2 });

let ym = ymd(Date.now()).slice(0, 7);          // gösterilen ay: YYYY-MM
let view = 'grid';
let rooms = [], types = [], allocs = [], sess = [];
let techAsg = [], techNames = {};
let cmtCount = {};   // kayıt başına not sayısı
let focusNotes = false;   // baloncuktan açıldıysa not alanına git
// Yetki: genel yönetici her yerde; sahne yetkilisi yalnız kendi sahnelerinde (null = Dış İşler / salon dışı)
let access = { admin: true, rooms: new Set(), outside: false };
export function setTrackAccess(a) { access = a; applyAccessUi(); }
const canEdit = (roomId) => access.admin || (roomId == null ? access.outside : access.rooms.has(+roomId));
const canAddAny = () => access.admin || access.outside || access.rooms.size > 0;
function applyAccessUi() {
  document.querySelectorAll('#trView [data-v="fin"], #trView [data-v="types"], #trView [data-v="perm"]').forEach((b) => (b.style.display = access.admin ? '' : 'none'));
  $('#trNew').style.display = canAddAny() ? '' : 'none';
}   // teknik ekip atamaları (Teknik Ekip Programı)
let loadedRooms = false;
const modal = $('#allocModal');

/* ---------- yardımcılar ---------- */
const typeOf = (a) => types.find((t) => t.id === a.type_id) || { name: '?', grp: 'dis', color: '#64748b' };
const roomOf = (id) => rooms.find((r) => r.id === id);
const roomName = (a) => (a.room_id ? (() => { const r = roomOf(a.room_id); return r ? `${r.name} — ${r.venues?.name || ''}` : 'Salon'; })() : a.place || 'Dış mekân');
const trackRooms = () => rooms.filter((r) => r.in_tracker).sort((x, y) => x.tracker_sort - y.tracker_sort);
const timeText = (a) => (a.all_day ? 'Tüm gün' : `${hm(a.starts_at)}–${hm(a.ends_at)}`);

/** Eksik bilgiler: yalnız iptal olmayan kayıtlar için */
function missing(a, t = typeOf(a)) {
  if (a.status === 'iptal') return [];
  const m = [];
  if (t.grp === 'dis') {
    if (!a.contract_done) m.push('Sözleşme');
    if (a.tech_needed === null) m.push('Teknik bilgisi');
    if (a.hall_paid === null) m.push('Salon ücret bilgisi');
    if (a.hall_paid && a.fee == null) m.push('Ücret tutarı');
    const fs = finState(a);   // tahakkuk: etkinliğe 14 gün kala kesilmemişse eksik sayılır
    if (fs === 'yok' && Date.parse(a.starts_at) - Date.now() < 14 * 864e5) m.push('Tahakkuk');
    if (fs === 'gecikti') m.push('Ödeme gecikti');
    if (!a.contact_phone && !a.contact_email) m.push('İletişim');
  }
  if (a.status === 'opsiyon' && Date.parse(a.starts_at) - Date.now() < 7 * 864e5) m.push('Opsiyon kesinleşmedi');
  return m;
}
function monthBounds() {
  const [y, m] = ym.split('-').map(Number);
  const first = `${ym}-01`;
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  const days = [];
  for (let d = first; d < next; d = addDays(d, 1)) days.push(d);
  return { first, next, days };
}
function overlapsDay(x, day) {
  const a = ts(day, '00:00').getTime(), b = ts(addDays(day, 1), '00:00').getTime();
  return Date.parse(x.starts_at) < b && Date.parse(x.ends_at) > a;
}
function filtered() {
  const grps = [...document.querySelectorAll('#trGrp input:checked')].map((i) => i.value);
  const onlyMiss = $('#trOnlyMissing').checked, showCancel = $('#trShowCancel').checked;
  const q = $('#trQ').value.toLocaleLowerCase('tr').trim();
  return allocs.filter((a) => {
    const t = typeOf(a);
    if (!grps.includes(t.grp)) return false;
    if (a.status === 'iptal' && !showCancel) return false;
    if (onlyMiss && !missing(a, t).length) return false;
    if (q && !`${a.title || ''} ${a.org_name || ''} ${a.contact_name || ''} ${a.notes || ''} ${t.name} ${a.place || ''}`.toLocaleLowerCase('tr').includes(q)) return false;
    return true;
  });
}
const dbErr = (e) => (e?.code === '23P01' ? 'Bu salonda aynı saatlerde başka bir kayıt var.' : errMsg(e));

/* ---------- yükleme ---------- */
async function loadBase() {
  const [r, t] = await Promise.all([
    sb.from('rooms').select('id,name,capacity,in_tracker,tracker_label,tracker_sort,tahsis_open,sort,venue_id,venues(name,sort)'),
    sb.from('hall_alloc_types').select('*').order('sort').order('name'),
  ]);
  rooms = (r.data || []).sort((x, y) => (x.venues?.sort ?? 0) - (y.venues?.sort ?? 0) || (x.venues?.name || '').localeCompare(y.venues?.name || '', 'tr') || x.sort - y.sort || x.name.localeCompare(y.name, 'tr'));
  types = t.data || [];
  loadedRooms = true;
}
async function loadMonth() {
  const { first, next } = monthBounds();
  const from = ts(first, '00:00').toISOString(), to = ts(next, '00:00').toISOString();
  const [a, s, ta, tt] = await Promise.all([
    sb.from('hall_allocs').select('*').lt('starts_at', to).gt('ends_at', from).order('starts_at').limit(3000),
    sb.from('sessions').select('id,starts_at,ends_at,room_id,workshops(title,room_id)').lt('starts_at', to).gt('ends_at', from).limit(5000),
    sb.from('tech_assignments').select('alloc_id,user_id,task').not('alloc_id', 'is', null).lt('starts_at', to).gt('ends_at', from).limit(3000),
    Object.keys(techNames).length ? { data: null } : sb.rpc('tech_team'),
  ]);
  techAsg = ta.data || [];
  if (tt.data) techNames = Object.fromEntries(tt.data.map((t) => [t.user_id, t.full_name.split(' ')[0]]));
  cmtCount = {};
  const ids = (a.data || []).map((x) => x.id);
  for (let i = 0; i < ids.length; i += 300) {
    const { data: cm } = await sb.from('hall_alloc_comments').select('alloc_id').in('alloc_id', ids.slice(i, i + 300));
    (cm || []).forEach((c) => { cmtCount[c.alloc_id] = (cmtCount[c.alloc_id] || 0) + 1; });
  }
  if (a.error) { $('#trBody').innerHTML = `<p class="empty">${esc(errMsg(a.error))}</p>`; return false; }
  allocs = a.data || [];
  sess = (s.data || []).map((x) => ({ ...x, room: x.room_id || x.workshops?.room_id, title: x.workshops?.title || 'Kurs' })).filter((x) => x.room);
  return true;
}

export function resetTrackRooms() { loadedRooms = false; }
export async function openTrack() {
  $('#trBody').innerHTML = '<p class="muted" style="padding:20px">Yükleniyor…</p>';
  if (!loadedRooms) await loadBase();
  if (await loadMonth()) render();
}
export async function trackBadge() {
  const now = new Date(), until = new Date(Date.now() + 60 * 864e5);
  const [{ data }, { data: t }] = await Promise.all([
    sb.from('hall_allocs').select('*').neq('status', 'iptal').gt('ends_at', now.toISOString()).lt('starts_at', until.toISOString()).limit(2000),
    types.length ? { data: types } : sb.from('hall_alloc_types').select('*'),
  ]);
  if (!types.length) types = t || [];
  const n = (data || []).filter((a) => missing(a).length).length;
  $('#trBadge').textContent = n; $('#trBadge').style.display = n ? '' : 'none';
}

/* ---------- görünümler ---------- */
function render() {
  const [y, m] = ym.split('-').map(Number);
  $('#trMonth').textContent = new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  $('#trFilters').style.display = ['list', 'sum'].includes(view) ? '' : 'none';
  document.querySelector('#tab-track .tr-month').style.visibility = ['fin', 'types', 'perm'].includes(view) ? 'hidden' : '';
  if (view === 'fin') return renderFin($('#trBody'), { roomName, openForm, changed: trackBadge });
  if (view === 'perm') return renderPerm();
  ({ grid: renderBoard, list: renderList, sum: renderSum, types: renderTypes })[view]();
}

/* ---------- Çizelge: günler × salonlar; kartlar, tıklanabilir durum rozetleri ---------- */
const DIS = 'dis';
const ICON = {
  tech: '<svg viewBox="0 0 24 24"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/></svg>',
  doc: '<svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 15l2 2 4-4"/></svg>',
  pay: '<svg viewBox="0 0 24 24"><rect x="2" y="6" width="20" height="13" rx="2"/><circle cx="12" cy="12.5" r="2.5"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
};
function boardCols() {
  return [{ key: DIS, label: 'Dış İşler', sub: 'Sivil toplum etkinliklerine teknik destek', room: null },
    ...trackRooms().map((r) => ({ key: String(r.id), label: r.tracker_label ? r.tracker_label.toLocaleLowerCase('tr').replace(/(^|\s)\S/g, (m) => m.toLocaleUpperCase('tr')) : r.venues?.name || r.name, sub: `${r.name}${r.venues?.name ? ' · ' + r.venues.name : ''}`, room: r.id }))];
}
function colAllocs(col) {
  const ids = new Set(trackRooms().map((r) => r.id));
  return allocs.filter((a) => a.status !== 'iptal' && (col.room ? a.room_id === col.room : !a.room_id || !ids.has(a.room_id)));
}
// Hücrede kayıt varken "+": kartın üst satırında saatin yanında, fareyle üzerine gelince görünür
const addPill = (k) => k ? `<button type="button" class="pl add" data-new="${k}" title="Bu salona aynı gün başka kayıt ekle">+</button>` : '';
function pills(a, t) {
  if (t.grp === 'kapali') return '';
  const P = (cls, icon, label, act, title) => `<button type="button" class="pl ${cls}" ${act ? `data-tog="${act}" data-id="${a.id}"` : 'disabled'} title="${esc(title)}">${icon}<span>${label}</span></button>`;
  const out = [];
  const tw = techAsg.filter((x) => x.alloc_id === a.id).map((x) => techNames[x.user_id] || 'Teknik');
  if (tw.length) out.push(P('ok', ICON.tech, tw.join(', '), '', `Teknik ekip: ${tw.join(', ')} (Teknik Ekip Programı’ndan atandı)`));
  else out.push(a.tech_needed === true ? P('on', ICON.tech, 'Teknik', 'tech', 'Teknik isteniyor, henüz kimse atanmadı — değiştirmek için tıklayın')
    : a.tech_needed === false ? P('off', ICON.tech, 'Teknik yok', 'tech', 'Teknik istenmiyor — değiştirmek için tıklayın')
    : P(t.grp === 'dis' ? 'warn' : 'off', ICON.tech, 'Teknik?', 'tech', 'Teknik bilgisi girilmedi — değiştirmek için tıklayın'));
  if (t.grp === 'dis' || a.contract_done) out.push(a.contract_done ? P('ok', ICON.doc, 'Sözleşme', 'contract', 'Sözleşme alındı — geri almak için tıklayın') : P('warn', ICON.doc, 'Sözleşme', 'contract', 'Sözleşme alınmadı — alındı yapmak için tıklayın'));
  if (a.hall_paid) {
    const s = finState(a), [cls, lbl] = FIN[s], amt = a.accrual_amount ?? a.fee, sys = a.fin_source === 'sistem';
    const text = s === 'odendi' ? (amt != null ? money(amt) : 'Ödendi') : s === 'yok' ? 'Tahakkuk yok' : s === 'gecikti' ? 'Ödeme gecikti' : s === 'kismi' ? 'Kısmi ödeme' : 'Tahakkuk ✓';
    out.push(P(cls, ICON.pay, text, sys ? '' : 'pay', `${lbl}${amt != null ? ' · ' + money(amt) : ''}${sys ? ' (belediye gelir sisteminden)' : ' — ödeme alındı / alınmadı için tıklayın'}`));
  }
  else if (a.hall_paid === false) out.push(P('off', ICON.pay, 'Ücretsiz', '', 'Salon ücretsiz'));
  else if (t.grp === 'dis') out.push(P('warn', ICON.pay, 'Ücret?', '', 'Salon ücret bilgisi girilmedi'));
  // Not baloncuğu her kartta: dokununca kayıt açılır ve not alanına gidilir
  const n = cmtCount[a.id] || 0;
  out.push(`<button type="button" class="pl cmt${n ? '' : ' empty'}" data-cmt="${a.id}" title="${n ? `${n} ekip notu — görmek ya da not eklemek için tıklayın` : 'Not ekle'}">💬${n ? `<span>${n}</span>` : ''}</button>`);
  return `<div class="pls">${out.join('')}</div>`;
}
function cardHtml(a, addKey) {
  const t = typeOf(a), miss = missing(a, t);
  const head = a.title || a.org_name || (t.grp === 'kapali' ? t.name : '');
  return `<article class="bc g-${t.grp}${a.status === 'opsiyon' ? ' ops' : ''}" style="--c:${t.color}" data-a="${a.id}" tabindex="0" title="${miss.length ? esc('Eksik: ' + miss.join(', ')) : ''}">
    <div class="bc-top"><span class="bc-type">${esc(t.name)}</span>${a.status === 'opsiyon' ? '<span class="bc-ops">Opsiyon</span>' : ''}<span class="bc-time">${ICON.clock}${timeText(a)}</span>${addPill(addKey)}</div>
    ${head && head !== t.name ? `<div class="bc-title" title="${esc(head)}">${esc(head)}</div>` : ''}
    ${a.title && a.org_name ? `<div class="bc-org">${esc(a.org_name)}</div>` : ''}
    ${!a.room_id && a.place && a.place !== 'Dış İşler' ? `<div class="bc-org">📍 ${esc(a.place)}</div>` : a.room_id && !trackRooms().some((r) => r.id === a.room_id) ? `<div class="bc-org">📍 ${esc(roomName(a))}</div>` : ''}
    ${a.contact_name || a.contact_phone ? `<div class="bc-who">${esc(a.contact_name || '')}${a.contact_phone ? ` · <a href="tel:${esc(a.contact_phone)}">${esc(a.contact_phone)}</a>` : ''}</div>` : ''}
    ${pills(a, t)}
  </article>`;
}
function renderBoard() {
  const { days } = monthBounds(), cols = boardCols(), today = ymd(Date.now());
  const per = cols.map(colAllocs);
  const head = `<tr><th class="bd-corner"></th>${cols.map((c, i) => {
    const n = per[i].length;
    return `<th${canEdit(c.room) ? '' : ' class="ro" title="Bu sahnede yalnız görüntüleme yetkiniz var"'}><div class="bd-h"><b>${esc(c.label)}</b><small>${esc(c.sub)}${canEdit(c.room) || access.admin ? '' : ' · 🔒 yalnız görüntüleme'}</small></div><span class="bd-n" title="Bu ayki kayıt">${n}</span></th>`;
  }).join('')}</tr>`;
  const body = days.map((d) => {
    const wd = wdIdx(d), dt = new Date(`${d}T12:00:00+03:00`);
    const cells = cols.map((c, i) => {
      const list = per[i].filter((a) => overlapsDay(a, d)).sort((x, y) => Date.parse(x.starts_at) - Date.parse(y.starts_at));
      const sc = c.room ? sess.filter((x) => x.room === c.room && overlapsDay(x, d)) : [];
      const k = canEdit(c.room) ? `${d}|${c.key}` : '';
      const cls = [canEdit(c.room) ? '' : 'ro', list.length ? 'has' : sc.length ? 'sess' : '', list.length > 1 ? 'multi' : ''].filter(Boolean).join(' ');
      return `<td data-day="${d}" data-col="${c.key}"${cls ? ` class="${cls}"` : ''}><div class="bd-cell">${list.map((a, j) => cardHtml(a, j === list.length - 1 ? k : '')).join('')}
        ${sc.length ? `<div class="bd-sess" title="${esc(sc.map((x) => `${hm(x.starts_at)}–${hm(x.ends_at)} ${x.title}`).join('\n'))}">Kurs: ${sc.map((x) => hm(x.starts_at)).join(', ')}</div>` : ''}</div>
        ${canEdit(c.room) ? `<button type="button" class="bd-add" data-new="${d}|${c.key}">+ Ekle</button>` : ''}</td>`;
    }).join('');
    return `<tr class="${wd >= 5 ? 'we' : ''}${wd === 0 ? ' mon' : ''}${d === today ? ' today' : ''}${d < today ? ' past' : ''}" id="bd-${d}">
      <th class="bd-day"><b>${dt.toLocaleDateString('tr-TR', { day: 'numeric', ...TZ })}</b><span class="wd-l">${dt.toLocaleDateString('tr-TR', { weekday: 'long', ...TZ })}</span><span class="wd-s">${dt.toLocaleDateString('tr-TR', { weekday: 'short', ...TZ })}</span>${d === today ? '<em>Bugün</em>' : ''}</th>${cells}</tr>`;
  }).join('');
  const legend = `<div class="bd-legend"><span><i style="background:#2563eb"></i>Belediye</span><span><i style="background:#ea580c"></i>Dış kurum</span><span><i style="background:#dc2626"></i>Kapalı / rezerve</span><span><i class="ops"></i>Opsiyon</span>
    <span class="sep"></span><span class="pl ok">${ICON.doc}<span>tamam</span></span><span class="pl warn">${ICON.doc}<span>eksik</span></span><span class="pl bad">${ICON.pay}<span>tahakkuk yok / gecikti</span></span><span class="pl warn">${ICON.pay}<span>tahakkuk ✓ ödenmedi</span></span><span class="muted" style="font-size:11.5px">Rozetlere tıklayarak durumu hızlıca değiştirebilirsiniz.</span></div>`;
  $('#trBody').innerHTML = `${legend}<div class="bd-wrap" id="bdWrap"><table class="bd" style="--ncol:${cols.length}"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
  if (ym === today.slice(0, 7)) requestAnimationFrame(() => { const r = document.getElementById(`bd-${today}`), w = $('#bdWrap'); if (r && w) w.scrollTop = r.offsetTop - w.querySelector('thead').offsetHeight - 4; });
}
async function quickToggle(btn) {
  const a = allocs.find((x) => x.id === +btn.dataset.id); if (!a) return;
  if (!canEdit(a.room_id)) return toast('Bu sahnede değişiklik yetkiniz yok.', 'err');
  const patch = { tech: { tech_needed: a.tech_needed === null ? true : a.tech_needed ? false : null }, contract: { contract_done: !a.contract_done }, pay: { payment_done: !a.payment_done } }[btn.dataset.tog];
  btn.disabled = true;
  const { error } = await sb.from('hall_allocs').update(patch).eq('id', a.id);
  if (error) { toast(dbErr(error), 'err'); btn.disabled = false; return; }
  Object.assign(a, patch);
  const card = btn.closest('.bc'); card.outerHTML = cardHtml(a);
  trackBadge();
}

/* ---------- Sahne yetkileri (genel yönetici) ---------- */
async function renderPerm() {
  $('#trBody').innerHTML = '<p class="muted" style="padding:20px">Yükleniyor…</p>';
  const { data, error } = await sb.rpc('hall_editor_list');
  if (error) { $('#trBody').innerHTML = `<p class="err">${esc(errMsg(error))}</p>`; return; }
  const list = data || [];
  const cols = [{ room: null, label: 'Dış İşler', sub: 'Salon dışı kayıtlar (Dış İşler sütunu)' },
    ...trackRooms().map((r) => ({ room: r.id, label: r.tracker_label ? r.tracker_label.toLocaleLowerCase('tr').replace(/(^|\s)\S/g, (m) => m.toLocaleUpperCase('tr')) : r.venues?.name || r.name, sub: `${r.name}${r.venues?.name ? ' · ' + r.venues.name : ''}` })),
    ...rooms.filter((r) => !r.in_tracker && list.some((x) => x.room_id === r.id)).map((r) => ({ room: r.id, label: r.name, sub: r.venues?.name || '' }))];
  $('#trBody').innerHTML = `
    <p class="muted" style="margin:0 0 12px">Her sahnede kayıt ekleyip değiştirebilecek kişileri buradan verin. Sahne yetkilisi çizelgenin tamamını görür, ama yalnız yetkili olduğu sahnelerde değişiklik yapar; yönetim panelinin başka bölümlerini görmez. Genel yöneticiler her sahnede yetkilidir. Kişinin önce siteden üye olması gerekir (e-posta ya da cep telefonu ile).</p>
    <div class="perm-grid">${cols.map((c) => { const ed = list.filter((x) => x.room_id === c.room); return `<section class="perm-col">
      <div class="perm-h"><b>${esc(c.label)}</b><small>${esc(c.sub)}</small></div>
      <div class="perm-list">${ed.map((x) => `<span class="perm-chip"><span><b>${esc(x.full_name)}</b><small>${esc(x.login)}</small></span><button type="button" title="Yetkiyi kaldır" data-pdel="${x.id}">×</button></span>`).join('') || '<span class="muted" style="font-size:12.5px">Yalnız genel yöneticiler</span>'}</div>
      <form class="perm-add" data-proom="${c.room ?? ''}"><input name="l" placeholder="E-posta ya da cep telefonu" autocomplete="off"><button class="btn sm" type="submit">Ekle</button></form>
    </section>`; }).join('')}</div>`;
}
$('#trBody').addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-proom]'); if (!f) return; e.preventDefault();
  const login = f.l.value.trim(); if (!login) return toast('E-posta ya da cep telefonu yazın.', 'err');
  const { error } = await sb.rpc('hall_editor_add', { p_login: login, p_room: f.dataset.proom === '' ? null : +f.dataset.proom });
  if (error) return toast(errMsg(error), 'err');
  toast('Sahne yetkisi verildi.'); renderPerm();
});

const yesNo = (v, y, n) => (v === true ? y : v === false ? n : '<span class="muted">—</span>');
function renderList() {
  const list = filtered();
  $('#trBody').innerHTML = `<p class="muted" style="margin-bottom:8px">${list.length} kayıt</p><div class="table-wrap"><table class="tr-list">
    <thead><tr><th>Tarih</th><th>Salon</th><th>Tür</th><th>Etkinlik / kurum</th><th>Yetkili</th><th>Teknik</th><th>Sözleşme</th><th>Ücret</th><th>Tahakkuk / tahsilat</th><th>Durum</th></tr></thead>
    <tbody>${list.map((a) => {
      const t = typeOf(a), miss = missing(a, t);
      return `<tr data-a="${a.id}" class="${a.status === 'iptal' ? 'tr-cancel' : ''}">
        <td><b>${esc(dayLabel(ymd(a.starts_at)))}</b><div class="muted" style="font-size:12px">${timeText(a)}</div></td>
        <td style="font-size:12px;white-space:normal;max-width:170px">${esc(roomName(a))}</td>
        <td><i class="dot" style="background:${t.color}"></i>${esc(t.name)}</td>
        <td style="white-space:normal;max-width:240px">${esc(a.title || '')}${a.org_name ? `<div class="muted" style="font-size:12px">${esc(a.org_name)}</div>` : ''}</td>
        <td style="font-size:12px">${esc(a.contact_name || '')}${a.contact_phone ? `<br><a href="tel:${esc(a.contact_phone)}">${esc(a.contact_phone)}</a>` : ''}</td>
        <td style="font-size:12px">${yesNo(a.tech_needed, 'İsteniyor', 'İstenmiyor')}</td>
        <td style="font-size:12px">${a.contract_done ? '✓ Alındı' : t.grp === 'dis' ? '<span class="tr-no">Alınmadı</span>' : '<span class="muted">—</span>'}</td>
        <td style="font-size:12px">${a.hall_paid === true ? `Salon ücretli${a.fee != null ? `<br><b>${money(a.fee)}</b>` : ''}` : a.hall_paid === false ? 'Salon ücretsiz' : '<span class="muted">—</span>'}${a.event_paid ? '<br><span class="muted">Etkinlik ücretli</span>' : ''}</td>
        <td style="font-size:12px">${a.hall_paid ? `<span class="fin-st ${FIN[finState(a)][0]}">${FIN[finState(a)][1]}</span>${a.accrual_no ? `<div class="muted">No ${esc(a.accrual_no)}</div>` : ''}` : '<span class="muted">—</span>'}</td>
        <td><span class="status ${a.status === 'kesin' ? 'kayitli' : a.status === 'opsiyon' ? 'yedek' : 'iptal'}">${ST[a.status]}</span>${miss.length ? `<div class="tr-miss">Eksik: ${esc(miss.join(', '))}</div>` : ''}</td></tr>`;
    }).join('') || '<tr><td colspan="10" class="empty">Bu ay için kayıt yok.</td></tr>'}</tbody></table></div>`;
}

function renderSum() {
  const { days } = monthBounds();
  const list = filtered().filter((a) => a.status !== 'iptal');
  const used = types.filter((t) => list.some((a) => a.type_id === t.id));
  const keys = [...new Set(list.map((a) => (a.room_id ? `r${a.room_id}` : `p${a.place}`)))];
  const label = (k) => (k[0] === 'r' ? roomName({ room_id: +k.slice(1) }) : k.slice(1));
  keys.sort((x, y) => {
    const ix = trackRooms().findIndex((r) => `r${r.id}` === x), iy = trackRooms().findIndex((r) => `r${r.id}` === y);
    return (ix < 0 ? 999 : ix) - (iy < 0 ? 999 : iy) || label(x).localeCompare(label(y), 'tr');
  });
  const rowOf = (k) => list.filter((a) => (a.room_id ? `r${a.room_id}` : `p${a.place}`) === k);
  const dayCount = (arr) => new Set(arr.flatMap((a) => days.filter((d) => overlapsDay(a, d)))).size;
  const fees = list.filter((a) => a.hall_paid && (a.fee != null || a.accrual_amount != null));
  const amt = (a) => Number(a.accrual_amount ?? a.fee ?? 0);
  const got = fees.reduce((s, a) => s + (finState(a) === 'odendi' && !a.paid_amount ? amt(a) : Number(a.paid_amount || 0)), 0);
  const wait = fees.reduce((s, a) => s + amt(a), 0) - got;
  const noAcc = list.filter((a) => finState(a) === 'yok').length;
  const byGrp = (g) => list.filter((a) => typeOf(a).grp === g).length;
  $('#trBody').innerHTML = `
    <div class="stats tr-stats">
      <div class="stat"><b>${list.length}</b><span>Toplam kayıt (iptaller hariç)</span></div>
      <div class="stat"><b>${byGrp('belediye')} / ${byGrp('dis')} / ${byGrp('kapali')}</b><span>Belediye / dış kurum / kapalı</span></div>
      <div class="stat"><b>${money(got)}</b><span>Tahsil edilen salon ücreti</span></div>
      <div class="stat"><b>${money(Math.max(0, wait))}</b><span>Bekleyen tahsilat${noAcc ? ` · <em class="fin-hl">${noAcc} tahsiste tahakkuk yok</em>` : ''}</span></div>
    </div>
    <h3 class="tr-h3">Salon ve etkinlik türüne göre</h3>
    ${keys.length ? `<div class="table-wrap"><table class="tr-pivot"><thead><tr><th>Salon</th>${used.map((t) => `<th title="${esc(GRP[t.grp])}"><i class="dot" style="background:${t.color}"></i>${esc(t.name)}</th>`).join('')}<th>Toplam</th><th>Dolu gün</th></tr></thead>
    <tbody>${keys.map((k) => { const r = rowOf(k); const dc = dayCount(r); return `<tr><th>${esc(label(k))}</th>${used.map((t) => `<td>${r.filter((a) => a.type_id === t.id).length || ''}</td>`).join('')}<td><b>${r.length}</b></td><td>${dc} / ${days.length} <span class="muted">(%${Math.round((dc / days.length) * 100)})</span></td></tr>`; }).join('')}
    <tr class="tr-total"><th>Genel toplam</th>${used.map((t) => `<td>${list.filter((a) => a.type_id === t.id).length}</td>`).join('')}<td><b>${list.length}</b></td><td></td></tr></tbody></table></div>` : '<p class="empty">Bu ay için kayıt yok.</p>'}`;
}

function renderTypes() {
  const inUse = new Set(allocs.map((a) => a.type_id));
  $('#trBody').innerHTML = `<p class="muted" style="margin-bottom:10px">Çizelgede kullanılan etkinlik türleri. Grup, raporlardaki ayrımı ve halka açık takvimdeki görünümü belirler (“Kapalı” grubundaki kayıtlar takvimde “Kapalı” görünür). Kullanılan bir tür silinemez; pasif yapılabilir.</p>
    <div class="table-wrap"><table><thead><tr><th>Renk</th><th>Ad</th><th>Grup</th><th>Sıra</th><th>Aktif</th><th></th></tr></thead><tbody>
    ${types.map((t) => `<tr data-t="${t.id}"><td><input type="color" data-f="color" value="${t.color}" class="tr-color"></td><td><input data-f="name" value="${esc(t.name)}" maxlength="60"></td>
      <td><select data-f="grp">${Object.entries(GRP).map(([k, v]) => `<option value="${k}" ${k === t.grp ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
      <td><input data-f="sort" type="number" value="${t.sort}" style="width:80px"></td><td><input data-f="is_active" type="checkbox" ${t.is_active ? 'checked' : ''}></td>
      <td><button class="btn sm" data-tsave="${t.id}">Kaydet</button>${inUse.has(t.id) ? '' : ` <button class="btn sm danger" data-tdel="${t.id}">Sil</button>`}</td></tr>`).join('')}
    <tr><td><input type="color" id="tnColor" value="#64748b" class="tr-color"></td><td><input id="tnName" maxlength="60" placeholder="Yeni tür adı"></td>
      <td><select id="tnGrp">${Object.entries(GRP).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></td>
      <td><input id="tnSort" type="number" value="${(types.at(-1)?.sort || 0) + 1}" style="width:80px"></td><td></td><td><button class="btn sm" id="tnAdd">Ekle</button></td></tr>
    </tbody></table></div>`;
}

/* ---------- kayıt formu ---------- */
let editing = null, warned = false, skipConflicts = false;

function fillRoomSelect(sel, readOnly = false) {
  const ok = (r) => readOnly || canEdit(r.id) || String(r.id) === String(sel);
  const tr = trackRooms().filter(ok), other = rooms.filter((r) => !r.in_tracker).filter(ok);
  const o = (r) => `<option value="${r.id}">${esc(r.venues?.name || '')} — ${esc(r.name)}</option>`;
  $('#alRoom').innerHTML = `${tr.length ? `<optgroup label="Takip çizelgesindeki salonlar">${tr.map(o).join('')}</optgroup>` : ''}
    ${other.length ? `<optgroup label="Diğer salonlar">${other.map(o).join('')}</optgroup>` : ''}${readOnly || canEdit(null) || sel === 'place' ? '<option value="place">Salon dışı (yer yazın)</option>' : ''}`;
  $('#alRoom').value = sel;
  togglePlace();
}
function fillTypeSelect(sel) {
  $('#alType').innerHTML = Object.entries(GRP).map(([g, l]) => {
    const ts_ = types.filter((t) => t.grp === g && (t.is_active || t.id === sel));
    return ts_.length ? `<optgroup label="${l}">${ts_.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</optgroup>` : '';
  }).join('');
  if (sel) $('#alType').value = sel;
}
const togglePlace = () => { $('#alPlaceW').style.display = $('#alRoom').value === 'place' ? '' : 'none'; };
function toggleAllDay() { ['#alFrom', '#alTo'].forEach((s) => ($(s).disabled = $('#alAllDay').checked)); }
function toggleFee() { const on = $('#alHallPaid').value === '1'; $('#alFeeRow').style.display = on ? '' : 'none'; $('#alFinBox').style.display = on ? '' : 'none'; }
function fillWd(day) {
  const w = day ? wdIdx(day) : -1;
  $('#alWd').innerHTML = WD.map((n, i) => `<label><input type="checkbox" value="${i}" ${i === w ? 'checked' : ''}> ${n}</label>`).join('');
}
function repeatDays() {
  const day = $('#alDay').value;
  if (!$('#alRepeat').checked || editing) return day ? [day] : [];
  const until = $('#alUntil').value, wds = [...document.querySelectorAll('#alWd input:checked')].map((i) => +i.value);
  if (!day || !until || until < day) return [day].filter(Boolean);
  const out = [];
  for (let d = day; d <= until && out.length < 400; d = addDays(d, 1)) if (wds.includes(wdIdx(d))) out.push(d);
  return out;
}
function updateRepeatInfo() {
  const n = repeatDays().length;
  $('#alRepeatInfo').textContent = $('#alRepeat').checked ? (n ? `${n} güne kayıt eklenecek.` : 'Son tarihi ve günleri seçin.') : '';
}
const triSel = (v) => (v === true ? '1' : v === false ? '0' : '');
const triVal = (s) => ($(s).value === '' ? null : $(s).value === '1');

function openForm(a = null, preset = {}) {
  editing = a; warned = false; skipConflicts = false;
  const copy = preset.copy || null, src = a || copy;
  const ro = !!a && !canEdit(a.room_id);
  $('#alTitle').textContent = ro ? 'Kaydı görüntüle' : a ? 'Kaydı düzenle' : copy ? 'Kaydı kopyala' : 'Yeni kayıt';
  $('#alSub').textContent = a ? `${longDay(ymd(a.starts_at))} · ${roomName(a)}` : '';
  const firstOk = trackRooms().find((r) => canEdit(r.id))?.id || rooms.find((r) => canEdit(r.id))?.id || 'place';
  fillRoomSelect(src ? (src.room_id || 'place') : preset.room ? preset.room : firstOk, ro);
  fillTypeSelect(src?.type_id || types.find((t) => t.is_active)?.id);
  const day = a ? ymd(a.starts_at) : preset.day || ymd(Date.now());
  $('#alDay').value = day;
  $('#alPlace').value = src?.place || '';
  $('#alAllDay').checked = !!src?.all_day;
  $('#alFrom').value = src && !src.all_day ? hm(src.starts_at) : '09:00';
  $('#alTo').value = src && !src.all_day ? hm(src.ends_at) : '23:00';
  $('#alStatus').value = a?.status || 'kesin';
  $('#alTitleI').value = src?.title || ''; $('#alOrg').value = src?.org_name || '';
  $('#alCName').value = src?.contact_name || ''; $('#alCPhone').value = src?.contact_phone || ''; $('#alCMail').value = src?.contact_email || '';
  $('#alTech').value = triSel(src?.tech_needed ?? null); $('#alContract').value = src?.contract_done ? '1' : '0';
  $('#alEvPaid').value = triSel(src?.event_paid ?? null); $('#alHallPaid').value = triSel(src?.hall_paid ?? null);
  $('#alFee').value = src?.fee ?? ''; $('#alPay').value = src?.payment_done ? '1' : '0';
  // Tahakkuk / tahsilat (kopyalanan kayda taşınmaz; vergi no taşınır)
  $('#alTax').value = src?.payer_tax_no || '';
  const fa = a || {}, sys = fa.fin_source === 'sistem';
  [['#alAccNo', 'accrual_no'], ['#alAccAmt', 'accrual_amount'], ['#alAccDate', 'accrual_date'], ['#alAccDue', 'accrual_due'], ['#alPaidAmt', 'paid_amount'], ['#alPaidDate', 'paid_date']]
    .forEach(([s, k]) => { $(s).value = fa[k] ?? ''; $(s).readOnly = sys && k !== 'accrual_no'; });
  $('#alFinNote').innerHTML = sys ? `Tutarlar belediye gelir sisteminden gelir${fa.fin_synced_at ? ` (son güncelleme ${new Date(fa.fin_synced_at).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short', ...TZ })})` : ''}; burada değiştirilemez.`
    : 'Belediye gelir sistemi bağlantısı kurulunca bu alanlar otomatik dolar. Şimdilik elle girebilirsiniz; tahakkuk no ya da vergi no girilirse sistemden gelen kayıtla otomatik eşlenir.';
  $('#alNotes').value = src?.notes || '';
  $('#alRepeatW').style.display = a ? 'none' : '';
  $('#alRepeat').checked = false; $('#alRepeatBox').style.display = 'none'; $('#alUntil').value = ''; fillWd(day); updateRepeatInfo();
  $('#alDel').style.display = a && !ro ? '' : 'none'; $('#alCopy').style.display = a && !ro && canAddAny() ? '' : 'none';
  $('#alSave').style.display = ro ? 'none' : '';
  $('#alForm').querySelectorAll('input,select,textarea').forEach((el) => { if (!el.closest('#alExtra')) el.disabled = ro; });
  $('#alRo').style.display = ro ? '' : 'none';
  $('#alDel').textContent = 'Sil'; $('#alDel').dataset.sure = '';
  $('#alErr').innerHTML = ''; $('#alSave').textContent = 'Kaydet'; $('#alSave').disabled = false;
  $('#alExtra').innerHTML = '';
  toggleAllDay(); toggleFee();
  if (ro) ['#alFrom', '#alTo'].forEach((x) => ($(x).disabled = true));
  modal.classList.add('open');
  if (a) loadExtra(a);
}
async function loadExtra(a) {
  const [{ data: log }, app, series] = await Promise.all([
    sb.from('hall_alloc_log').select('*').eq('alloc_id', a.id).order('at', { ascending: false }).limit(30),
    a.application_id ? sb.from('hall_applications').select('app_no,status').eq('id', a.application_id).maybeSingle() : { data: null },
    a.series_id ? sb.from('hall_allocs').select('id', { count: 'exact', head: true }).eq('series_id', a.series_id).gt('starts_at', a.starts_at) : { count: 0 },
  ]);
  if (editing?.id !== a.id) return;
  const ids = [...new Set([...(log || []).map((l) => l.by_user), a.created_by].filter(Boolean))];
  const { data: ppl } = ids.length ? await sb.from('profiles').select('id,first_name,last_name,email').in('id', ids) : { data: [] };
  const who = (id) => { const p = (ppl || []).find((x) => x.id === id); return p ? (`${p.first_name} ${p.last_name}`.trim() || p.email) : 'Sistem'; };
  const FL = { room_id: 'Salon', place: 'Yer', starts_at: 'Başlangıç', ends_at: 'Bitiş', all_day: 'Tüm gün', type_id: 'Tür', status: 'Durum', title: 'Etkinlik adı', org_name: 'Kurum',
    contact_name: 'Yetkili', contact_phone: 'Telefon', contact_email: 'E-posta', tech_needed: 'Teknik', contract_done: 'Sözleşme', event_paid: 'Etkinlik ücreti', hall_paid: 'Salon ücreti',
    fee: 'Ücret', payment_done: 'Tahsilat', notes: 'Notlar' };
  const nextN = series.count || 0;
  $('#alExtra').innerHTML = `
    ${nextN ? `<label class="check"><input type="checkbox" id="alSeries"> Bu seride sonraki ${nextN} kayda da uygula (tarih ve saat hariç; silmede onlar da silinir)</label>` : ''}
    ${app.data ? `<div class="info" style="font-size:13px">Bu kayıt <b>${esc(app.data.app_no)}</b> numaralı çevrimiçi başvurudan oluştu. Başvuru iptal edilirse kayıt da iptal olur.</div>` : ''}
    <details class="tr-log"><summary>Değişiklik geçmişi</summary><ol class="hist">${(log || []).map((l) => `<li><b>${{ ekle: 'Eklendi', degistir: 'Değiştirildi', sil: 'Silindi' }[l.action]}</b>
      <span class="muted">${esc(who(l.by_user))} · ${new Date(l.at).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short', ...TZ })}</span>
      ${l.action === 'degistir' ? `<div class="muted">${Object.keys(l.changes).map((k) => esc(FL[k] || k)).join(', ')}</div>` : ''}</li>`).join('')}</ol></details>
    <div class="al-cmts" id="alCmts"><p class="muted">Ekip notları yükleniyor…</p></div>`;
  loadComments(a);
}

/* ---------- Kayıt notları: çizelgeyi gören herkes ekler (yetkisiz sahnelerde de) ---------- */
async function loadComments(a) {
  const { data, error } = await sb.rpc('hall_comments', { p_alloc: a.id });
  if (editing?.id !== a.id || !$('#alCmts')) return;
  const list = data || [];
  cmtCount[a.id] = list.length;
  $('#alCmts').innerHTML = `<div class="f-sec">Ekip notları${list.length ? ` <span class="muted">(${list.length})</span>` : ''}</div>
    ${error ? `<p class="err">${esc(errMsg(error))}</p>` : ''}
    <ol class="cmt-list">${list.map((c) => `<li><div class="cmt-h"><b>${esc(c.author)}</b><span class="muted">${new Date(c.created_at).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short', ...TZ })}</span>
      ${c.mine || access.admin ? `<button type="button" class="cmt-del" data-cdel="${c.id}" title="Notu sil">Sil</button>` : ''}</div><p>${esc(c.body)}</p></li>`).join('')
      || '<li class="muted" style="list-style:none">Henüz not yok.</li>'}</ol>
    <div class="cmt-add"><textarea id="alCmt" rows="2" maxlength="1000" placeholder="Not ekleyin: ör. ses masası sahnede kalacak, giriş saati değişti…"></textarea>
      <button type="button" class="btn sm" id="alCmtAdd">Not ekle</button></div>`;
  if (focusNotes) { focusNotes = false; $('#alCmts').scrollIntoView({ block: 'center', behavior: 'smooth' }); setTimeout(() => $('#alCmt')?.focus({ preventScroll: true }), 350); }
}
$('#alExtra').addEventListener('click', async (e) => {
  if (!editing) return;
  if (e.target.id === 'alCmtAdd') {
    const body = $('#alCmt').value.trim(); if (!body) return toast('Notu yazın.', 'err');
    e.target.disabled = true;
    const { error } = await sb.from('hall_alloc_comments').insert({ alloc_id: editing.id, body });
    e.target.disabled = false;
    if (error) return toast(errMsg(error), 'err');
    toast('Not eklendi.'); await loadComments(editing); refreshCard(editing); return;
  }
  const d = e.target.closest('[data-cdel]');
  if (d) {
    if (d.dataset.sure !== '1') { d.dataset.sure = '1'; d.textContent = 'Silinsin mi?'; return; }
    const { error } = await sb.from('hall_alloc_comments').delete().eq('id', +d.dataset.cdel);
    if (error) return toast(errMsg(error), 'err');
    await loadComments(editing); refreshCard(editing);
  }
});
function refreshCard(a) { const c = document.querySelector(`.bc[data-a="${a.id}"]`); if (c) c.outerHTML = cardHtml(a); }

/** Tahakkuk alanları; sistemden gelen tutarlar formdan yazılmaz */
function finFields(hallPaid) {
  const tax = $('#alTax').value.replace(/\D/g, '');
  if (tax && !/^\d{10,11}$/.test(tax)) throw new Error('Vergi no 10, T.C. kimlik no 11 haneli olmalı.');
  const v = (s) => $(s).value.trim() || null, n = (s) => ($(s).value === '' ? null : +$(s).value);
  const out = { payer_tax_no: tax || null, accrual_no: hallPaid ? v('#alAccNo') : null };
  if (editing?.fin_source !== 'sistem') Object.assign(out, hallPaid
    ? { accrual_amount: n('#alAccAmt'), accrual_date: v('#alAccDate'), accrual_due: v('#alAccDue'), paid_amount: n('#alPaidAmt'), paid_date: v('#alPaidDate') }
    : { accrual_amount: null, accrual_date: null, accrual_due: null, paid_amount: null, paid_date: null });
  return out;
}
function readForm() {
  const room = $('#alRoom').value, allDay = $('#alAllDay').checked;
  const from = allDay ? '00:00' : $('#alFrom').value, to = allDay ? '00:00' : $('#alTo').value;
  const mail = $('#alCMail').value.trim(), fee = $('#alFee').value;
  if (room === 'place' && $('#alPlace').value.trim().length < 2) throw new Error('Salon dışı kayıt için yeri yazın.');
  if (!allDay && (!from || !to)) throw new Error('Giriş ve çıkış saatini girin.');
  if (!allDay && to === from) throw new Error('Giriş ve çıkış saati aynı olamaz.');
  if (mail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) throw new Error('E-posta adresi geçersiz.');
  if (!$('#alType').value) throw new Error('Etkinlik türünü seçin.');
  const hallPaid = triVal('#alHallPaid');
  return {
    span: (day) => { const s = ts(day, from); let e = ts(day, to); if (allDay || e <= s) e = ts(addDays(day, 1), to); return { starts_at: s.toISOString(), ends_at: e.toISOString() }; },
    row: {
      room_id: room === 'place' ? null : +room, place: room === 'place' ? $('#alPlace').value.trim() : null, all_day: allDay,
      type_id: +$('#alType').value, status: $('#alStatus').value,
      title: $('#alTitleI').value.trim() || null, org_name: $('#alOrg').value.trim() || null,
      contact_name: $('#alCName').value.trim() || null, contact_phone: $('#alCPhone').value.trim() || null, contact_email: mail || null,
      tech_needed: triVal('#alTech'), contract_done: $('#alContract').value === '1', event_paid: triVal('#alEvPaid'), hall_paid: hallPaid,
      fee: hallPaid && fee !== '' ? +fee : null, payment_done: hallPaid ? $('#alPay').value === '1' : false, notes: $('#alNotes').value.trim() || null,
      ...finFields(hallPaid),
    },
  };
}

async function save(e) {
  e.preventDefault();
  let f;
  try { f = readForm(); } catch (err) { $('#alErr').textContent = err.message; return; }
  const days = repeatDays();
  if (!days.length) { $('#alErr').textContent = 'Tarih seçin.'; return; }
  if (!editing && $('#alRepeat').checked && days.length < 2 && !$('#alUntil').value) { $('#alErr').textContent = 'Tekrar için son tarihi seçin.'; return; }
  const rows = days.map((d) => ({ ...f.row, ...f.span(d) }));
  const btn = $('#alSave'); btn.disabled = true;

  // Çakışmalar (aynı salonda başka kayıt) ve uyarılar (kurs seansı)
  let toInsert = rows;
  if (f.row.room_id && f.row.status !== 'iptal') {
    const lo = rows[0].starts_at, hi = rows.at(-1).ends_at;
    const { data: ex } = await sb.from('hall_allocs').select('id,starts_at,ends_at,title,org_name,type_id').eq('room_id', f.row.room_id).neq('status', 'iptal').lt('starts_at', hi).gt('ends_at', lo);
    const others = (ex || []).filter((x) => x.id !== editing?.id);
    const clash = (r) => others.find((x) => Date.parse(x.starts_at) < Date.parse(r.ends_at) && Date.parse(x.ends_at) > Date.parse(r.starts_at));
    const bad = rows.filter(clash);
    if (bad.length) {
      if (rows.length === 1 || bad.length === rows.length) {
        const c = clash(bad[0]);
        $('#alErr').innerHTML = `Bu salonda aynı saatlerde başka bir kayıt var: <b>${esc(typeOf(c).name)}</b> ${esc(c.title || c.org_name || '')} (${esc(dayLabel(ymd(c.starts_at)))} ${hm(c.starts_at)}–${hm(c.ends_at)}).`;
        btn.disabled = false; return;
      }
      if (!skipConflicts) {
        $('#alErr').innerHTML = `${bad.length} gün çakışıyor: ${bad.slice(0, 12).map((r) => esc(dayLabel(ymd(r.starts_at)))).join(', ')}${bad.length > 12 ? '…' : ''}. Kaydet’e yeniden basarsanız bu günler atlanır, diğer ${rows.length - bad.length} gün eklenir.`;
        skipConflicts = true; btn.textContent = 'Çakışanları atlayarak kaydet'; btn.disabled = false; return;
      }
      toInsert = rows.filter((r) => !clash(r));
    }
    if (!warned) {
      const sc = sess.filter((s) => s.room === f.row.room_id && toInsert.some((r) => Date.parse(s.starts_at) < Date.parse(r.ends_at) && Date.parse(s.ends_at) > Date.parse(r.starts_at)));
      if (sc.length) {
        $('#alErr').innerHTML = `Uyarı: bu salonda aynı saatlerde kurs / atölye seansı var (${sc.slice(0, 3).map((s) => `${esc(s.title)} ${esc(dayLabel(ymd(s.starts_at)))} ${hm(s.starts_at)}`).join('; ')}${sc.length > 3 ? '…' : ''}). Kaydet’e yeniden basarsanız kayıt yine de eklenir.`;
        warned = true; btn.textContent = 'Yine de kaydet'; btn.disabled = false; return;
      }
    }
  }

  let error;
  if (editing) {
    ({ error } = await sb.from('hall_allocs').update(rows[0]).eq('id', editing.id));
    if (!error && $('#alSeries')?.checked) {
      const { starts_at, ends_at, all_day, ...rest } = rows[0];
      ({ error } = await sb.from('hall_allocs').update(rest).eq('series_id', editing.series_id).gt('starts_at', editing.starts_at));
    }
  } else {
    const series = toInsert.length > 1 ? crypto.randomUUID() : null;
    ({ error } = await sb.from('hall_allocs').insert(toInsert.map((r) => ({ ...r, series_id: series }))));
  }
  btn.disabled = false;
  if (error) { $('#alErr').textContent = dbErr(error); return; }
  modal.classList.remove('open');
  toast(editing ? 'Kayıt güncellendi.' : toInsert.length > 1 ? `${toInsert.length} kayıt eklendi.` : 'Kayıt eklendi.');
  await loadMonth(); render(); trackBadge();
}

async function del() {
  const b = $('#alDel');
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Silinsin mi? Tekrar basın'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Sil'; }, 4000); return; }
  let q = sb.from('hall_allocs').delete();
  q = $('#alSeries')?.checked ? q.eq('series_id', editing.series_id).gte('starts_at', editing.starts_at) : q.eq('id', editing.id);
  const { error } = await q;
  if (error) { $('#alErr').textContent = dbErr(error); return; }
  modal.classList.remove('open');
  toast('Kayıt silindi.');
  await loadMonth(); render(); trackBadge();
}

/* ---------- CSV ---------- */
function csv() {
  const list = filtered();
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const tri = (v, y, n) => (v === true ? y : v === false ? n : '');
  const head = ['Tarih', 'Gün', 'Giriş', 'Çıkış', 'Salon', 'Tür', 'Grup', 'Durum', 'Etkinlik', 'Kurum', 'Yetkili', 'Telefon', 'E-posta', 'Teknik', 'Sözleşme', 'Etkinlik ücreti', 'Salon ücreti', 'Ücret (TL)', 'Vergi / T.C. no', 'Tahakkuk no', 'Tahakkuk tutarı', 'Tahakkuk tarihi', 'Son ödeme', 'Ödenen', 'Ödeme tarihi', 'Tahakkuk durumu', 'Notlar', 'Eksik'];
  const lines = list.map((a) => {
    const t = typeOf(a), d = ymd(a.starts_at);
    return [d.split('-').reverse().join('.'), dayLabel(d).split(' ').at(-1), a.all_day ? 'Tüm gün' : hm(a.starts_at), a.all_day ? '' : hm(a.ends_at), roomName(a), t.name, GRP[t.grp], ST[a.status],
      a.title, a.org_name, a.contact_name, a.contact_phone, a.contact_email, tri(a.tech_needed, 'Teknik isteniyor', 'Teknik istenmiyor'), a.contract_done ? 'Sözleşme alındı' : 'Sözleşme alınmadı',
      tri(a.event_paid, 'Etkinlik ücretli', 'Etkinlik ücretsiz'), tri(a.hall_paid, 'Salon ücretli', 'Salon ücretsiz'), a.fee != null ? String(a.fee).replace('.', ',') : '',
      a.payer_tax_no, a.accrual_no, a.accrual_amount != null ? String(a.accrual_amount).replace('.', ',') : '', a.accrual_date ? a.accrual_date.split('-').reverse().join('.') : '',
      a.accrual_due ? a.accrual_due.split('-').reverse().join('.') : '', a.paid_amount != null ? String(a.paid_amount).replace('.', ',') : '', a.paid_date ? a.paid_date.split('-').reverse().join('.') : '',
      a.hall_paid ? FIN[finState(a)][1] : '', a.notes, missing(a, t).join(', ')].map(cell).join(';');
  });
  const blob = new Blob(['﻿' + [head.map(cell).join(';'), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = `salon-tahsisleri-${ym}.csv`; document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- olaylar ---------- */
const shiftMonth = async (n) => {
  const [y, m] = ym.split('-').map(Number), d = new Date(Date.UTC(y, m - 1 + n, 1));
  ym = d.toISOString().slice(0, 7);
  $('#trBody').innerHTML = '<p class="muted" style="padding:20px">Yükleniyor…</p>';
  if (await loadMonth()) render();
};
$('#trPrev').addEventListener('click', () => shiftMonth(-1));
$('#trNext').addEventListener('click', () => shiftMonth(1));
$('#trToday').addEventListener('click', () => { ym = ymd(Date.now()).slice(0, 7); shiftMonth(0); });
$('#trView').addEventListener('click', (e) => {
  const b = e.target.closest('[data-v]'); if (!b) return;
  view = b.dataset.v;
  document.querySelectorAll('#trView button').forEach((x) => x.classList.toggle('on', x === b));
  render();
});
$('#trFilters').addEventListener('change', () => render());
$('#trQ').addEventListener('input', () => render());
$('#trNew').addEventListener('click', () => openForm(null, { day: ym === ymd(Date.now()).slice(0, 7) ? ymd(Date.now()) : `${ym}-01` }));
$('#trCsv').addEventListener('click', csv);
$('#trPrint').addEventListener('click', () => { document.body.classList.add('print-track'); window.print(); });
window.addEventListener('afterprint', () => document.body.classList.remove('print-track'));

bindFin($('#trBody'));
$('#trBody').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('.bc')) e.target.click(); });
$('#trBody').addEventListener('click', async (e) => {
  if (e.target.closest('a[href^="tel:"]')) return;
  const cm = e.target.closest('[data-cmt]');
  if (cm) { e.stopPropagation(); const a = allocs.find((x) => x.id === +cm.dataset.cmt); if (a) { focusNotes = true; openForm(a); } return; }
  const tog = e.target.closest('[data-tog]');
  if (tog) { e.stopPropagation(); quickToggle(tog); return; }
  const add = e.target.closest('[data-new]');
  if (add) { e.stopPropagation(); const [day, room] = add.dataset.new.split('|'); if (!canEdit(room === DIS ? null : +room)) return; openForm(null, { day, room: room === DIS ? 'place' : +room }); return; }
  const it = e.target.closest('[data-a]');
  if (it) { const a = allocs.find((x) => x.id === +it.dataset.a); if (a) openForm(a); return; }
  const ts_ = e.target.closest('[data-tsave]');
  if (ts_) {
    const tr = ts_.closest('tr'), v = (k) => tr.querySelector(`[data-f=${k}]`);
    const { error } = await sb.from('hall_alloc_types').update({ name: v('name').value.trim(), grp: v('grp').value, color: v('color').value, sort: +v('sort').value || 0, is_active: v('is_active').checked }).eq('id', +ts_.dataset.tsave);
    if (error) return toast(errMsg(error), 'err');
    toast('Tür kaydedildi.'); await loadBase(); render(); return;
  }
  const pd = e.target.closest('[data-pdel]');
  if (pd) {
    if (pd.dataset.sure !== '1') { pd.dataset.sure = '1'; pd.textContent = 'Kaldır?'; setTimeout(() => { pd.dataset.sure = ''; pd.textContent = '×'; }, 3000); return; }
    const { error } = await sb.rpc('hall_editor_remove', { p_id: +pd.dataset.pdel });
    if (error) return toast(errMsg(error), 'err');
    toast('Sahne yetkisi kaldırıldı.'); renderPerm(); return;
  }
  const td = e.target.closest('[data-tdel]');
  if (td) {
    const { error } = await sb.from('hall_alloc_types').delete().eq('id', +td.dataset.tdel);
    if (error) return toast(error.code === '23503' ? 'Bu tür kayıtlarda kullanılıyor; pasif yapın.' : errMsg(error), 'err');
    toast('Tür silindi.'); await loadBase(); render(); return;
  }
  if (e.target.closest('#tnAdd')) {
    const name = $('#tnName').value.trim();
    if (name.length < 2) return toast('Tür adını yazın.', 'err');
    const { error } = await sb.from('hall_alloc_types').insert({ name, grp: $('#tnGrp').value, color: $('#tnColor').value, sort: +$('#tnSort').value || 0 });
    if (error) return toast(errMsg(error), 'err');
    toast('Tür eklendi.'); await loadBase(); render();
  }
});

$('#alForm').addEventListener('submit', save);
$('#alRoom').addEventListener('change', () => { togglePlace(); warned = false; skipConflicts = false; $('#alSave').textContent = 'Kaydet'; });
$('#alAllDay').addEventListener('change', toggleAllDay);
$('#alHallPaid').addEventListener('change', toggleFee);
$('#alRepeat').addEventListener('change', () => { $('#alRepeatBox').style.display = $('#alRepeat').checked ? '' : 'none'; updateRepeatInfo(); });
$('#alDay').addEventListener('change', () => { if (!$('#alRepeat').checked) fillWd($('#alDay').value); updateRepeatInfo(); });
['#alUntil', '#alWd'].forEach((s) => $(s).addEventListener('change', updateRepeatInfo));
$('#alForm').addEventListener('input', (e) => { if (!['alNotes'].includes(e.target.id) && (warned || skipConflicts)) { warned = false; skipConflicts = false; $('#alSave').textContent = 'Kaydet'; $('#alErr').innerHTML = ''; } });
$('#alDel').addEventListener('click', del);
$('#alCopy').addEventListener('click', () => { const a = editing; openForm(null, { copy: a, day: ymd(a.starts_at) }); });
modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('[data-close]')) modal.classList.remove('open'); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') modal.classList.remove('open'); });
