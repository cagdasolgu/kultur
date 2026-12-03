// Yönetim paneli: Yıllık Etkinlik Planı (kalite dokümanı H3.01.F01 "Etkinlik Programı")
// Ay ay listelenir; her ay dokümanın Excel şablonuyla indirilir (assets/xlsx-sablon.js).
import { sb, $, esc, errMsg, toast } from './lib.js?v=44';
import { buildProgramXlsx, buildReportXlsx } from './xlsx-sablon.js?v=44';

const AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const GUNLER = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const ST = { planlandi: ['Planlandı', 'yedek'], gerceklesti: ['Gerçekleşti', 'kayitli'], ertelendi: ['Ertelendi', 'warn'], iptal: ['İptal', 'iptal'] };
const modal = $('#planModal');
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
let year = +today.slice(0, 4), month = +today.slice(5, 7) - 1;
let items = [], editing = null, loadedLists = false, offices = [], view = 'plan';
const num = (n) => Number(n || 0).toLocaleString('tr-TR');

const pad = (n) => String(n).padStart(2, '0');
const trDate = (d) => d.split('-').reverse().join('.');
const dow = (d) => GUNLER[new Date(`${d}T12:00:00Z`).getUTCDay()];
const monthStart = (y, m) => `${y}-${pad(m + 1)}-01`;
const monthEnd = (y, m) => `${y}-${pad(m + 1)}-${pad(new Date(Date.UTC(y, m + 1, 0)).getUTCDate())}`;
const inMonth = (x, y, m) => x.plan_date <= monthEnd(y, m) && (x.end_date || x.plan_date) >= monthStart(y, m);
/** Dokümandaki "ETKİNLİĞİN YAPILACAĞI TARİH" metni */
function dateText(x) {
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
  if (view === 'rep') return renderReport();
  $('#plMonths').innerHTML = AYLAR.map((a, i) => {
    const mi = items.filter((x) => x.status !== 'iptal' && inMonth(x, year, i)), n = mi.length;
    const att = mi.filter((x) => +x.plan_date.slice(5, 7) - 1 === i).reduce((t, x) => t + (x.attendance || 0), 0);
    const now = `${year}-${pad(i + 1)}` === today.slice(0, 7);
    return `<button type="button" class="pl-m ${i === month ? 'on' : ''} ${now ? 'now' : ''}" data-m="${i}"><b>${a}</b><span>${n ? `${n} etkinlik` : '—'}</span>${att ? `<em>${num(att)} kişi</em>` : ''}</button>`;
  }).join('');
  const list = items.filter((x) => inMonth(x, year, month));
  const active = list.filter((x) => x.status !== 'iptal');
  $('#plXlsx').textContent = `Excel indir (${AYLAR[month]} ${year})`;
  const mAtt = active.reduce((t, x) => t + (x.attendance || 0), 0);
  $('#plBody').innerHTML = `<div class="pl-head"><h3>${AYLAR[month]} ${year} <small>${active.length} etkinlik${mAtt ? ` · ${num(mAtt)} katılımcı` : ''}</small></h3>
      <button class="btn sm ghost" data-add="1">+ Bu aya etkinlik ekle</button></div>
    <div class="table-wrap"><table class="pl-table">
      <thead><tr><th style="width:48px">Sıra</th><th>Etkinliğin yapılacağı tarih</th><th>Etkinliğin adı</th><th>Etkinliğin yapılacağı alan</th><th>Sorumlu büro</th><th>Açıklamalar</th><th style="text-align:right">Katılım</th><th>Durum</th></tr></thead>
      <tbody>${list.map((x, i) => `<tr data-id="${x.id}" class="${x.status === 'iptal' ? 'pl-cancel' : ''}" tabindex="0">
        <td>${x.status === 'iptal' ? '—' : active.indexOf(x) + 1}</td>
        <td style="min-width:150px">${esc(dateText(x))}</td>
        <td><b>${esc(x.title)}</b></td>
        <td>${esc(x.place || '')}</td>
        <td>${esc(officeText(x))}${officeOf(x)?.manager_name ? `<div class="muted" style="font-size:12px">${esc(officeOf(x).manager_name)}</div>` : ''}</td>
        <td style="white-space:normal;max-width:260px">${esc(x.notes || '')}</td>
        <td style="text-align:right;white-space:nowrap">${x.attendance != null ? `<b>${num(x.attendance)}</b>` : x.status !== 'iptal' && (x.end_date || x.plan_date) < today ? '<span class="pl-miss">Girilmedi</span>' : '<span class="muted">—</span>'}</td>
        <td><span class="status ${ST[x.status][1]}">${ST[x.status][0]}</span></td></tr>`).join('')
        || `<tr><td colspan="8" class="empty" style="padding:28px;text-align:center">${AYLAR[month]} ayı için henüz plan yok. “+ Bu aya etkinlik ekle” ile başlayın.</td></tr>`}</tbody>
    </table></div>
    <p class="muted" style="font-size:12px;margin-top:8px">Excel, kalite dokümanı H3.01.F01 “Etkinlik Programı” şablonuyla oluşturulur. İptal edilen etkinlikler Excel'e yazılmaz; ertelenenler “Ertelendi” notuyla yazılır.</p>`;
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
  $('#pmAtt').value = x?.attendance ?? '';
  $('#pmDel').style.display = x ? '' : 'none'; $('#pmCopy').style.display = x ? '' : 'none';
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
  const av = $('#pmAtt').value.trim();
  row.attendance = av === '' ? null : Math.max(0, Math.round(+av));
  if (row.attendance != null && row.status === 'planlandi') row.status = 'gerceklesti';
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
modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('[data-close]')) modal.classList.remove('open'); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') modal.classList.remove('open'); });

/* ---------- gezinme ---------- */
$('#plPrev').addEventListener('click', () => { year--; load(); });
$('#plNext').addEventListener('click', () => { year++; load(); });
$('#plMonths').addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if (!b) return; month = +b.dataset.m; render(); });
$('#plNew').addEventListener('click', () => openForm());
$('#plBody').addEventListener('click', (e) => {
  if (e.target.closest('[data-add]')) return openForm();
  const tr = e.target.closest('tr[data-id]'); if (tr) openForm(items.find((x) => x.id === +tr.dataset.id));
});
$('#plBody').addEventListener('keydown', (e) => { if (e.key === 'Enter') { const tr = e.target.closest('tr[data-id]'); if (tr) openForm(items.find((x) => x.id === +tr.dataset.id)); } });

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
  const head = ['Ay', 'Tarih', 'Etkinliğin adı', 'Etkinliğin yapılacağı alan', 'Sorumlu büro', 'Büro sorumlusu', 'Açıklamalar', 'Durum', 'Katılımcı sayısı'];
  const lines = items.map((x) => [AYLAR[+x.plan_date.slice(5, 7) - 1], dateText(x), x.title, x.place, officeText(x), officeOf(x)?.manager_name || '', x.notes, ST[x.status][0], x.attendance ?? ''].map(cell).join(';'));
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

/* ---------- Katılım raporu ---------- */
$('#plView').addEventListener('click', (e) => {
  const b = e.target.closest('[data-v]'); if (!b) return;
  view = b.dataset.v;
  document.querySelectorAll('#plView button').forEach((x) => x.classList.toggle('on', x === b));
  $('#plPlanView').style.display = view === 'plan' ? '' : 'none';
  $('#plRepView').style.display = view === 'rep' ? '' : 'none';
  ['#plXlsx', '#plPdf', '#plNew'].forEach((s) => ($(s).style.display = view === 'plan' ? '' : 'none'));
  render();
});
['#rpFrom', '#rpTo', '#rpOffice', '#rpPlace'].forEach((s) => $(s).addEventListener('change', renderReport));
function reportData() {
  const from = +$('#rpFrom').value || 0, to = $('#rpTo').value === '' ? 11 : +$('#rpTo').value;
  const off = $('#rpOffice').value, place = $('#rpPlace').value;
  const done = items.filter((x) => x.status === 'gerceklesti' && x.plan_date.startsWith(String(year)))
    .filter((x) => { const m = +x.plan_date.slice(5, 7) - 1; return m >= Math.min(from, to) && m <= Math.max(from, to); })
    .filter((x) => (!off || String(x.office_id || `t:${x.office || ''}`) === off) && (!place || (x.place || '') === place));
  const group = (key) => {
    const m = new Map();
    for (const x of done) { const k = key(x) || '—'; const g = m.get(k) || { name: k, n: 0, att: 0, missing: 0 }; g.n++; g.att += x.attendance || 0; if (x.attendance == null) g.missing++; m.set(k, g); }
    return [...m.values()];
  };
  const months = AYLAR.map((a, i) => ({ name: a, i })).filter((m) => m.i >= Math.min(from, to) && m.i <= Math.max(from, to)).map((m) => {
    const xs = done.filter((x) => +x.plan_date.slice(5, 7) - 1 === m.i);
    return { name: m.name, n: xs.length, att: xs.reduce((t, x) => t + (x.attendance || 0), 0), missing: xs.filter((x) => x.attendance == null).length };
  });
  const total = done.reduce((t, x) => t + (x.attendance || 0), 0), withAtt = done.filter((x) => x.attendance != null);
  const period = from === to ? `${AYLAR[from]} ${year}` : `${AYLAR[Math.min(from, to)]} – ${AYLAR[Math.max(from, to)]} ${year}`;
  const offName = off ? $('#rpOffice').selectedOptions[0].textContent : '', filt = [offName, place].filter(Boolean).join(' · ');
  return { done, months, total, withAtt, period, filt,
    byOffice: group(officeText).sort((a, b) => b.att - a.att), byPlace: group((x) => x.place).sort((a, b) => b.att - a.att),
    avg: withAtt.length ? Math.round(total / withAtt.length) : 0, missing: done.length - withAtt.length,
    planned: items.filter((x) => x.status !== 'iptal' && x.plan_date.startsWith(String(year))).length };
}
function fillReportFilters() {
  if (!$('#rpFrom').options.length) {
    $('#rpFrom').innerHTML = AYLAR.map((a, i) => `<option value="${i}">${a}</option>`).join('');
    $('#rpTo').innerHTML = AYLAR.map((a, i) => `<option value="${i}" ${i === 11 ? 'selected' : ''}>${a}</option>`).join('');
  }
  const curO = $('#rpOffice').value, curP = $('#rpPlace').value;
  const legacy = [...new Set(items.filter((x) => !x.office_id && x.office).map((x) => x.office))];
  $('#rpOffice').innerHTML = '<option value="">Tüm bürolar</option>' + offices.map((o) => `<option value="${o.id}">${esc(o.name)}</option>`).join('')
    + legacy.map((t) => `<option value="t:${esc(t)}">${esc(t)}</option>`).join('');
  $('#rpOffice').value = curO;
  const places = [...new Set(items.map((x) => x.place).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'tr'));
  $('#rpPlace').innerHTML = '<option value="">Tüm alanlar</option>' + places.map((p) => `<option>${esc(p)}</option>`).join('');
  $('#rpPlace').value = curP;
}
function renderReport() {
  fillReportFilters();
  const d = reportData();
  const max = Math.max(1, ...d.months.map((m) => m.att));
  const gtable = (title, rows, label) => `<div><h4 class="rp-h">${title}</h4><div class="table-wrap"><table class="rp-table rp-num"><thead><tr><th>${label}</th><th>Etkinlik</th><th>Katılımcı</th><th>Ortalama</th></tr></thead><tbody>
    ${rows.map((g) => `<tr><td>${esc(g.name)}</td><td>${g.n}</td><td><b>${num(g.att)}</b>${g.missing ? ` <span class="pl-miss" title="Katılım sayısı girilmemiş etkinlik">${g.missing} eksik</span>` : ''}</td><td>${g.n - g.missing ? num(Math.round(g.att / (g.n - g.missing))) : '—'}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Kayıt yok.</td></tr>'}</tbody></table></div></div>`;
  $('#rpBody').innerHTML = `
    <p class="muted" style="margin-bottom:10px">${esc(d.period)}${d.filt ? ` · ${esc(d.filt)}` : ''} · yalnız “Gerçekleşti” durumundaki etkinlikler</p>
    <div class="stats rp-stats">
      <div class="stat"><b>${d.done.length}</b><span>Gerçekleşen etkinlik${d.planned ? ` (yıl planında ${d.planned})` : ''}</span></div>
      <div class="stat"><b>${num(d.total)}</b><span>Toplam katılımcı</span></div>
      <div class="stat"><b>${num(d.avg)}</b><span>Etkinlik başına ortalama</span></div>
      <div class="stat"><b class="${d.missing ? 'pl-miss-b' : ''}">${d.missing}</b><span>Katılım sayısı girilmemiş</span></div>
    </div>
    <h4 class="rp-h">Aylara göre</h4>
    <div class="table-wrap"><table class="rp-table rp-num rp-months"><thead><tr><th>Ay</th><th>Etkinlik</th><th>Katılımcı</th><th style="width:45%"></th></tr></thead><tbody>
      ${d.months.map((m) => `<tr><td>${m.name}</td><td>${m.n || '—'}</td><td><b>${m.att ? num(m.att) : '—'}</b>${m.missing ? ` <span class="pl-miss">${m.missing} eksik</span>` : ''}</td><td><span class="rp-bar" style="width:${(m.att / max) * 100}%"></span></td></tr>`).join('')}
      <tr class="rp-total"><td>Toplam</td><td>${d.done.length}</td><td>${num(d.total)}</td><td></td></tr></tbody></table></div>
    <div class="rp-grid">${gtable('Bürolara göre', d.byOffice, 'Sorumlu büro')}${gtable('Alanlara göre', d.byPlace, 'Etkinlik alanı')}</div>
    <h4 class="rp-h">Etkinlikler</h4>
    <div class="table-wrap"><table class="rp-table"><thead><tr><th>Tarih</th><th>Etkinliğin adı</th><th>Alan</th><th>Sorumlu büro</th><th>Katılımcı</th></tr></thead><tbody>
      ${d.done.map((x) => `<tr data-id="${x.id}" class="rp-click"><td style="white-space:nowrap">${esc(dateText(x))}</td><td>${esc(x.title)}</td><td>${esc(x.place || '')}</td><td>${esc(officeText(x))}</td><td style="text-align:right">${x.attendance != null ? `<b>${num(x.attendance)}</b>` : '<span class="pl-miss">Girilmedi</span>'}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Bu dönemde gerçekleşen etkinlik yok.</td></tr>'}</tbody></table></div>`;
}
$('#rpBody').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) openForm(items.find((x) => x.id === +tr.dataset.id)); });

$('#rpXlsx').addEventListener('click', async () => {
  const d = reportData(), b = $('#rpXlsx'), label = b.textContent;
  const title = `Etkinlik katılım raporu · ${d.period}${d.filt ? ` · ${d.filt}` : ''}`;
  const g = (rows) => rows.map((x) => [x.name, x.n, x.att, x.n - x.missing ? Math.round(x.att / (x.n - x.missing)) : null, x.missing || null]);
  b.disabled = true; b.textContent = 'Hazırlanıyor…';
  try {
    const blob = await buildReportXlsx([
      { name: 'Özet', title, head: ['Gösterge', 'Değer'], widths: [40, 16], rows: [['Gerçekleşen etkinlik', d.done.length], ['Toplam katılımcı', d.total], ['Etkinlik başına ortalama katılımcı', d.avg], ['Katılım sayısı girilmemiş etkinlik', d.missing], ['Rapor tarihi', trDate(today)]] },
      { name: 'Aylara göre', title, head: ['Ay', 'Etkinlik', 'Katılımcı', 'Ortalama', 'Eksik giriş'], widths: [16, 12, 14, 12, 12], rows: g(d.months), total: ['Toplam', d.done.length, d.total, d.avg, d.missing || null] },
      { name: 'Bürolara göre', title, head: ['Sorumlu büro', 'Etkinlik', 'Katılımcı', 'Ortalama', 'Eksik giriş'], widths: [36, 12, 14, 12, 12], rows: g(d.byOffice) },
      { name: 'Alanlara göre', title, head: ['Etkinlik alanı', 'Etkinlik', 'Katılımcı', 'Ortalama', 'Eksik giriş'], widths: [40, 12, 14, 12, 12], rows: g(d.byPlace) },
      { name: 'Etkinlikler', title, head: ['Tarih', 'Etkinliğin adı', 'Etkinliğin yapılacağı alan', 'Sorumlu büro', 'Büro sorumlusu', 'Açıklamalar', 'Katılımcı sayısı'], widths: [24, 40, 30, 28, 22, 36, 14],
        rows: d.done.map((x) => [dateText(x), x.title, x.place || '', officeText(x), officeOf(x)?.manager_name || '', x.notes || '', x.attendance ?? null]), total: ['Toplam', '', '', '', '', '', d.total] },
    ]);
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = `Katilim-Raporu-${d.period.replace(/[ –]+/g, '-')}.xlsx`; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch (err) { toast(errMsg(err), 'err'); }
  b.disabled = false; b.textContent = label;
});
$('#rpPdf').addEventListener('click', () => {
  const d = reportData();
  const rows = (list) => list.map((g) => `<tr><td>${esc(g.name)}</td><td>${g.n}</td><td>${num(g.att)}</td></tr>`).join('');
  $('#plPrint').innerHTML = `<div class="pp-doc pp-rep">
    <table class="pp-head"><tr><td class="pp-logo"><img src="assets/sablon/logo.jpg" alt="Nilüfer Belediyesi"></td>
      <td class="pp-title">ETKİNLİK KATILIM RAPORU<div style="font-size:10pt;font-weight:400;margin-top:4px">${esc(d.period)}${d.filt ? ` · ${esc(d.filt)}` : ''}</div></td>
      <td class="pp-meta"><div><span>Rapor tarihi</span>: ${trDate(today)}</div><div><span>Gerçekleşen</span>: ${d.done.length}</div><div><span>Toplam katılımcı</span>: ${num(d.total)}</div><div><span>Ortalama</span>: ${num(d.avg)}</div></td></tr></table>
    <div class="pp-cols">
      <table class="pp-table"><thead><tr><th>Ay</th><th>Etkinlik</th><th>Katılımcı</th></tr></thead><tbody>${rows(d.months)}<tr><td><b>Toplam</b></td><td><b>${d.done.length}</b></td><td><b>${num(d.total)}</b></td></tr></tbody></table>
      <table class="pp-table"><thead><tr><th>Sorumlu büro</th><th>Etkinlik</th><th>Katılımcı</th></tr></thead><tbody>${rows(d.byOffice)}</tbody></table>
    </div>
    <table class="pp-table" style="margin-top:10px"><thead><tr><th style="width:18%">Tarih</th><th style="width:32%">Etkinliğin adı</th><th style="width:22%">Alan</th><th style="width:18%">Sorumlu büro</th><th style="width:10%">Katılımcı</th></tr></thead>
      <tbody>${d.done.map((x) => `<tr><td>${esc(dateText(x))}</td><td>${esc(x.title)}</td><td>${esc(x.place || '')}</td><td>${esc(officeText(x))}</td><td>${x.attendance != null ? num(x.attendance) : '—'}</td></tr>`).join('')}</tbody></table>
    <div class="pp-foot"><span>Nilüfer Belediyesi Kültür ve Sosyal İşler Müdürlüğü</span><span>${trDate(today)}</span></div></div>`;
  document.body.classList.add('print-plan');
  const img = $('#plPrint img'), go = () => { document.title = `Katılım Raporu ${d.period}`; window.print(); };
  img.complete ? go() : (img.onload = img.onerror = go);
});
