// Etkinlik maliyetleri: kalem düzenleyici ve hesaplar
// Yıllık plandaki etkinlikler (plan_item_id) ve atölye dönemleri (workshop_id) için ortak.
// Kasadan çıkan = doğrudan alım + sözleşme payı; toplam değer = + sponsor/bağış + kurum içi kaynak.
import { sb, $, esc, errMsg, toast } from './lib.js?v=101';

export const CATS = { sanatci: 'Sanatçı / eğitmen ücreti', teknik: 'Ses-ışık-sahne', malzeme: 'Malzeme', tanitim: 'Baskı-tanıtım',
  ikram: 'İkram', ulasim: 'Ulaşım-konaklama', mekan: 'Mekân', diger: 'Diğer' };
export const SOURCES = { dogrudan: 'Doğrudan alım', sozlesme: 'Yıllık sözleşme / ihale payı', sponsor: 'Sponsor / bağış', kurum_ici: 'Kurum içi kaynak' };
const CASH = new Set(['dogrudan', 'sozlesme']);

export const tl = (n) => n == null ? '—' : Number(n).toLocaleString('tr-TR', { style: 'currency', currency: 'TRY', maximumFractionDigits: n >= 1000 ? 0 : 2 });
/** Kalemlerden özet: kasadan çıkan, toplam değer, kalem sayısı, kişi başı */
export function sumCosts(rows = [], people = null) {
  const cash = rows.filter((r) => CASH.has(r.source)).reduce((t, r) => t + Number(r.amount), 0);
  const total = rows.reduce((t, r) => t + Number(r.amount), 0);
  return { cash, total, n: rows.length, perCash: people ? cash / people : null, perTotal: people ? total / people : null };
}
/** Kalemleri etkinliğe göre gruplar: Map(id → rows) */
export async function loadCosts(kind, ids) {
  const col = kind === 'plan' ? 'plan_item_id' : 'workshop_id', m = new Map();
  if (!ids?.length) return m;
  const { data } = await sb.from('event_costs').select('*').in(col, ids).order('id');
  (data || []).forEach((r) => m.set(r[col], [...(m.get(r[col]) || []), r]));
  return m;
}

/* ---------- düzenleyici ---------- */
const modal = $('#costModal');
let ctx = null;   // { kind, id, title, people, sessions, onSave }
const opt = (o, v) => Object.entries(o).map(([k, t]) => `<option value="${k}"${k === v ? ' selected' : ''}>${esc(t)}</option>`).join('');
const rowHtml = (r = {}) => `<tr>
  <td><select class="cm-cat">${opt(CATS, r.category || 'sanatci')}</select></td>
  <td><select class="cm-src">${opt(SOURCES, r.source || 'dogrudan')}</select></td>
  <td><input class="cm-desc" maxlength="300" value="${esc(r.description || '')}" placeholder="ör. 2 saatlik konser"></td>
  <td><input class="cm-amt" type="number" min="0" step="0.01" inputmode="decimal" value="${r.amount ?? ''}" placeholder="0"></td>
  <td><input class="cm-doc" maxlength="60" value="${esc(r.doc_no || '')}" placeholder="isteğe bağlı"></td>
  <td><button type="button" class="btn sm ghost cm-del" aria-label="Kalemi sil">×</button></td></tr>`;

export async function openCostEditor(c) {
  ctx = c;
  $('#cmTitle').textContent = 'Maliyet kalemleri';
  $('#cmInfo').innerHTML = `<b>${esc(c.title)}</b>${c.sub ? `<span>${esc(c.sub)}</span>` : ''}`;
  $('#cmPeople').value = c.people ?? '';
  $('#cmPeopleHint').textContent = c.peopleHint || '';
  $('#cmPeople').readOnly = !!c.peopleLocked;
  $('#cmErr').textContent = '';
  $('#cmBody').innerHTML = '<tr><td colspan="6" class="muted">Yükleniyor…</td></tr>';
  modal.classList.add('open');
  const m = await loadCosts(c.kind, [c.id]), rows = m.get(c.id) || [];
  $('#cmBody').innerHTML = rows.length ? rows.map(rowHtml).join('') : rowHtml();
  recalc();
  setTimeout(() => $('#cmBody .cm-amt')?.focus(), 50);
}
function current() {
  return [...$('#cmBody').querySelectorAll('tr')].map((tr) => ({
    category: tr.querySelector('.cm-cat').value, source: tr.querySelector('.cm-src').value,
    description: tr.querySelector('.cm-desc').value.trim() || null, amount: tr.querySelector('.cm-amt').value.trim(),
    doc_no: tr.querySelector('.cm-doc').value.trim() || null,
  })).filter((r) => r.amount !== '' || r.description || r.doc_no);
}
function recalc() {
  const people = +$('#cmPeople').value || null;
  const s = sumCosts(current().map((r) => ({ ...r, amount: +r.amount || 0 })), people), sess = ctx?.sessions > 1 ? ctx.sessions : 0;
  $('#cmSum').innerHTML = `
    <div><span>Belediye kasasından çıkan</span><b>${tl(s.cash)}</b></div>
    <div><span>Toplam değer <small>(sponsor ve kurum içi dahil)</small></span><b>${tl(s.total)}</b></div>
    <div><span>Katılımcı başına</span><b>${people ? tl(s.perCash) : '—'}</b>${people && s.total !== s.cash ? `<small>toplam değerle ${tl(s.perTotal)}</small>` : ''}</div>
    ${sess && people ? `<div><span>Katılımcı × seans başına</span><b>${tl(s.cash / (people * sess))}</b><small>${sess} seans</small></div>` : ''}`;
}
$('#cmAdd').addEventListener('click', () => { $('#cmBody').insertAdjacentHTML('beforeend', rowHtml()); $('#cmBody tr:last-child .cm-cat').focus(); });
$('#cmBody').addEventListener('click', (e) => { if (e.target.closest('.cm-del')) { e.target.closest('tr').remove(); if (!$('#cmBody tr')) $('#cmBody').innerHTML = rowHtml(); recalc(); } });
$('#cmBody').addEventListener('input', recalc);
$('#cmBody').addEventListener('change', recalc);
$('#cmPeople').addEventListener('input', recalc);
modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('[data-close]')) modal.classList.remove('open'); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && modal.classList.contains('open')) { e.stopImmediatePropagation(); modal.classList.remove('open'); } }, true);

$('#cmForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const rows = current();
  const bad = rows.find((r) => r.amount === '' || !(+r.amount >= 0) || +r.amount >= 1e8);
  if (bad) return ($('#cmErr').textContent = 'Her kalemin tutarını girin (TL, KDV dahil).');
  const people = $('#cmPeople').value.trim();
  if (people !== '' && !/^\d+$/.test(people)) return ($('#cmErr').textContent = 'Katılımcı sayısını tam sayı olarak girin.');
  const btn = $('#cmSave');
  btn.disabled = true;
  try {
    const { error } = await sb.rpc('costs_replace', { p_kind: ctx.kind, p_id: ctx.id, p_rows: rows.map((r) => ({ ...r, amount: +r.amount })) });
    if (error) throw error;
    if (ctx.onSave) await ctx.onSave({ people: people === '' ? null : +people, rows: rows.map((r) => ({ ...r, amount: +r.amount })) });
    toast('Maliyet kalemleri kaydedildi.');
    modal.classList.remove('open');
  } catch (err) { $('#cmErr').textContent = errMsg(err); }
  finally { btn.disabled = false; }
});
