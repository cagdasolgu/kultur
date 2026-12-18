// Yönetim paneli: Yıllık Etkinlik Planı (kalite dokümanı H3.01.F01 "Etkinlik Programı")
// Ay ay listelenir; her ay dokümanın Excel şablonuyla indirilir (assets/xlsx-sablon.js).
import { sb, $, esc, errMsg, toast } from './lib.js?v=100';
import { buildProgramXlsx } from './xlsx-sablon.js?v=100';
import { openChecklist, checkCounts } from './kontrol-listesi.js?v=100';

export const AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const GUNLER = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const ST = { planlandi: ['Planlandı', 'yedek'], gerceklesti: ['Gerçekleşti', 'kayitli'], ertelendi: ['Ertelendi', 'warn'], iptal: ['İptal', 'iptal'] };
const modal = $('#planModal');
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
let year = +today.slice(0, 4), month = +today.slice(5, 7) - 1;
let items = [], editing = null, offices = [], counts = new Map();

const pad = (n) => String(n).padStart(2, '0');
export const trDate = (d) => d.split('-').reverse().join('.');
const dow = (d) => GUNLER[new Date(`${d}T12:00:00Z`).getUTCDay()];
const monthStart = (y, m) => `${y}-${pad(m + 1)}-01`;
const monthEnd = (y, m) => `${y}-${pad(m + 1)}-${pad(new Date(Date.UTC(y, m + 1, 0)).getUTCDate())}`;
const inMonth = (x, y, m) => x.plan_date <= monthEnd(y, m) && (x.end_date || x.plan_date) >= monthStart(y, m);
/** Dokümandaki "ETKİNLİĞİN YAPILACAĞI TARİH" metni */
export function dateText(x) {
  const t = x.time_text ? ` ${x.time_text}` : '';
  if (x.end_date && x.end_date !== x.plan_date) return `${trDate(x.plan_date)} - ${trDate(x.end_date)}${t}`;
  return `${trDate(x.plan_date)} ${dow(x.plan_date)}${t}`;
}

export async function openPlan() {
  await Promise.all([loadLists(), load()]);   // bürolar başka sekmede değişmiş olabilir
}
async function load() {
  $('#plYear').textContent = year;
  $('#plBody').innerHTML = '<p class="muted" style="padding:20px">Yükleniyor…</p>';
  const { data, error } = await sb.from('plan_items').select('*').lte('plan_date', `${year}-12-31`)
    .or(`end_date.gte.${year}-01-01,and(end_date.is.null,plan_date.gte.${year}-01-01)`).order('plan_date').order('id');
  if (error) { $('#plBody').innerHTML = `<p class="empty">${esc(errMsg(error))}</p>`; return; }
  items = data || [];
  render();
  await refreshCounts();
}
async function refreshCounts() {
  counts = await checkCounts(items.map((x) => x.id));
  render();
}
async function loadLists() {
  const [r, v, o, of] = await Promise.all([
    sb.from('rooms').select('name,venues(name)'), sb.from('venues').select('name').eq('is_active', true),
    sb.from('plan_items').select('place').limit(2000),
    sb.from('offices').select('id,name,manager_name,sort,departments(name)').order('sort').order('name'),
  ]);
  const places = new Set([...(v.data || []).map((x) => x.name), ...(r.data || []).map((x) => `${x.venues?.name} - ${x.name}`), ...(o.data || []).map((x) => x.place)].filter(Boolean));
  $('#pmPlaces').innerHTML = [...places].sort((a, b) => a.localeCompare(b, 'tr')).map((p) => `<option value="${esc(p)}">`).join('');
  offices = of.data || [];
  fillOfficeSelect();
  if (items.length) render();
}
function fillOfficeSelect(sel = $('#pmOffice').value, legacy = '') {
  $('#pmOffice').innerHTML = '<option value="">Seçiniz</option>' + offices.map((x) => `<option value="${x.id}">${esc(x.name)}${x.manager_name ? ` — ${esc(x.manager_name)}` : ''}</option>`).join('')
    + (legacy ? `<option value="legacy" selected>${esc(legacy)} (eski kayıt)</option>` : '');
  if (sel && !legacy) $('#pmOffice').value = sel;
}
const officeOf = (x) => offices.find((o) => o.id === x.office_id);
const officeText = (x) => officeOf(x)?.name || x.office || '';

function render() {
  $('#plMonths').innerHTML = AYLAR.map((a, i) => {
    const mi = items.filter((x) => x.status !== 'iptal' && inMonth(x, year, i)), n = mi.length;
    const now = `${year}-${pad(i + 1)}` === today.slice(0, 7);
    return `<button type="button" class="pl-m ${i === month ? 'on' : ''} ${now ? 'now' : ''}" data-m="${i}"><b>${a}</b><span>${n ? `${n} etkinlik` : '—'}</span></button>`;
  }).join('');
  requestAnimationFrame(() => { const on = $('#plMonths .pl-m.on'), w = $('#plMonths'); if (on && w.scrollWidth > w.clientWidth) w.scrollTo({ left: on.offsetLeft - (w.clientWidth - on.offsetWidth) / 2, behavior: 'smooth' }); });
  const list = items.filter((x) => inMonth(x, year, month));
  const active = list.filter((x) => x.status !== 'iptal');
  $('#plXlsx').textContent = `Excel indir (${AYLAR[month]} ${year})`;
  $('#plBody').innerHTML = `<div class="pl-head"><h3>${AYLAR[month]} ${year} <small>${active.length} etkinlik</small></h3>
      <button class="btn sm ghost" data-add="1">+ Bu aya etkinlik ekle</button></div>
    <div class="table-wrap"><table class="pl-table">
      <thead><tr><th style="width:48px">Sıra</th><th>Etkinliğin yapılacağı tarih</th><th>Etkinliğin adı</th><th>Etkinliğin yapılacağı alan</th><th>Sorumlu büro</th><th>Açıklamalar</th><th style="width:120px">Kontrol listesi</th><th>Durum</th></tr></thead>
      <tbody>${list.map((x, i) => `<tr data-id="${x.id}" class="${x.status === 'iptal' ? 'pl-cancel' : ''}" tabindex="0">
        <td>${x.status === 'iptal' ? '—' : active.indexOf(x) + 1}</td>
        <td style="min-width:150px">${esc(dateText(x))}</td>
        <td><b>${esc(x.title)}</b></td>
        <td>${esc(x.place || '')}</td>
        <td>${esc(officeText(x))}${officeOf(x)?.manager_name ? `<div class="muted" style="font-size:12px">${esc(officeOf(x).manager_name)}</div>` : ''}</td>
        <td style="white-space:normal;max-width:260px">${esc(x.notes || '')}</td>
        <td>${ckPill(x)}</td>
        <td><span class="status ${ST[x.status][1]}">${ST[x.status][0]}</span></td></tr>`).join('')
        || `<tr><td colspan="8" class="empty" style="padding:28px;text-align:center">${AYLAR[month]} ayı için henüz plan yok. “+ Bu aya etkinlik ekle” ile başlayın.</td></tr>`}</tbody>
    </table></div>
    <div class="pl-cards">${list.map((x) => planCard(x)).join('') || `<p class="pl-empty">${AYLAR[month]} ayı için henüz plan yok.<br>“+ Ekle” ile başlayın.</p>`}</div>
    <p class="muted pl-note" style="font-size:12px;margin-top:8px">Excel, kalite dokümanı H3.01.F01 “Etkinlik Programı” şablonuyla oluşturulur. İptal edilen etkinlikler Excel'e yazılmaz; ertelenenler “Ertelendi” notuyla yazılır. Katılım sayıları, değerlendirmeler ve kontrol listeleri bu dosyalara yazılmaz. Aynı adlı etkinlik ertesi yıl plana eklendiğinde kontrol listesi otomatik kopyalanır.</p>`;
}

/** Mobil: tablo yerine kart (tarih kutusu + başlık, saat/alan, büro, açıklama, durum ve kontrol listesi) */
const AY3 = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
const GUN3 = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
function planCard(x) {
  const d = new Date(`${x.plan_date}T12:00:00`), e = x.end_date && x.end_date !== x.plan_date ? new Date(`${x.end_date}T12:00:00`) : null;
  const day = e ? `${d.getDate()}–${e.getDate()}` : String(d.getDate());
  const mon = e && e.getMonth() !== d.getMonth() ? `${AY3[d.getMonth()]}–${AY3[e.getMonth()]}` : AY3[d.getMonth()];
  const sub = e ? `${Math.round((e - d) / 864e5) + 1} gün` : GUN3[d.getDay()];
  const mgr = officeOf(x)?.manager_name;
  return `<article class="pl-card st-${x.status}" data-id="${x.id}" tabindex="0">
    <div class="plc-date"><b class="${day.length > 3 ? 'long' : ''}">${day}</b><span class="${mon.length > 3 ? 'long' : ''}">${mon}</span><small>${sub}</small></div>
    <div class="plc-body">
      <h4>${esc(x.title)}</h4>
      ${x.time_text || x.place ? `<div class="plc-line">${[x.time_text ? `<span class="plc-time">${esc(x.time_text)}</span>` : '', x.place ? esc(x.place) : ''].filter(Boolean).join(' · ')}</div>` : ''}
      ${officeText(x) ? `<div class="plc-line plc-off">${esc(officeText(x))}${mgr ? ` — ${esc(mgr)}` : ''}</div>` : ''}
      ${x.notes ? `<div class="plc-note">${esc(x.notes)}</div>` : ''}
      <div class="plc-foot"><span class="status ${ST[x.status][1]}">${ST[x.status][0]}</span><span class="plc-ck">Kontrol listesi ${ckPill(x)}</span></div>
    </div>
  </article>`;
}

/** Kontrol listesi ilerlemesi: tamamlanan / toplam */
function ckPill(x) {
  const c = counts.get(x.id);
  if (!c || !c.total) return `<button type="button" class="ck-pill empty" data-ck="${x.id}">+ Oluştur</button>`;
  const full = c.done === c.total;
  return `<button type="button" class="ck-pill ${full ? 'full' : ''}" data-ck="${x.id}" title="Kontrol listesini aç"><i style="--p:${Math.round((c.done / c.total) * 100)}%"></i>${c.done}/${c.total}</button>`;
}
function openCk(x) {
  openChecklist({ id: x.id, title: x.title, dateText: dateText(x), place: x.place, office: officeText(x), plan_date: x.plan_date }, refreshCounts);
}

/* ---------- form ---------- */
function openForm(x = null, preset = {}) {
  editing = x;
  const src = x || preset.copy || null;
  $('#pmTitle').textContent = x ? 'Etkinliği düzenle' : preset.copy ? 'Etkinliği kopyala' : 'Etkinlik ekle';
  const def = `${year}-${pad(month + 1)}` === today.slice(0, 7) ? today : monthStart(year, month);
  $('#pmDate').value = src?.plan_date || def; $('#pmEnd').value = src?.end_date || ''; $('#pmTime').value = src?.time_text || '';
  $('#pmTitleI').value = src?.title || ''; $('#pmPlace').value = src?.place || '';
  if (src?.office_id) fillOfficeSelect(String(src.office_id)); else fillOfficeSelect('', src?.office || '');
  $('#pmNotes').value = src?.notes || ''; $('#pmStatus').value = x?.status || 'planlandi';
  $('#pmDel').style.display = x ? '' : 'none'; $('#pmCopy').style.display = x ? '' : 'none'; $('#pmCheck').style.display = x ? '' : 'none';
  $('#pmDel').textContent = 'Sil'; $('#pmDel').dataset.sure = '';
  $('#pmErr').textContent = '';
  modal.classList.add('open');
  setTimeout(() => $('#pmTitleI').focus(), 50);
}
$('#pmForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = (s) => $(s).value.trim();
  const row = { plan_date: v('#pmDate'), end_date: v('#pmEnd') || null, time_text: v('#pmTime') || null, title: v('#pmTitleI'),
    place: v('#pmPlace') || null, notes: v('#pmNotes') || null, status: $('#pmStatus').value };
  const ov = $('#pmOffice').value;
  if (ov !== 'legacy') { const o = offices.find((x) => x.id === +ov); row.office_id = o?.id ?? null; row.office = o?.name ?? null; }
  if (!row.plan_date) return ($('#pmErr').textContent = 'Tarihi seçin.');
  if (row.title.length < 2) return ($('#pmErr').textContent = 'Etkinliğin adını yazın.');
  if (row.end_date && row.end_date < row.plan_date) return ($('#pmErr').textContent = 'Bitiş tarihi başlangıçtan önce olamaz.');
  if (row.end_date === row.plan_date) row.end_date = null;
  const { error } = editing ? await sb.from('plan_items').update(row).eq('id', editing.id) : await sb.from('plan_items').insert(row);
  if (error) return ($('#pmErr').textContent = errMsg(error));
  modal.classList.remove('open');
  toast(editing ? 'Etkinlik güncellendi.' : 'Etkinlik plana eklendi.');
  const y = +row.plan_date.slice(0, 4), m = +row.plan_date.slice(5, 7) - 1;
  if (y === year) month = m; else { year = y; month = m; }
  await load();
});
$('#pmDel').addEventListener('click', async () => {
  const b = $('#pmDel');
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Silinsin mi? Tekrar basın'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Sil'; }, 4000); return; }
  const { error } = await sb.from('plan_items').delete().eq('id', editing.id);
  if (error) return ($('#pmErr').textContent = errMsg(error));
  modal.classList.remove('open'); toast('Etkinlik plandan silindi.'); await load();
});
$('#pmCopy').addEventListener('click', () => { const x = editing; openForm(null, { copy: x }); });
$('#pmCheck').addEventListener('click', () => { const x = editing; modal.classList.remove('open'); openCk(x); });
modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('[data-close]')) modal.classList.remove('open'); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') modal.classList.remove('open'); });

/* ---------- gezinme ---------- */
$('#plPrev').addEventListener('click', () => { year--; load(); });
$('#plNext').addEventListener('click', () => { year++; load(); });
$('#plMonths').addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if (!b) return; month = +b.dataset.m; render(); });
/* İndir menüsü (mobilde tek düğme altında) */
const setDl = (on) => { $('#plDl').classList.toggle('open', on); $('#plDlBtn').setAttribute('aria-expanded', String(on)); };
$('#plDlBtn').addEventListener('click', (e) => { e.stopPropagation(); setDl(!$('#plDl').classList.contains('open')); });
document.addEventListener('click', (e) => { if (!e.target.closest('#plDlBtn')) setDl(false); });
$('#plNew').addEventListener('click', () => openForm());
$('#plBody').addEventListener('click', (e) => {
  if (e.target.closest('[data-add]')) return openForm();
  const ck = e.target.closest('[data-ck]'); if (ck) return openCk(items.find((x) => x.id === +ck.dataset.ck));
  const tr = e.target.closest('tr[data-id], .pl-card[data-id]'); if (tr) openForm(items.find((x) => x.id === +tr.dataset.id));
});
$('#plBody').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.target.closest('button')) { const tr = e.target.closest('tr[data-id], .pl-card[data-id]'); if (tr) openForm(items.find((x) => x.id === +tr.dataset.id)); } });

/* ---------- Excel (kalite dokümanı şablonu) ---------- */
$('#plXlsx').addEventListener('click', async () => {
  const b = $('#plXlsx'), label = b.textContent;
  const rows = items.filter((x) => x.status !== 'iptal' && inMonth(x, year, month)).map((x) => ({
    date: dateText(x), title: x.title, place: x.place || '', office: officeText(x),
    notes: [x.status === 'ertelendi' ? 'Ertelendi' : '', x.notes || ''].filter(Boolean).join(' – '),
  }));
  b.disabled = true; b.textContent = 'Hazırlanıyor…';
  try {
    const blob = await buildProgramXlsx({ month: AYLAR[month].toLocaleUpperCase('tr'), year, date: trDate(today), rows });
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = `Etkinlik-Programi-${year}-${pad(month + 1)}-${AYLAR[month]}.xlsx`; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast(`${AYLAR[month]} ${year} etkinlik programı indirildi${rows.length ? '' : ' (boş şablon)'}.`);
  } catch (err) { toast(errMsg(err), 'err'); }
  b.disabled = false; b.textContent = label;
});
/* Yılın tamamı: CSV (Excel'de açılır) */
$('#plCsv').addEventListener('click', () => {
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['Ay', 'Tarih', 'Etkinliğin adı', 'Etkinliğin yapılacağı alan', 'Sorumlu büro', 'Büro sorumlusu', 'Açıklamalar', 'Durum'];
  const lines = items.map((x) => [AYLAR[+x.plan_date.slice(5, 7) - 1], dateText(x), x.title, x.place, officeText(x), officeOf(x)?.manager_name || '', x.notes, ST[x.status][0]].map(cell).join(';'));
  const blob = new Blob(['﻿' + [head.map(cell).join(';'), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = `Yillik-Etkinlik-Plani-${year}.csv`; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
});

/* ---------- PDF / yazdır: dokümanla aynı düzende yazdırma sayfası ---------- */
function monthRows() {
  return items.filter((x) => x.status !== 'iptal' && inMonth(x, year, month)).map((x) => ({
    date: dateText(x), title: x.title, place: x.place || '', office: officeText(x),
    notes: [x.status === 'ertelendi' ? 'Ertelendi' : '', x.notes || ''].filter(Boolean).join(' – '),
  }));
}
$('#plPdf').addEventListener('click', () => {
  const rows = monthRows(), n = Math.max(20, rows.length);
  $('#plPrint').innerHTML = `<div class="pp-doc">
    <table class="pp-head"><tr>
      <td class="pp-logo"><img src="assets/sablon/logo.jpg" alt="Nilüfer Belediyesi"></td>
      <td class="pp-title">ETKİNLİK PROGRAMI</td>
      <td class="pp-meta"><div><span>Tarih</span>: ${trDate(today)}</div><div><span>Sayfa No</span>: 1</div><div><span>Revizyon No</span>:</div><div><span>Revizyon Tarihi</span>:</div></td>
    </tr><tr><td colspan="3" class="pp-month">Program Ay / Yıl : ${AYLAR[month].toLocaleUpperCase('tr')} / ${year}</td></tr></table>
    <table class="pp-table"><thead><tr><th style="width:5%">SIRA NO</th><th style="width:14%">ETKİNLİĞİN YAPILACAĞI TARİH</th><th style="width:22%">ETKİNLİĞİN ADI</th>
      <th style="width:19%">ETKİNLİĞİN YAPILACAĞI ALAN</th><th style="width:17%">SORUMLU BÜRO</th><th style="width:23%">AÇIKLAMALAR</th></tr></thead>
      <tbody>${Array.from({ length: n }, (_, i) => { const x = rows[i] || {}; return `<tr><td>${i + 1}</td><td>${esc(x.date || '')}</td><td>${esc(x.title || '')}</td><td>${esc(x.place || '')}</td><td>${esc(x.office || '')}</td><td>${esc(x.notes || '')}</td></tr>`; }).join('')}</tbody></table>
    <div class="pp-foot"><span>H3.01.F01</span><span>Rev.:11.11.2021/2</span></div></div>`;
  document.body.classList.add('print-plan');
  const img = $('#plPrint img');
  const go = () => { document.title = `Etkinlik Programı ${AYLAR[month]} ${year}`; window.print(); };
  img.complete ? go() : (img.onload = img.onerror = go);
});
window.addEventListener('afterprint', () => { document.body.classList.remove('print-plan'); document.title = 'Yönetim Paneli | Nilüfer Belediyesi Etkinlikler'; });
