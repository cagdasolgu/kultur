// Yönetim paneli: Etkinlik Raporları
// Yıllık plandaki (plan_items) etkinlikler tarihi geldikçe burada listelenir; her birine katılımcı sayısı,
// genel değerlendirme, değerlendirme, iyileştirme önerileri ve notlar girilir. Plan Excel'ine (H3.01.F01) bu bilgiler yazılmaz.
import { sb, $, esc, errMsg, toast } from './lib.js?v=102';
import { buildReportXlsx } from './xlsx-sablon.js?v=102';
import { AYLAR, trDate, dateText } from './yillik-plan.js?v=102';
import { loadCosts, sumCosts, openCostEditor, tl, CATS, SOURCES } from './maliyet.js?v=102';

const SCORE = { 4: ['Çok başarılı', 's4'], 3: ['Başarılı', 's3'], 2: ['Orta', 's2'], 1: ['Geliştirilmeli', 's1'] };
const modal = $('#evalModal');
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
let year = +today.slice(0, 4), items = [], offices = [], view = 'list', editing = null, filtersReady = false, costs = new Map();
/** Etkinliğin maliyet özeti (kişi başı: rapordaki katılımcı sayısıyla) */
const costOf = (x) => sumCosts(costs.get(x.id), x.attendance || null);
const num = (n) => Number(n || 0).toLocaleString('tr-TR');
const officeOf = (x) => offices.find((o) => o.id === x.office_id);
const officeText = (x) => officeOf(x)?.name || x.office || '';
/** Raporu girilmiş sayılır: katılım ya da değerlendirme alanlarından biri dolu */
const reported = (x) => x.attendance != null || x.eval_score != null || !!(x.eval_text || x.improve_text || x.report_notes);
/** Rapora giren etkinlik: iptal/ertelenmemiş ve başlamış (ya da "Gerçekleşti" işaretli) */
const isDue = (x) => x.status === 'gerceklesti' || (x.status === 'planlandi' && x.plan_date <= today);

export async function openReports() {
  $('#erYear').textContent = year;
  $('#erBody').innerHTML = '<p class="muted" style="padding:20px">Yükleniyor…</p>';
  const [p, o] = await Promise.all([
    sb.from('plan_items').select('*').gte('plan_date', `${year}-01-01`).lte('plan_date', `${year}-12-31`).order('plan_date').order('id'),
    sb.from('offices').select('id,name,manager_name,sort').order('sort').order('name'),
  ]);
  if (p.error) { $('#erBody').innerHTML = `<p class="muted" style="padding:20px">${esc(errMsg(p.error))}</p>`; return; }
  items = p.data || []; offices = o.data || [];
  costs = await loadCosts('plan', items.map((x) => x.id));
  fillFilters();
  render();
}
/** Sekme rozeti: tarihi geçmiş, raporu girilmemiş etkinlik sayısı */
export async function reportBadge() {
  const { data } = await sb.from('plan_items').select('id,status,plan_date,attendance,eval_score,eval_text,improve_text,report_notes')
    .gte('plan_date', `${today.slice(0, 4)}-01-01`).lte('plan_date', today).neq('status', 'iptal').neq('status', 'ertelendi');
  const n = (data || []).filter((x) => isDue(x) && !reported(x)).length;
  const b = $('#erBadge'); if (!b) return;
  b.textContent = n; b.style.display = n ? '' : 'none';
}

function fillFilters() {
  if (!filtersReady) {
    $('#erFrom').innerHTML = AYLAR.map((a, i) => `<option value="${i}">${a}</option>`).join('');
    $('#erTo').innerHTML = AYLAR.map((a, i) => `<option value="${i}">${a}</option>`).join('');
    $('#erTo').value = String(year === +today.slice(0, 4) ? +today.slice(5, 7) - 1 : 11);
    filtersReady = true;
  }
  const curO = $('#erOffice').value, curP = $('#erPlace').value;
  const legacy = [...new Set(items.filter((x) => !x.office_id && x.office).map((x) => x.office))];
  $('#erOffice').innerHTML = '<option value="">Tüm bürolar</option>' + offices.map((o) => `<option value="${o.id}">${esc(o.name)}</option>`).join('')
    + legacy.map((t) => `<option value="t:${esc(t)}">${esc(t)}</option>`).join('');
  $('#erOffice').value = curO;
  const places = [...new Set(items.map((x) => x.place).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'tr'));
  $('#erPlace').innerHTML = '<option value="">Tüm alanlar</option>' + places.map((p) => `<option>${esc(p)}</option>`).join('');
  $('#erPlace').value = places.includes(curP) ? curP : '';
}

function data() {
  const a = +$('#erFrom').value || 0, b = $('#erTo').value === '' ? 11 : +$('#erTo').value;
  const from = Math.min(a, b), to = Math.max(a, b);
  const off = $('#erOffice').value, place = $('#erPlace').value, state = $('#erState').value;
  const inRange = (x) => { const m = +x.plan_date.slice(5, 7) - 1; return m >= from && m <= to; };
  const scope = items.filter((x) => inRange(x) && (!off || String(x.office_id || `t:${x.office || ''}`) === off) && (!place || (x.place || '') === place));
  const due = scope.filter(isDue).sort((x, y) => x.plan_date.localeCompare(y.plan_date) || x.id - y.id);
  const list = due.filter((x) => !state || (state === 'girilen') === reported(x)).reverse();   // en yeni etkinlik üstte
  const upcoming = scope.filter((x) => x.status === 'planlandi' && x.plan_date > today).length;
  const withAtt = due.filter((x) => x.attendance != null), total = withAtt.reduce((t, x) => t + x.attendance, 0);
  const scored = due.filter((x) => x.eval_score != null);
  const agg = (name, xs) => {
    const w = xs.filter((x) => x.attendance != null), c = costAgg(xs);
    return { name, n: xs.length, att: w.reduce((t, x) => t + x.attendance, 0), withAtt: w.length, rep: xs.filter(reported).length, ...c };
  };
  const group = (key) => {
    const m = new Map();
    for (const x of due) { const k = key(x) || '—'; m.set(k, [...(m.get(k) || []), x]); }
    return [...m].map(([k, xs]) => agg(k, xs));
  };
  const months = AYLAR.map((name, i) => ({ name, i })).filter((m) => m.i >= from && m.i <= to)
    .map((m) => agg(m.name, due.filter((x) => +x.plan_date.slice(5, 7) - 1 === m.i)));
  const period = from === to ? `${AYLAR[from]} ${year}` : `${AYLAR[from]} – ${AYLAR[to]} ${year}`;
  const offName = off ? $('#erOffice').selectedOptions[0].textContent : '';
  return { ...costAgg(due), due, list, upcoming, total, months, period, filt: [offName, place].filter(Boolean).join(' · '),
    avg: withAtt.length ? Math.round(total / withAtt.length) : 0, pending: due.filter((x) => !reported(x)).length,
    scoreDist: [4, 3, 2, 1].map((s) => ({ s, n: scored.filter((x) => x.eval_score === s).length })), scoredN: scored.length,
    byOffice: group(officeText).sort((x, y) => y.att - x.att), byPlace: group((x) => x.place).sort((x, y) => y.att - x.att) };
}
const avgOf = (g) => (g.withAtt ? Math.round(g.att / g.withAtt) : null);
/** Maliyet toplamı ve katılımcı başı (yalnız hem maliyeti hem katılım sayısı olan etkinliklerden) */
function costAgg(xs) {
  let cash = 0, value = 0, withCost = 0, pCash = 0, pAtt = 0;
  for (const x of xs) {
    const c = costOf(x); if (!c.n) continue;
    withCost++; cash += c.cash; value += c.total;
    if (x.attendance) { pCash += c.cash; pAtt += x.attendance; }
  }
  return { cash, value, withCost, perHead: pAtt ? pCash / pAtt : null };
}
const costCell = (x) => { const c = costOf(x); return c.n ? `<b>${tl(c.cash)}</b>${c.perCash != null ? `<small>kişi başı ${tl(c.perCash)}</small>` : ''}` : '<span class="muted">—</span>'; };
const scorePill = (s) => (s ? `<span class="er-score ${SCORE[s][1]}">${SCORE[s][0]}</span>` : '');
const clip = (t, n = 110) => (t ? esc(t.length > n ? `${t.slice(0, n).trimEnd()}…` : t) : '');

function render() {
  const d = data();
  const stats = `<div class="stats rp-stats">
      <div class="stat"><b>${d.due.length}</b><span>Gerçekleşen etkinlik${d.upcoming ? ` · ${d.upcoming} etkinlik henüz yapılmadı` : ''}</span></div>
      <div class="stat"><b>${num(d.total)}</b><span>Toplam katılımcı</span></div>
      <div class="stat"><b>${num(d.avg)}</b><span>Etkinlik başına ortalama</span></div>
      <div class="stat"><b class="${d.pending ? 'pl-miss-b' : ''}">${d.pending}</b><span>Raporu girilmemiş</span></div>
      <div class="stat"><b>${tl(d.cash)}</b><span>Toplam harcama${d.value > d.cash ? ` · toplam değer ${tl(d.value)}` : ''}</span></div>
      <div class="stat"><b>${d.perHead != null ? tl(d.perHead) : '—'}</b><span>Katılımcı başına harcama</span></div>
    </div>
    <p class="muted" style="margin:-8px 0 12px;font-size:12px">${esc(d.period)}${d.filt ? ` · ${esc(d.filt)}` : ''}</p>`;
  if (view === 'list') {
    $('#erBody').innerHTML = stats + `<div class="table-wrap"><table class="er-table">
      <thead><tr><th style="width:150px">Tarih</th><th>Etkinlik</th><th style="width:90px;text-align:right">Kişi sayısı</th><th style="width:120px;text-align:right">Harcama</th><th>Değerlendirme</th><th>İyileştirme önerileri</th><th>Notlar</th><th style="width:96px"></th></tr></thead>
      <tbody>${d.list.map((x) => `<tr data-id="${x.id}" tabindex="0" class="${reported(x) ? '' : 'er-pend'}">
        <td style="white-space:nowrap">${esc(dateText(x))}</td>
        <td><b>${esc(x.title)}</b><div class="muted er-sub">${esc([x.place, officeText(x)].filter(Boolean).join(' · '))}</div></td>
        <td style="text-align:right">${x.attendance != null ? `<b>${num(x.attendance)}</b>` : '<span class="muted">—</span>'}</td>
        <td class="er-cost">${costCell(x)}</td>
        <td>${scorePill(x.eval_score)}${x.eval_text ? `<div class="er-txt">${clip(x.eval_text)}</div>` : ''}</td>
        <td><div class="er-txt">${clip(x.improve_text)}</div></td>
        <td><div class="er-txt">${clip(x.report_notes, 80)}</div></td>
        <td style="text-align:right"><button class="btn sm ${reported(x) ? 'ghost' : ''}" type="button">${reported(x) ? 'Düzenle' : 'Rapor gir'}</button></td></tr>`).join('')
        || `<tr><td colspan="8" class="muted" style="padding:26px;text-align:center">${d.due.length ? 'Bu filtreye uyan etkinlik yok.' : 'Bu dönemde gerçekleşmiş etkinlik yok. Etkinlikler “Yıllık Etkinlik Planı”ndan, tarihi geldikçe buraya gelir.'}</td></tr>`}</tbody></table></div>`;
    return;
  }
  const max = Math.max(1, ...d.months.map((m) => m.att));
  const gtable = (title, rows, label) => `<div><h4 class="rp-h">${title}</h4><div class="table-wrap"><table class="rp-table rp-num"><thead><tr><th>${label}</th><th>Etkinlik</th><th>Katılımcı</th><th>Ortalama</th><th>Harcama</th><th>Kişi başı</th><th>Rapor</th></tr></thead><tbody>
    ${rows.map((g) => `<tr><td>${esc(g.name)}</td><td>${g.n}</td><td><b>${num(g.att)}</b></td><td>${avgOf(g) != null ? num(avgOf(g)) : '—'}</td><td>${g.withCost ? tl(g.cash) : '—'}</td><td>${g.perHead != null ? tl(g.perHead) : '—'}</td><td>${g.rep}/${g.n}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Kayıt yok.</td></tr>'}</tbody></table></div></div>`;
  $('#erBody').innerHTML = stats + `
    <h4 class="rp-h">Aylara göre katılım</h4>
    <div class="table-wrap"><table class="rp-table rp-num rp-months"><thead><tr><th>Ay</th><th>Etkinlik</th><th>Katılımcı</th><th>Harcama</th><th>Kişi başı</th><th style="width:35%"></th></tr></thead><tbody>
      ${d.months.map((m) => `<tr><td>${m.name}</td><td>${m.n || '—'}</td><td><b>${m.att ? num(m.att) : '—'}</b></td><td>${m.withCost ? tl(m.cash) : '—'}</td><td>${m.perHead != null ? tl(m.perHead) : '—'}</td><td><span class="rp-bar" style="width:${(m.att / max) * 100}%"></span></td></tr>`).join('')}
      <tr class="rp-total"><td>Toplam</td><td>${d.due.length}</td><td>${num(d.total)}</td><td>${tl(d.cash)}</td><td>${d.perHead != null ? tl(d.perHead) : '—'}</td><td></td></tr></tbody></table></div>
    <div class="rp-grid">${gtable('Bürolara göre', d.byOffice, 'Sorumlu büro')}${gtable('Alanlara göre', d.byPlace, 'Etkinlik alanı')}</div>
    ${costByCat(d.due)}
    <h4 class="rp-h">Genel değerlendirme dağılımı</h4>
    <div class="er-dist">${d.scoreDist.map((x) => `<div>${scorePill(x.s)}<b>${x.n}</b></div>`).join('')}<div><span class="muted">Değerlendirilmemiş</span><b>${d.due.length - d.scoredN}</b></div></div>`;
}

/** Özet: harcamanın kategori ve kaynağa göre dağılımı */
function costByCat(xs) {
  const all = xs.flatMap((x) => costs.get(x.id) || []); if (!all.length) return '';
  const sum = (k, key) => all.filter((r) => r[key] === k).reduce((t, r) => t + Number(r.amount), 0);
  const tot = all.reduce((t, r) => t + Number(r.amount), 0) || 1;
  const tb = (title, dict, key) => `<div><h4 class="rp-h">${title}</h4><div class="table-wrap"><table class="rp-table rp-num"><thead><tr><th>${key === 'category' ? 'Kategori' : 'Kaynak'}</th><th>Tutar</th><th>Pay</th></tr></thead><tbody>
    ${Object.entries(dict).map(([k, t]) => [t, sum(k, key)]).filter(([, v]) => v).sort((a, b) => b[1] - a[1]).map(([t, v]) => `<tr><td>${esc(t)}</td><td><b>${tl(v)}</b></td><td>${Math.round((v / tot) * 100)}%</td></tr>`).join('')}</tbody></table></div></div>`;
  return `<div class="rp-grid">${tb('Harcama kategorileri', CATS, 'category')}${tb('Harcama kaynakları', SOURCES, 'source')}</div>`;
}

/* ---------- rapor formu ---------- */
function costLine(x) {
  const c = sumCosts(costs.get(x.id), +$('#emAtt').value || null);
  $('#emCostSum').textContent = c.n ? `${c.n} kalem · kasadan çıkan ${tl(c.cash)}${c.total > c.cash ? ` · toplam değer ${tl(c.total)}` : ''}${c.perCash != null ? ` · kişi başı ${tl(c.perCash)}` : ''}` : 'Henüz kalem girilmedi.';
  $('#emCost').textContent = c.n ? 'Maliyet kalemlerini düzenle' : 'Maliyet kalemi ekle';
}
function openForm(x) {
  editing = x;
  $('#emTitle').textContent = reported(x) ? 'Etkinlik raporunu düzenle' : 'Etkinlik raporu gir';
  $('#emInfo').innerHTML = `<b>${esc(x.title)}</b><span>${esc(dateText(x))}</span><span>${esc([x.place, officeText(x)].filter(Boolean).join(' · '))}${officeOf(x)?.manager_name ? ` — ${esc(officeOf(x).manager_name)}` : ''}</span>${x.notes ? `<span class="muted">Plan açıklaması: ${esc(x.notes)}</span>` : ''}`;
  $('#emAtt').value = x.attendance ?? ''; $('#emScore').value = x.eval_score ?? '';
  $('#emEval').value = x.eval_text || ''; $('#emImprove').value = x.improve_text || ''; $('#emNotes').value = x.report_notes || '';
  $('#emMeta').textContent = x.reported_at ? `Son güncelleme: ${new Date(x.reported_at).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}` : '';
  $('#emErr').textContent = '';
  costLine(x);
  const list = data().list, i = list.findIndex((y) => y.id === x.id);
  $('#emNext').style.display = i >= 0 && i < list.length - 1 ? '' : 'none';
  modal.classList.add('open');
  setTimeout(() => $('#emAtt').focus(), 50);
}
async function save(next) {
  const v = (s) => $(s).value.trim() || null, av = $('#emAtt').value.trim();
  if (av !== '' && (!/^\d+$/.test(av) || +av > 1000000)) return ($('#emErr').textContent = 'Katılımcı sayısını tam sayı olarak girin.');
  const row = { attendance: av === '' ? null : +av, eval_score: $('#emScore').value ? +$('#emScore').value : null,
    eval_text: v('#emEval'), improve_text: v('#emImprove'), report_notes: v('#emNotes') };
  if (editing.status === 'planlandi' && reported(row)) row.status = 'gerceklesti';
  const { data: saved, error } = await sb.from('plan_items').update(row).eq('id', editing.id).select().single();
  if (error) return ($('#emErr').textContent = errMsg(error));
  const list = data().list, i = list.findIndex((y) => y.id === editing.id);
  const fresh = { ...editing, ...row, ...(saved?.id === editing.id ? saved : {}) };
  items = items.map((y) => (y.id === fresh.id ? fresh : y));
  toast('Etkinlik raporu kaydedildi.');
  render(); reportBadge();
  const nx = next && list[i + 1] ? items.find((y) => y.id === list[i + 1].id) : null;
  if (nx) openForm(nx); else modal.classList.remove('open');
}
$('#emForm').addEventListener('submit', (e) => { e.preventDefault(); save(false); });
$('#emAtt').addEventListener('input', () => editing && costLine(editing));
$('#emCost').addEventListener('click', () => {
  const x = editing, att = $('#emAtt').value.trim();
  openCostEditor({ kind: 'plan', id: x.id, title: x.title, sub: [dateText(x), x.place].filter(Boolean).join(' · '),
    people: att === '' ? null : +att, peopleLocked: true, peopleHint: 'Rapordaki katılımcı sayısı (rapor formundan değişir)',
    onSave: async () => { const m = await loadCosts('plan', [x.id]); m.has(x.id) ? costs.set(x.id, m.get(x.id)) : costs.delete(x.id); costLine(x); render(); } });
});
$('#emNext').addEventListener('click', () => save(true));
modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('[data-close]')) modal.classList.remove('open'); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') modal.classList.remove('open'); });

$('#erBody').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) openForm(items.find((x) => x.id === +tr.dataset.id)); });
$('#erBody').addEventListener('keydown', (e) => { if (e.key === 'Enter') { const tr = e.target.closest('tr[data-id]'); if (tr) openForm(items.find((x) => x.id === +tr.dataset.id)); } });
['#erFrom', '#erTo', '#erOffice', '#erPlace', '#erState'].forEach((s) => $(s).addEventListener('change', render));
$('#erPrev').addEventListener('click', () => { year--; $('#erTo').value = '11'; openReports(); });
$('#erNext').addEventListener('click', () => { year++; $('#erTo').value = String(year === +today.slice(0, 4) ? +today.slice(5, 7) - 1 : 11); openReports(); });
$('#erView').addEventListener('click', (e) => {
  const b = e.target.closest('[data-v]'); if (!b) return;
  view = b.dataset.v; document.querySelectorAll('#erView button').forEach((x) => x.classList.toggle('on', x === b));
  $('#erState').style.display = view === 'list' ? '' : 'none';
  render();
});

/* ---------- Excel ---------- */
$('#erXlsx').addEventListener('click', async () => {
  const d = data(), b = $('#erXlsx'), label = b.textContent;
  const title = `Etkinlik raporu · ${d.period}${d.filt ? ` · ${d.filt}` : ''}`;
  const g = (rows) => rows.map((x) => [x.name, x.n, x.att, avgOf(x), x.withCost ? Math.round(x.cash) : null, x.perHead != null ? Math.round(x.perHead) : null, `${x.rep}/${x.n}`]);
  b.disabled = true; b.textContent = 'Hazırlanıyor…';
  try {
    const blob = await buildReportXlsx([
      { name: 'Etkinlikler', title, head: ['Tarih', 'Etkinliğin adı', 'Etkinliğin yapıldığı alan', 'Sorumlu büro', 'Büro sorumlusu', 'Kişi sayısı', 'Harcama (TL)', 'Toplam değer (TL)', 'Kişi başı harcama (TL)', 'Genel değerlendirme', 'Değerlendirme', 'İyileştirme önerileri', 'Notlar'],
        widths: [22, 32, 26, 24, 20, 11, 14, 14, 14, 15, 44, 44, 30],
        rows: d.due.map((x) => { const c = costOf(x); return [dateText(x), x.title, x.place || '', officeText(x), officeOf(x)?.manager_name || '', x.attendance ?? null,
          c.n ? Math.round(c.cash) : null, c.n ? Math.round(c.total) : null, c.perCash != null ? Math.round(c.perCash) : null,
          x.eval_score ? SCORE[x.eval_score][0] : '', x.eval_text || '', x.improve_text || '', x.report_notes || '']; }),
        total: ['Toplam', `${d.due.length} etkinlik`, '', '', '', d.total, Math.round(d.cash), Math.round(d.value), d.perHead != null ? Math.round(d.perHead) : null, '', '', '', ''] },
      { name: 'Maliyet kalemleri', title, head: ['Tarih', 'Etkinlik', 'Kategori', 'Kaynak', 'Açıklama', 'Tutar (TL)', 'Belge / fatura no'], widths: [22, 32, 22, 26, 36, 14, 18],
        rows: d.due.flatMap((x) => (costs.get(x.id) || []).map((r) => [dateText(x), x.title, CATS[r.category], SOURCES[r.source], r.description || '', Number(r.amount), r.doc_no || ''])) },
      { name: 'Özet', title, head: ['Gösterge', 'Değer'], widths: [40, 16], rows: [['Gerçekleşen etkinlik', d.due.length], ['Toplam katılımcı', d.total],
        ['Etkinlik başına ortalama katılımcı', d.avg], ['Raporu girilmemiş etkinlik', d.pending],
        ['Toplam harcama (TL, kasadan çıkan)', Math.round(d.cash)], ['Toplam değer (TL, sponsor ve kurum içi dahil)', Math.round(d.value)],
        ['Katılımcı başına harcama (TL)', d.perHead != null ? Math.round(d.perHead) : '—'], ['Maliyeti girilen etkinlik', d.withCost],
        ...d.scoreDist.map((x) => [`Genel değerlendirme: ${SCORE[x.s][0]}`, x.n]), ['Rapor tarihi', trDate(today)]] },
      { name: 'Aylara göre', title, head: ['Ay', 'Etkinlik', 'Katılımcı', 'Ortalama', 'Harcama (TL)', 'Kişi başı (TL)', 'Rapor girilen'], widths: [16, 12, 14, 12, 14, 14, 14], rows: g(d.months), total: ['Toplam', d.due.length, d.total, d.avg, Math.round(d.cash), d.perHead != null ? Math.round(d.perHead) : null, ''] },
      { name: 'Bürolara göre', title, head: ['Sorumlu büro', 'Etkinlik', 'Katılımcı', 'Ortalama', 'Harcama (TL)', 'Kişi başı (TL)', 'Rapor girilen'], widths: [36, 12, 14, 12, 14, 14, 14], rows: g(d.byOffice) },
      { name: 'Alanlara göre', title, head: ['Etkinlik alanı', 'Etkinlik', 'Katılımcı', 'Ortalama', 'Harcama (TL)', 'Kişi başı (TL)', 'Rapor girilen'], widths: [40, 12, 14, 12, 14, 14, 14], rows: g(d.byPlace) },
    ]);
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = `Etkinlik-Raporu-${d.period.replace(/[ –]+/g, '-')}.xlsx`; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch (err) { toast(errMsg(err), 'err'); }
  b.disabled = false; b.textContent = label;
});

/* ---------- PDF / yazdır ---------- */
$('#erPdf').addEventListener('click', () => {
  const d = data();
  const rows = (list) => list.map((g) => `<tr><td>${esc(g.name)}</td><td>${g.n}</td><td>${num(g.att)}</td></tr>`).join('');
  $('#plPrint').innerHTML = `<div class="pp-doc pp-rep">
    <table class="pp-head"><tr><td class="pp-logo"><img src="assets/sablon/logo.jpg" alt="Nilüfer Belediyesi"></td>
      <td class="pp-title">ETKİNLİK RAPORU<div style="font-size:10pt;font-weight:400;margin-top:4px">${esc(d.period)}${d.filt ? ` · ${esc(d.filt)}` : ''}</div></td>
      <td class="pp-meta"><div><span>Rapor tarihi</span>: ${trDate(today)}</div><div><span>Gerçekleşen</span>: ${d.due.length}</div><div><span>Toplam katılımcı</span>: ${num(d.total)}</div><div><span>Ortalama</span>: ${num(d.avg)}</div><div><span>Harcama</span>: ${tl(d.cash)}</div><div><span>Kişi başı</span>: ${d.perHead != null ? tl(d.perHead) : '—'}</div></td></tr></table>
    <table class="pp-table pp-ev" style="margin-top:10px"><thead><tr><th style="width:13%">Tarih</th><th style="width:19%">Etkinlik / alan / büro</th><th style="width:7%">Kişi</th><th style="width:10%">Harcama</th><th style="width:22%">Değerlendirme</th><th style="width:18%">İyileştirme önerileri</th><th style="width:11%">Notlar</th></tr></thead>
      <tbody>${d.due.map((x) => `<tr><td>${esc(dateText(x))}</td><td><b>${esc(x.title)}</b><br>${esc([x.place, officeText(x)].filter(Boolean).join(' · '))}</td><td>${x.attendance != null ? num(x.attendance) : '—'}</td><td>${(() => { const c = costOf(x); return c.n ? `${tl(c.cash)}${c.perCash != null ? `<br>kişi başı ${tl(c.perCash)}` : ''}` : '—'; })()}</td>
        <td>${x.eval_score ? `<b>${SCORE[x.eval_score][0]}</b>${x.eval_text ? '<br>' : ''}` : ''}${esc(x.eval_text || '')}</td><td>${esc(x.improve_text || '')}</td><td>${esc(x.report_notes || '')}</td></tr>`).join('')}</tbody></table>
    <div class="pp-cols">
      <table class="pp-table"><thead><tr><th>Ay</th><th>Etkinlik</th><th>Katılımcı</th></tr></thead><tbody>${rows(d.months)}<tr><td><b>Toplam</b></td><td><b>${d.due.length}</b></td><td><b>${num(d.total)}</b></td></tr></tbody></table>
      <table class="pp-table"><thead><tr><th>Sorumlu büro</th><th>Etkinlik</th><th>Katılımcı</th></tr></thead><tbody>${rows(d.byOffice)}</tbody></table>
    </div>
    <div class="pp-foot"><span>Nilüfer Belediyesi Kültür ve Sosyal İşler Müdürlüğü</span><span>${trDate(today)}</span></div></div>`;
  document.body.classList.add('print-plan');
  const img = $('#plPrint img'), go = () => { document.title = `Etkinlik Raporu ${d.period}`; window.print(); };
  img.complete ? go() : (img.onload = img.onerror = go);
});
