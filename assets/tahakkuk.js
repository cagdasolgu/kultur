// Yönetim paneli: Salon Takip Çizelgesi > Tahakkuk
// Dış kurumlara verilen ücretli salonlarda belediye gelir sistemindeki tahakkuk ve tahsilat durumu.
// Veri: tahakkuk-senkron edge function'ı (belediye API'si, saatlik), Excel/CSV yükleme (fin_import) ya da elle giriş.
import { sb, $, esc, errMsg, toast } from './lib.js?v=102';

const TZ = { timeZone: 'Europe/Istanbul' };
const money = (n) => Number(n || 0).toLocaleString('tr-TR', { style: 'currency', currency: 'TRY', maximumFractionDigits: 2 });
const trDate = (d) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00+03:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric', ...TZ }) : '');
const evDate = (iso) => new Date(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric', weekday: 'short', ...TZ });
const today = () => new Date().toLocaleDateString('sv-SE', TZ);

/** Tahakkuk durumları: [rozet sınıfı, etiket] */
export const FIN = {
  yok: ['bad', 'Tahakkuk yok'],
  tahakkuk: ['warn', 'Tahakkuk edildi · ödenmedi'],
  gecikti: ['bad', 'Ödeme gecikti'],
  kismi: ['warn', 'Kısmi ödendi'],
  odendi: ['ok', 'Ödendi'],
};
/** Ücretli salon tahsisinin tahakkuk / tahsilat durumu; ücretli değilse null */
export function finState(a) {
  if (a.hall_paid !== true || a.status === 'iptal') return null;
  const due = Number(a.accrual_amount ?? a.fee ?? 0), paid = Number(a.paid_amount || 0);
  if (a.payment_done || (paid > 0 && paid >= due)) return 'odendi';
  if (paid > 0) return 'kismi';
  if (a.accrual_no || a.accrual_amount != null) {
    const late = a.accrual_due ? a.accrual_due < today() : Date.parse(a.ends_at) < Date.now() - 7 * 864e5;
    return late ? 'gecikti' : 'tahakkuk';
  }
  return 'yok';
}
const pill = (s) => (s ? `<span class="fin-st ${FIN[s][0]}">${FIN[s][1]}</span>` : '');

let rows = [], recs = [], lastRun = null, apiSeen = false, filter = 'sorun', ctx = null;

async function load() {
  const since = new Date(Date.now() - 365 * 864e5).toISOString();
  const [a, r, run, api] = await Promise.all([
    sb.from('hall_allocs').select('*').eq('hall_paid', true).neq('status', 'iptal').gte('starts_at', since).order('starts_at', { ascending: false }).limit(2000),
    sb.from('fin_records').select('*').is('alloc_id', null).eq('ignored', false).order('accrual_date', { ascending: false }).limit(300),
    sb.from('fin_sync_runs').select('*').order('started_at', { ascending: false }).limit(1),
    sb.from('fin_sync_runs').select('id').in('trigger', ['zamanlayici', 'elle']).limit(1),
  ]);
  if (a.error) throw a.error;
  rows = (a.data || []).filter((x) => x.hall_paid === true && x.status !== 'iptal'); recs = r.data || []; lastRun = run.data?.[0] || null; apiSeen = !!api.data?.length;
}

const FILTERS = [['sorun', 'Takip gerekenler'], ['yok', 'Tahakkuk yok'], ['bekliyor', 'Ödeme bekliyor'], ['gecikti', 'Gecikmiş'], ['odendi', 'Ödendi'], ['hepsi', 'Tümü']];
function match(a) {
  const s = finState(a);
  if (filter === 'hepsi') return true;
  if (filter === 'sorun') return s !== 'odendi';
  if (filter === 'bekliyor') return s === 'tahakkuk' || s === 'kismi';
  return s === filter;
}

function syncLine() {
  if (!lastRun) return apiSeen ? 'Belediye sistemiyle henüz güncelleme yapılmadı.' : 'Belediye gelir sistemi API bağlantısı henüz tanımlanmadı. Bu arada gelir sisteminden alınan Excel/CSV dosyası yüklenebilir ya da tahsis kaydına elle girilebilir.';
  const when = new Date(lastRun.started_at).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short', ...TZ });
  const src = { zamanlayici: 'otomatik güncelleme', elle: 'elle güncelleme', dosya: 'dosya yükleme' }[lastRun.trigger];
  return lastRun.ok === false ? `<span class="tr-no">Son ${src} başarısız (${esc(when)}): ${esc(lastRun.error || '')}</span>`
    : `Son ${src}: <b>${esc(when)}</b> · ${lastRun.fetched} kayıt okundu, ${lastRun.matched} yeni eşleşme, ${lastRun.updated} tahsis güncellendi.`;
}

export async function renderFin(box, c) {
  ctx = c;
  box.innerHTML = '<p class="muted" style="padding:20px">Yükleniyor…</p>';
  try { await load(); } catch (e) {
    box.innerHTML = `<p class="err">${esc(errMsg(e))}</p><p class="muted">Tahakkuk tabloları henüz kurulmamış olabilir.</p>`; return;
  }
  draw(box);
}

function draw(box) {
  const st = rows.map((a) => [a, finState(a)]);
  const sum = (f) => st.filter(([, s]) => f(s)).reduce((t, [a]) => t + Number(a.accrual_amount ?? a.fee ?? 0), 0);
  const paidSum = st.reduce((t, [a, s]) => t + (s === 'odendi' && !a.paid_amount ? Number(a.accrual_amount ?? a.fee ?? 0) : Number(a.paid_amount || 0)), 0);
  const accrued = sum((s) => s !== 'yok');
  const nYok = st.filter(([, s]) => s === 'yok').length, nLate = st.filter(([, s]) => s === 'gecikti').length;
  const list = rows.filter(match).sort((x, y) => {
    const o = { gecikti: 0, yok: 1, kismi: 2, tahakkuk: 3, odendi: 4 };
    return o[finState(x)] - o[finState(y)] || Date.parse(x.starts_at) - Date.parse(y.starts_at);
  });
  box.innerHTML = `
    <div class="fin-bar">
      <p class="fin-sync">${syncLine()}</p>
      <div class="fin-acts">
        <button class="btn sm" type="button" id="finSync">Şimdi güncelle</button>
        <label class="btn sm ghost" style="cursor:pointer">Dosyadan yükle (Excel / CSV)<input type="file" id="finFile" accept=".xlsx,.xls,.csv,.txt" hidden></label>
      </div>
    </div>
    <div id="finPreview"></div>
    <div class="stats tr-stats fin-stats">
      <div class="stat"><b>${money(accrued)}</b><span>Tahakkuk edilen (son 12 ay)</span></div>
      <div class="stat"><b>${money(paidSum)}</b><span>Tahsil edilen</span></div>
      <div class="stat ${nLate ? 'alert' : ''}"><b>${money(Math.max(0, accrued - paidSum))}</b><span>Bekleyen tahsilat${nLate ? ` · <em class="fin-hl">${nLate} gecikmiş</em>` : ''}</span></div>
      <div class="stat ${nYok ? 'alert' : ''}"><b>${nYok}</b><span>Tahakkuku kesilmemiş tahsis${nYok ? ` · ${money(sum((s) => s === 'yok'))}` : ''}</span></div>
    </div>
    <div class="seg fin-seg" id="finFilter">${FILTERS.map(([k, l]) => `<button type="button" data-f="${k}" class="${k === filter ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="table-wrap"><table class="fin-table"><thead><tr><th>Etkinlik</th><th>Tarih</th><th>Salon</th><th>Vergi / T.C. no</th><th>Ücret</th><th>Tahakkuk</th><th>Ödeme</th><th>Durum</th><th></th></tr></thead><tbody>
    ${list.map((a) => { const s = finState(a); return `<tr data-fa="${a.id}" class="fin-${s}">
      <td><b>${esc(a.org_name || a.title || 'Adsız kayıt')}</b>${a.org_name && a.title ? `<div class="muted" style="font-size:12px">${esc(a.title)}</div>` : ''}</td>
      <td style="white-space:nowrap">${esc(evDate(a.starts_at))}</td>
      <td style="font-size:12px">${esc(ctx.roomName(a))}</td>
      <td>${a.payer_tax_no ? esc(a.payer_tax_no) : '<span class="muted">—</span>'}</td>
      <td>${a.fee != null ? money(a.fee) : '<span class="muted">—</span>'}</td>
      <td style="font-size:12px">${a.accrual_no || a.accrual_amount != null ? `${a.accrual_no ? `No <b>${esc(a.accrual_no)}</b><br>` : ''}${a.accrual_amount != null ? money(a.accrual_amount) : ''}${a.accrual_date ? ` · ${esc(trDate(a.accrual_date))}` : ''}${a.accrual_due ? `<br><span class="muted">Son ödeme ${esc(trDate(a.accrual_due))}</span>` : ''}` : '<span class="muted">—</span>'}</td>
      <td style="font-size:12px">${Number(a.paid_amount) > 0 ? `${money(a.paid_amount)}${a.paid_date ? `<br><span class="muted">${esc(trDate(a.paid_date))}</span>` : ''}` : a.payment_done ? 'Alındı (elle)' : '<span class="muted">—</span>'}</td>
      <td>${pill(s)}${a.fin_source === 'sistem' ? '<div class="muted" style="font-size:11px">Belediye sisteminden</div>' : ''}</td>
      <td><button type="button" class="btn sm ghost" data-fopen="${a.id}">Aç</button></td></tr>`; }).join('') || `<tr><td colspan="9" class="empty">${filter === 'sorun' ? 'Takip gereken tahsis yok. 👍' : 'Kayıt yok.'}</td></tr>`}
    </tbody></table></div>
    ${recs.length ? `<h3 class="tr-h3">Eşleşmeyen tahakkuk kayıtları <span class="muted">(${recs.length})</span></h3>
    <p class="muted" style="margin-bottom:8px">Belediye sisteminden gelen bu kayıtlar tahakkuk numarası ya da vergi no + tarih ile bir salon tahsisine eşlenemedi. Doğru tahsisi seçip eşleştirin; salonla ilgisi yoksa “İlgisiz” deyin.</p>
    <div class="table-wrap"><table class="fin-recs"><thead><tr><th>Tahakkuk</th><th>Mükellef</th><th>Tarih</th><th>Tutar</th><th>Ödenen</th><th>Açıklama</th><th>Eşleştir</th></tr></thead><tbody>
    ${recs.map((r) => `<tr data-fr="${r.id}">
      <td><b>${esc(r.accrual_no || r.ext_id)}</b></td>
      <td>${esc(r.payer_name || '')}${r.payer_tax_no ? `<div class="muted" style="font-size:12px">${esc(r.payer_tax_no)}</div>` : ''}</td>
      <td style="white-space:nowrap">${esc(trDate(r.accrual_date))}</td>
      <td>${r.accrual_amount != null ? money(r.accrual_amount) : ''}</td>
      <td>${Number(r.paid_amount) > 0 ? money(r.paid_amount) : '<span class="muted">—</span>'}</td>
      <td style="font-size:12px;white-space:normal;max-width:220px">${esc(r.description || '')}</td>
      <td><select data-fsel="${r.id}"><option value="">Tahsis seçin…</option>${candidates(r).map((a) => `<option value="${a.id}">${esc(evDate(a.starts_at))} · ${esc(a.org_name || a.title || '')}${a.fee != null ? ' · ' + money(a.fee) : ''}</option>`).join('')}</select>
        <button type="button" class="btn sm" data-fmatch="${r.id}">Eşleştir</button><button type="button" class="btn sm ghost" data-fign="${r.id}">İlgisiz</button></td></tr>`).join('')}
    </tbody></table></div>` : ''}`;
}

/** Eşleştirme adayları: kayıt tarihine yakın, henüz sistem kaydı eşlenmemiş ücretli tahsisler */
function candidates(r) {
  const t = r.accrual_date ? Date.parse(r.accrual_date) : Date.now();
  return rows.filter((a) => a.fin_source !== 'sistem' && Math.abs(Date.parse(a.starts_at) - t) < 150 * 864e5)
    .sort((x, y) => (r.payer_tax_no && y.payer_tax_no === r.payer_tax_no) - (r.payer_tax_no && x.payer_tax_no === r.payer_tax_no) || Math.abs(Date.parse(x.starts_at) - t) - Math.abs(Date.parse(y.starts_at) - t))
    .slice(0, 60);
}

/* ---------- Excel / CSV yükleme ---------- */
// Gelir sisteminden alınan listenin sütun başlıkları tanınır (büyük/küçük harf ve Türkçe karakter fark etmez).
const COLS = [
  ['paid_date', ['ödeme tarihi', 'tahsil tarihi', 'tahsilat tarihi', 'makbuz tarihi']],
  ['due_date', ['son ödeme tarihi', 'vade tarihi', 'son ödeme', 'vade']],
  ['accrual_date', ['tahakkuk tarihi', 'belge tarihi', 'tarih']],
  ['paid_amount', ['ödenen tutar', 'ödenen', 'tahsil edilen', 'tahsilat tutarı', 'ödeme tutarı']],
  ['accrual_amount', ['tahakkuk tutarı', 'borç tutarı', 'tutar', 'borç', 'toplam']],
  ['accrual_no', ['tahakkuk no', 'tahakkuk numarası', 'belge no', 'fiş no', 'tahakkuk']],
  ['ext_id', ['kayıt no', 'kayıt id', 'id', 'sıra no']],
  ['payer_tax_no', ['vergi no', 'vergi numarası', 'vkn', 'tckn', 't.c. kimlik no', 'tc kimlik no', 'kimlik no', 'vergi/tc no', 'tc no']],
  ['payer_name', ['unvan', 'ünvan', 'mükellef', 'adı soyadı', 'ad soyad', 'firma', 'kurum']],
  ['income_code', ['gelir kodu', 'gelir türü kodu']],
  ['description', ['açıklama', 'gelir türü', 'gelir adı']],
  ['src_status', ['durum', 'durumu']],
];
const norm = (s) => String(s ?? '').toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim();
function mapHeaders(head) {
  const h = head.map(norm), used = new Set(), map = {};
  for (const exact of [true, false]) {
    for (const [k, syn] of COLS) {
      if (map[k] != null) continue;
      const i = h.findIndex((x, j) => !used.has(j) && x && syn.some((s) => (exact ? x === s : x.includes(s))));
      if (i >= 0) { map[k] = i; used.add(i); }
    }
  }
  return map;
}
function num(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  let s = String(v).replace(/[^\d,.-]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s); return Number.isFinite(n) ? n : null;
}
function day(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return v.toLocaleDateString('sv-SE', TZ);
  const s = String(v).trim();
  let m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/.exec(s); if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/.exec(s); if (m) return `20${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return null;
}
function parseCsv(text) {
  const first = text.split(/\r?\n/, 1)[0] || '';
  const d = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : first.includes('\t') ? '\t' : ',';
  const out = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === d) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out.filter((r) => r.some((c) => String(c).trim()));
}
async function readFile(f) {
  if (/\.(xlsx|xls)$/i.test(f.name)) {
    const XLSX = await import('https://esm.sh/xlsx@0.18.5');
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
    return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
  }
  let text = await f.text();
  if (text.includes('�')) text = new TextDecoder('windows-1254').decode(await f.arrayBuffer());   // Türkçe Windows dosyaları
  return parseCsv(text.replace(/^﻿/, ''));
}
let pending = null;
async function onFile(f, box) {
  let grid;
  try { grid = await readFile(f); } catch (e) { return toast('Dosya okunamadı: ' + errMsg(e), 'err'); }
  const hi = grid.findIndex((r) => Object.keys(mapHeaders(r)).length >= 2);   // başlık satırı (ilk 2+ tanınan sütunlu satır)
  if (hi < 0) return toast('Sütun başlıkları tanınamadı. Dosyada "Tahakkuk No", "Tutar", "Tahakkuk Tarihi" gibi başlıklar olmalı.', 'err');
  const map = mapHeaders(grid[hi]);
  if (map.accrual_no == null && map.ext_id == null) return toast('"Tahakkuk No" sütunu bulunamadı.', 'err');
  const g = (r, k) => (map[k] == null ? null : r[map[k]]);
  pending = grid.slice(hi + 1).map((r) => ({
    ext_id: String(g(r, 'ext_id') ?? g(r, 'accrual_no') ?? '').trim(), accrual_no: String(g(r, 'accrual_no') ?? '').trim() || null,
    payer_tax_no: String(g(r, 'payer_tax_no') ?? '').replace(/\D/g, '') || null, payer_name: String(g(r, 'payer_name') ?? '').trim() || null,
    income_code: String(g(r, 'income_code') ?? '').trim() || null, description: String(g(r, 'description') ?? '').trim() || null,
    accrual_amount: num(g(r, 'accrual_amount')), accrual_date: day(g(r, 'accrual_date')), due_date: day(g(r, 'due_date')),
    paid_amount: num(g(r, 'paid_amount')) ?? 0, paid_date: day(g(r, 'paid_date')), src_status: String(g(r, 'src_status') ?? '').trim() || null,
  })).filter((x) => x.ext_id);
  const names = { accrual_no: 'Tahakkuk no', ext_id: 'Kayıt no', payer_tax_no: 'Vergi / T.C. no', payer_name: 'Mükellef', accrual_amount: 'Tahakkuk tutarı', accrual_date: 'Tahakkuk tarihi',
    due_date: 'Son ödeme', paid_amount: 'Ödenen', paid_date: 'Ödeme tarihi', income_code: 'Gelir kodu', description: 'Açıklama', src_status: 'Durum' };
  $('#finPreview').innerHTML = `<div class="info fin-prev"><b>${esc(f.name)}</b>: ${pending.length} satır okundu.
    <div style="margin:6px 0">Tanınan sütunlar: ${Object.keys(map).map((k) => `<span class="req">${names[k]} ← “${esc(grid[hi][map[k]])}”</span>`).join(' ')}</div>
    ${map.payer_tax_no == null ? '<div class="muted">Vergi / T.C. no sütunu yok: kayıtlar yalnız tahakkuk numarasıyla eşlenir.</div>' : ''}
    <div style="display:flex;gap:6px;margin-top:8px"><button type="button" class="btn sm" id="finImport">${pending.length} kaydı yükle ve eşleştir</button><button type="button" class="btn sm ghost" id="finCancel">Vazgeç</button></div></div>`;
}

/* ---------- olaylar ---------- */
export function bindFin(box) {
  box.addEventListener('change', async (e) => {
    if (e.target.id === 'finFile' && e.target.files[0]) { await onFile(e.target.files[0], box); e.target.value = ''; }
  });
  box.addEventListener('click', async (e) => {
    const f = e.target.closest('[data-f]');
    if (f && f.closest('#finFilter')) { filter = f.dataset.f; draw(box); return; }
    const o = e.target.closest('[data-fopen]') || (e.target.closest('tr[data-fa]') && !e.target.closest('button,a,select,input,label') && !matchMedia('(max-width:640px)').matches ? e.target.closest('tr[data-fa]') : null);
    if (o) { const a = rows.find((x) => x.id === +(o.dataset.fopen || o.dataset.fa)); if (a) ctx.openForm(a); return; }
    if (e.target.id === 'finCancel') { pending = null; $('#finPreview').innerHTML = ''; return; }
    if (e.target.id === 'finImport' && pending) {
      e.target.disabled = true;
      const { data, error } = await sb.rpc('fin_import', { p_rows: pending });
      if (error) { e.target.disabled = false; return toast(errMsg(error), 'err'); }
      pending = null; toast(`${data.fetched} kayıt yüklendi · ${data.matched} yeni eşleşme · ${data.updated} tahsis güncellendi.`);
      await renderFin(box, ctx); ctx.changed?.(); return;
    }
    if (e.target.id === 'finSync') {
      const b = e.target; b.disabled = true; b.textContent = 'Güncelleniyor…';
      const { data, error } = await sb.functions.invoke('tahakkuk-senkron', { body: {} });
      b.disabled = false; b.textContent = 'Şimdi güncelle';
      if (error) return toast(errMsg(error), 'err');
      if (data?.configured === false) return toast('Belediye API bilgileri henüz tanımlanmadı. Dosyadan yükleyebilirsiniz.', 'err');
      if (data?.ok === false) toast(data.error || 'Güncellenemedi.', 'err');
      else toast(`${data.fetched} kayıt okundu · ${data.matched} yeni eşleşme · ${data.updated} tahsis güncellendi.`);
      await renderFin(box, ctx); ctx.changed?.(); return;
    }
    const m = e.target.closest('[data-fmatch]'), ig = e.target.closest('[data-fign]');
    if (m || ig) {
      const id = +(m || ig).dataset[m ? 'fmatch' : 'fign'];
      const alloc = m ? +box.querySelector(`[data-fsel="${id}"]`).value : null;
      if (m && !alloc) return toast('Önce tahsisi seçin.', 'err');
      const { error } = await sb.rpc('fin_match', { p_record: id, p_alloc: alloc, p_ignore: !!ig });
      if (error) return toast(errMsg(error), 'err');
      toast(m ? 'Eşleştirildi.' : 'İlgisiz olarak işaretlendi.');
      await renderFin(box, ctx); ctx.changed?.();
    }
  });
}
