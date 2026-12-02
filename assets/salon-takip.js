// Yönetim paneli: Salon Takip Çizelgesi (birim içi salon tahsis listesi)
import { sb, $, esc, errMsg, toast } from './lib.js?v=29';

const TZ = { timeZone: 'Europe/Istanbul' };
const GRP = { belediye: 'Belediye', dis: 'Dış kurum', kapali: 'Kapalı / rezerve' };
const ST = { kesin: 'Kesin', opsiyon: 'Opsiyon', iptal: 'İptal' };
const WD = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const OTHER = 'other';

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
let loadedRooms = false;
const modal = $('#allocModal');

/* ---------- yardımcılar ---------- */
const typeOf = (a) => types.find((t) => t.id === a.type_id) || { name: '?', grp: 'dis', color: '#64748b' };
const roomOf = (id) => rooms.find((r) => r.id === id);
const roomName = (a) => (a.room_id ? (() => { const r = roomOf(a.room_id); return r ? `${r.name} — ${r.venues?.name || ''}` : 'Salon'; })() : a.place || 'Dış mekân');
const trackRooms = () => rooms.filter((r) => r.in_tracker);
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
    if (a.hall_paid && !a.payment_done) m.push('Tahsilat');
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
    sb.from('rooms').select('id,name,capacity,in_tracker,tahsis_open,sort,venue_id,venues(name,sort)'),
    sb.from('hall_alloc_types').select('*').order('sort').order('name'),
  ]);
  rooms = (r.data || []).sort((x, y) => (x.venues?.sort ?? 0) - (y.venues?.sort ?? 0) || (x.venues?.name || '').localeCompare(y.venues?.name || '', 'tr') || x.sort - y.sort || x.name.localeCompare(y.name, 'tr'));
  types = t.data || [];
  loadedRooms = true;
}
async function loadMonth() {
  const { first, next } = monthBounds();
  const from = ts(first, '00:00').toISOString(), to = ts(next, '00:00').toISOString();
  const [a, s] = await Promise.all([
    sb.from('hall_allocs').select('*').lt('starts_at', to).gt('ends_at', from).order('starts_at').limit(3000),
    sb.from('sessions').select('id,starts_at,ends_at,room_id,workshops(title,room_id)').lt('starts_at', to).gt('ends_at', from).limit(5000),
  ]);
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
  $('#trFilters').style.display = view === 'types' ? 'none' : '';
  ({ grid: renderGrid, list: renderList, sum: renderSum, types: renderTypes })[view]();
}

function itemHtml(a) {
  const t = typeOf(a), miss = missing(a, t);
  const who = a.title || a.org_name || '';
  return `<button type="button" class="tr-it ${a.status}" style="--c:${t.color}" data-a="${a.id}" title="${esc(`${t.name} · ${timeText(a)}${who ? ' · ' + who : ''}${a.org_name && a.title ? ' · ' + a.org_name : ''}${miss.length ? '\nEksik: ' + miss.join(', ') : ''}`)}">
    <span class="tr-t">${timeText(a)}${a.status === 'opsiyon' ? ' · <u>Opsiyon</u>' : ''}${a.status === 'iptal' ? ' · İptal' : ''}${miss.length ? ' <i class="tr-warn">!</i>' : ''}</span>
    <b>${esc(t.name)}</b>${who ? `<span class="tr-w">${esc(who)}</span>` : ''}</button>`;
}
function renderGrid() {
  const { days } = monthBounds();
  const cols = trackRooms(), list = filtered(), colIds = new Set(cols.map((r) => r.id));
  const showSess = $('#trShowSess').checked, today = ymd(Date.now());
  if (!cols.length) {
    $('#trBody').innerHTML = '<p class="empty">Takip çizelgesinde gösterilecek salon seçilmemiş. “Salon Tahsisi → Salonlar” bölümünden “Takip çizelgesinde” kutusunu işaretleyin.</p>';
    return;
  }
  const head = `<tr><th class="tr-day">Gün</th>${cols.map((r) => `<th><b>${esc(r.name)}</b><small>${esc(r.venues?.name || '')}</small></th>`).join('')}<th><b>Diğer salonlar</b><small>ve dış mekân</small></th></tr>`;
  const rows = days.map((d) => {
    const wd = wdIdx(d), we = wd >= 5;
    const dayAllocs = list.filter((a) => overlapsDay(a, d));
    const cell = (rid) => {
      const items = dayAllocs.filter((a) => (rid === OTHER ? !a.room_id || !colIds.has(a.room_id) : a.room_id === rid));
      const ss = showSess && rid !== OTHER ? sess.filter((s) => s.room === rid && overlapsDay(s, d)) : [];
      const merged = [...items.map((a) => ({ at: a.starts_at, h: rid === OTHER ? itemHtml(a).replace('<b>', `<span class="tr-room">${esc(roomName(a))}</span><b>`) : itemHtml(a) })),
        ...ss.map((s) => ({ at: s.starts_at, h: `<div class="tr-sess" title="Kurs / atölye seansı">${hm(s.starts_at)}–${hm(s.ends_at)} · ${esc(s.title)}</div>` }))]
        .sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
      return `<td class="tr-cell" data-day="${d}" data-room="${rid}">${merged.map((x) => x.h).join('')}<button type="button" class="tr-add" data-new="${d}|${rid}" aria-label="Kayıt ekle">+</button></td>`;
    };
    return `<tr class="${we ? 'we' : ''}${d === today ? ' today' : ''}"><th class="tr-day">${esc(dayLabel(d))}</th>${cols.map((r) => cell(r.id)).join('')}${cell(OTHER)}</tr>`;
  }).join('');
  const legend = types.filter((t) => list.some((a) => a.type_id === t.id)).map((t) => `<span><i class="dot" style="background:${t.color}"></i>${esc(t.name)}</span>`).join('');
  $('#trBody').innerHTML = `<div class="tr-legend">${legend}<span><i class="dot tr-dash"></i>Opsiyon</span><span><i class="tr-warn">!</i> Eksik bilgi</span></div>
    <div class="table-wrap tr-wrap"><table class="tr-grid"><thead>${head}</thead><tbody>${rows}</tbody></table></div>`;
}

const yesNo = (v, y, n) => (v === true ? y : v === false ? n : '<span class="muted">—</span>');
function renderList() {
  const list = filtered();
  $('#trBody').innerHTML = `<p class="muted" style="margin-bottom:8px">${list.length} kayıt</p><div class="table-wrap"><table class="tr-list">
    <thead><tr><th>Tarih</th><th>Salon</th><th>Tür</th><th>Etkinlik / kurum</th><th>Yetkili</th><th>Teknik</th><th>Sözleşme</th><th>Ücret</th><th>Tahsilat</th><th>Durum</th></tr></thead>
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
        <td style="font-size:12px">${a.hall_paid ? (a.payment_done ? '✓ Alındı' : '<span class="tr-no">Alınmadı</span>') : '<span class="muted">—</span>'}</td>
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
  const fees = list.filter((a) => a.hall_paid && a.fee != null);
  const got = fees.filter((a) => a.payment_done).reduce((s, a) => s + Number(a.fee), 0);
  const wait = fees.filter((a) => !a.payment_done).reduce((s, a) => s + Number(a.fee), 0);
  const byGrp = (g) => list.filter((a) => typeOf(a).grp === g).length;
  $('#trBody').innerHTML = `
    <div class="stats tr-stats">
      <div class="stat"><b>${list.length}</b><span>Toplam kayıt (iptaller hariç)</span></div>
      <div class="stat"><b>${byGrp('belediye')} / ${byGrp('dis')} / ${byGrp('kapali')}</b><span>Belediye / dış kurum / kapalı</span></div>
      <div class="stat"><b>${money(got)}</b><span>Tahsil edilen salon ücreti</span></div>
      <div class="stat"><b>${money(wait)}</b><span>Bekleyen tahsilat</span></div>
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

function fillRoomSelect(sel) {
  const tr = trackRooms(), other = rooms.filter((r) => !r.in_tracker);
  const o = (r) => `<option value="${r.id}">${esc(r.venues?.name || '')} — ${esc(r.name)}</option>`;
  $('#alRoom').innerHTML = `<optgroup label="Takip çizelgesindeki salonlar">${tr.map(o).join('')}</optgroup>
    ${other.length ? `<optgroup label="Diğer salonlar">${other.map(o).join('')}</optgroup>` : ''}<option value="place">Salon dışı (yer yazın)</option>`;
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
function toggleFee() { $('#alFeeRow').style.display = $('#alHallPaid').value === '1' ? '' : 'none'; }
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
  $('#alTitle').textContent = a ? 'Kaydı düzenle' : copy ? 'Kaydı kopyala' : 'Yeni kayıt';
  $('#alSub').textContent = a ? `${longDay(ymd(a.starts_at))} · ${roomName(a)}` : '';
  fillRoomSelect(src ? (src.room_id || 'place') : preset.room && preset.room !== OTHER ? preset.room : (trackRooms()[0]?.id || 'place'));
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
  $('#alNotes').value = src?.notes || '';
  $('#alRepeatW').style.display = a ? 'none' : '';
  $('#alRepeat').checked = false; $('#alRepeatBox').style.display = 'none'; $('#alUntil').value = ''; fillWd(day); updateRepeatInfo();
  $('#alDel').style.display = a ? '' : 'none'; $('#alCopy').style.display = a ? '' : 'none';
  $('#alDel').textContent = 'Sil'; $('#alDel').dataset.sure = '';
  $('#alErr').innerHTML = ''; $('#alSave').textContent = 'Kaydet'; $('#alSave').disabled = false;
  $('#alExtra').innerHTML = '';
  toggleAllDay(); toggleFee();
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
      ${l.action === 'degistir' ? `<div class="muted">${Object.keys(l.changes).map((k) => esc(FL[k] || k)).join(', ')}</div>` : ''}</li>`).join('')}</ol></details>`;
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
  const head = ['Tarih', 'Gün', 'Giriş', 'Çıkış', 'Salon', 'Tür', 'Grup', 'Durum', 'Etkinlik', 'Kurum', 'Yetkili', 'Telefon', 'E-posta', 'Teknik', 'Sözleşme', 'Etkinlik ücreti', 'Salon ücreti', 'Ücret (TL)', 'Tahsilat', 'Notlar', 'Eksik'];
  const lines = list.map((a) => {
    const t = typeOf(a), d = ymd(a.starts_at);
    return [d.split('-').reverse().join('.'), dayLabel(d).split(' ').at(-1), a.all_day ? 'Tüm gün' : hm(a.starts_at), a.all_day ? '' : hm(a.ends_at), roomName(a), t.name, GRP[t.grp], ST[a.status],
      a.title, a.org_name, a.contact_name, a.contact_phone, a.contact_email, tri(a.tech_needed, 'Teknik isteniyor', 'Teknik istenmiyor'), a.contract_done ? 'Sözleşme alındı' : 'Sözleşme alınmadı',
      tri(a.event_paid, 'Etkinlik ücretli', 'Etkinlik ücretsiz'), tri(a.hall_paid, 'Salon ücretli', 'Salon ücretsiz'), a.fee != null ? String(a.fee).replace('.', ',') : '',
      a.hall_paid ? (a.payment_done ? 'Ödeme alındı' : 'Ödeme alınmadı') : '', a.notes, missing(a, t).join(', ')].map(cell).join(';');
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

$('#trBody').addEventListener('click', async (e) => {
  const it = e.target.closest('[data-a]');
  if (it) { const a = allocs.find((x) => x.id === +it.dataset.a); if (a) openForm(a); return; }
  const add = e.target.closest('[data-new]');
  if (add) { const [day, room] = add.dataset.new.split('|'); openForm(null, { day, room: room === OTHER ? 'place' : +room }); return; }
  const ts_ = e.target.closest('[data-tsave]');
  if (ts_) {
    const tr = ts_.closest('tr'), v = (k) => tr.querySelector(`[data-f=${k}]`);
    const { error } = await sb.from('hall_alloc_types').update({ name: v('name').value.trim(), grp: v('grp').value, color: v('color').value, sort: +v('sort').value || 0, is_active: v('is_active').checked }).eq('id', +ts_.dataset.tsave);
    if (error) return toast(errMsg(error), 'err');
    toast('Tür kaydedildi.'); await loadBase(); render(); return;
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
