// Yönetim paneli: etkinlik kontrol listeleri (kalite dokümanı H3.01.F04 "Organizasyon / Etkinlik Genel Kontrol Listesi")
// Her plan etkinliğinin (plan_items) bir listesi olur. Aynı adlı etkinlik ertesi yıl plana girince liste otomatik kopyalanır (022).
// check_library: her listede tekrar eden maddeler, gruplar halinde tek tıkla eklenir.
import { sb, $, esc, errMsg, toast } from './lib.js?v=101';
import { buildReportXlsx } from './xlsx-sablon.js?v=101';

const modal = $('#ckModal'), libModal = $('#ckLibModal'), copyModal = $('#ckCopyModal');
const GENEL = 'Genel';
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
const trDate = (d) => (d ? d.split('-').reverse().join('.') : '');
let ev = null, checks = [], lib = null, filter = '', onChange = null, libGroup = null, libSel = new Set(), copySrc = null;

/** Plan tablosu için: etkinlik başına { done, total } (Gerek yok sayılmaz) */
export async function checkCounts(ids) {
  const out = new Map();
  if (!ids.length) return out;
  const { data } = await sb.from('plan_checks').select('plan_item_id,status').in('plan_item_id', ids).limit(20000);
  for (const c of data || []) {
    const o = out.get(c.plan_item_id) || { done: 0, total: 0 };
    if (c.status !== 'gerek_yok') { o.total++; if (c.status === 'yapildi') o.done++; }
    out.set(c.plan_item_id, o);
  }
  return out;
}

/**
 * Listeyi açar. ev: { id, title, dateText, place, office, plan_date }
 * changed: liste değişince çağrılır (plan tablosundaki sayaç için)
 */
export async function openChecklist(item, changed) {
  ev = item; onChange = changed; filter = '';
  document.querySelectorAll('#ckFilter button').forEach((b) => b.classList.toggle('on', !b.dataset.f));
  $('#ckTitle').textContent = 'Kontrol listesi';
  $('#ckInfo').textContent = [ev.title, ev.dateText, ev.place, ev.office].filter(Boolean).join(' · ');
  $('#ckBody').innerHTML = '<p class="muted" style="padding:20px">Yükleniyor…</p>';
  $('#ckFrom').textContent = '';
  modal.classList.add('open');
  const { data: en, error: e1 } = await sb.rpc('plan_checks_ensure', { p_item: ev.id });   // ilk açılışta geçen yılın listesi gelir
  if (e1) { $('#ckBody').innerHTML = `<p class="muted" style="padding:20px">${esc(errMsg(e1))}</p>`; return; }
  if (en?.from) {
    const { data: src } = await sb.from('plan_items').select('title,plan_date').eq('id', en.from).maybeSingle();
    if (src) $('#ckFrom').innerHTML = `${en.copied ? '<b>Otomatik eklendi:</b> ' : ''}Bu liste ${esc(trDate(src.plan_date))} tarihli “${esc(src.title)}” etkinliğinin listesinden kopyalandı.`;
  }
  if (en?.copied) { toast(`Önceki etkinliğin listesinden ${en.copied} madde eklendi.`); onChange?.(); }
  await load();
  loadLibrary();
}
async function load() {
  const { data, error } = await sb.from('plan_checks').select('*').eq('plan_item_id', ev.id).order('sort').order('id');
  if (error) { $('#ckBody').innerHTML = `<p class="muted" style="padding:20px">${esc(errMsg(error))}</p>`; return; }
  checks = data || [];
  render();
}
async function loadLibrary(fresh = false) {
  if (lib && !fresh) return lib;
  const { data } = await sb.from('check_library').select('*').order('sort').order('id');
  lib = data || [];
  const resp = new Set(['Organizasyon', 'Teknik', 'Basın', 'Satınalma', 'Özel Kalem', 'Görsel Sanatlar', ...lib.map((x) => x.responsible), ...checks.map((x) => x.responsible)].filter(Boolean));
  $('#ckResp').innerHTML = [...resp].sort((a, b) => a.localeCompare(b, 'tr')).map((r) => `<option value="${esc(r)}">`).join('');
  $('#ckLibTexts').innerHTML = [...new Set(lib.map((x) => x.text))].map((t) => `<option value="${esc(t)}">`).join('');
  $('#ckGrpList').innerHTML = [...new Set(lib.map((x) => x.grp))].map((g) => `<option value="${esc(g)}">`).join('');
  return lib;
}

/* ---------- liste ---------- */
const secName = (c) => c.section || GENEL;
function sections() {
  const m = new Map();
  for (const c of checks) { const k = secName(c); if (!m.has(k)) m.set(k, []); m.get(k).push(c); }
  return [...m];
}
function render() {
  const act = checks.filter((c) => c.status !== 'gerek_yok'), done = act.filter((c) => c.status === 'yapildi').length;
  $('#ckCount').textContent = checks.length ? `${done} / ${act.length} tamamlandı` : '';
  $('#ckBar').style.width = act.length ? `${(done / act.length) * 100}%` : '0';
  $('#ckBar').parentElement.style.display = checks.length ? '' : 'none';
  if (!checks.length) {
    $('#ckBody').innerHTML = `<div class="ck-empty">
      <p><b>Bu etkinliğin henüz kontrol listesi yok.</b><br>Hazır maddelerden seçerek ya da geçmiş bir etkinliğin listesini seçerek başlayabilirsiniz. Liste bir kez hazırlandığında, aynı adlı etkinlik ertesi yıl plana girince otomatik gelir.</p>
      <div class="ck-empty-act"><button class="btn" type="button" data-act="lib">+ Hazır maddelerden ekle</button><button class="btn ghost" type="button" data-act="copy">Geçmiş bir etkinliğin listesini seç</button></div>
    </div><div class="ck-suggest" id="ckSuggest" hidden></div>${newSectionRow()}`;
    suggest();
    return;
  }
  const late = (c) => c.status === 'bekliyor' && c.due_date && c.due_date < today;
  $('#ckBody').innerHTML = sections().map(([sec, list]) => {
    const vis = list.filter((c) => !filter || (filter === 'yapildi' ? c.status === 'yapildi' : c.status === 'bekliyor'));
    if (filter && !vis.length) return '';
    const sd = list.filter((c) => c.status === 'yapildi').length, st = list.filter((c) => c.status !== 'gerek_yok').length;
    return `<section class="ck-sec" data-sec="${esc(sec)}">
      <div class="ck-sec-head"><input class="ck-sec-name" value="${esc(sec)}" aria-label="Bölüm adı" maxlength="120"><span class="muted">${sd}/${st}</span></div>
      <div class="ck-rows">${vis.map((c) => `<div class="ck-row ${c.status === 'yapildi' ? 'done' : ''} ${c.status === 'gerek_yok' ? 'skip' : ''} ${late(c) ? 'late' : ''}" data-id="${c.id}">
        <label class="ck-box" title="Yapıldı"><input type="checkbox" data-f="done" ${c.status === 'yapildi' ? 'checked' : ''} ${c.status === 'gerek_yok' ? 'disabled' : ''}><span></span></label>
        <input class="ck-text" data-f="text" value="${esc(c.text)}" maxlength="500" aria-label="Yapılacak iş">
        <input class="ck-resp" data-f="responsible" value="${esc(c.responsible || '')}" list="ckResp" maxlength="120" placeholder="Sorumlu" aria-label="Sorumlu">
        <input class="ck-due" data-f="due_date" type="date" value="${c.due_date || ''}" aria-label="Son tarih" title="Son tarih">
        <input class="ck-note" data-f="note" value="${esc(c.note || '')}" maxlength="1000" placeholder="Açıklama / not" aria-label="Açıklama">
        <div class="ck-menu"><button type="button" class="ck-more" aria-label="Diğer işlemler">⋯</button>
          <div class="ck-pop">
            <button type="button" data-act="skip">${c.status === 'gerek_yok' ? 'Gerek yok işaretini kaldır' : 'Bu yıl gerek yok'}</button>
            <button type="button" data-act="up">Yukarı taşı</button><button type="button" data-act="down">Aşağı taşı</button>
            <button type="button" data-act="tolib">Hazır maddelere kaydet</button>
            <button type="button" data-act="del" class="danger">Sil</button>
          </div></div>
        ${c.done_at ? `<span class="ck-done-at" title="İşaretlenme zamanı">${new Date(c.done_at).toLocaleDateString('tr-TR')}</span>` : ''}
      </div>`).join('')}</div>
      ${filter ? '' : `<div class="ck-add"><span class="ck-plus">+</span><input data-add="${esc(sec)}" list="ckLibTexts" maxlength="500" placeholder="Madde ekle… (yazmaya başlayınca hazır maddeler önerilir, Enter ile ekleyin)"></div>`}
    </section>`;
  }).join('') + (filter ? '' : newSectionRow());
}
const newSectionRow = () => `<div class="ck-newsec"><input id="ckNewSec" maxlength="120" placeholder="+ Yeni bölüm (ör. Teknik, Konuk / sanatçı, Etkinlik günü)"><input id="ckNewSecItem" list="ckLibTexts" maxlength="500" placeholder="İlk madde"><button class="btn sm ghost" type="button" data-act="newsec">Ekle</button></div>`;

async function addItems(rows) {
  if (!rows.length) return 0;
  let s = checks.reduce((m, c) => Math.max(m, c.sort), 0);
  const ins = rows.map((r) => ({ plan_item_id: ev.id, section: r.section && r.section !== GENEL ? r.section : null, text: r.text, responsible: r.responsible || null, sort: (s += 10) }));
  const { error } = await sb.from('plan_checks').insert(ins);
  if (error) { toast(errMsg(error), 'err'); return 0; }
  await load(); onChange?.();
  return ins.length;
}
/** Yazılan madde hazır maddelerden biriyse sorumlusu da gelir */
const fromLib = (text, section) => {
  const l = (lib || []).find((x) => x.text.toLocaleLowerCase('tr') === text.toLocaleLowerCase('tr'));
  return { section, text: l ? l.text : text, responsible: l?.responsible || null };
};

const saveTimers = new Map();
async function saveField(id, field, value) {
  const c = checks.find((x) => x.id === id); if (!c) return;
  const row = {};
  if (field === 'done') row.status = value ? 'yapildi' : 'bekliyor';
  else if (field === 'text') { if (!value.trim()) return render(); row.text = value.trim(); }
  else row[field] = value.trim() === '' ? null : value.trim();
  if (Object.keys(row).every((k) => (c[k] ?? null) === row[k])) return;
  const { data, error } = await sb.from('plan_checks').update(row).eq('id', id).select().maybeSingle();
  if (error) { toast(errMsg(error), 'err'); return render(); }
  Object.assign(c, row, data?.id === id ? data : {});
  if (field === 'done' || field === 'due_date') { render(); onChange?.(); }
}
$('#ckBody').addEventListener('change', (e) => {
  const el = e.target, row = el.closest('.ck-row');
  if (el.classList.contains('ck-sec-name')) return renameSection(el.closest('.ck-sec').dataset.sec, el.value);
  if (!row || !el.dataset.f) return;
  const id = +row.dataset.id;
  clearTimeout(saveTimers.get(id + el.dataset.f));
  saveField(id, el.dataset.f, el.dataset.f === 'done' ? el.checked : el.value);
});
$('#ckBody').addEventListener('keydown', async (e) => {
  const el = e.target;
  if (e.key === 'Enter' && el.dataset.add !== undefined) {
    e.preventDefault();
    const t = el.value.trim(); if (!t) return;
    const sec = el.dataset.add;
    if (await addItems([fromLib(t, sec)])) { const n = $(`#ckBody [data-add="${CSS.escape(sec)}"]`); n?.focus(); }
  } else if (e.key === 'Enter' && (el.id === 'ckNewSec' || el.id === 'ckNewSecItem')) { e.preventDefault(); newSection(); }
  else if (e.key === 'Enter' && el.matches('.ck-row input:not([type=checkbox])')) { e.preventDefault(); el.blur(); }
});
async function newSection() {
  const sec = $('#ckNewSec').value.trim(), t = $('#ckNewSecItem').value.trim();
  if (!sec) return $('#ckNewSec').focus();
  if (!t) return $('#ckNewSecItem').focus();
  await addItems([fromLib(t, sec)]);
}
async function renameSection(old, name) {
  name = name.trim() || GENEL;
  if (name === old) return;
  const q = sb.from('plan_checks').update({ section: name === GENEL ? null : name }).eq('plan_item_id', ev.id);
  const { error } = old === GENEL ? await q.is('section', null) : await q.eq('section', old);
  if (error) toast(errMsg(error), 'err'); else toast('Bölüm adı değişti.');
  await load();
}
$('#ckBody').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.classList.contains('ck-more')) {
    const pop = b.nextElementSibling, open = pop.classList.contains('open');
    document.querySelectorAll('.ck-pop.open').forEach((p) => p.classList.remove('open'));
    if (!open) pop.classList.add('open');
    return;
  }
  const act = b.dataset.act;
  if (act === 'lib') return openLib();
  if (act === 'copy') return openCopy();
  if (act === 'newsec') return newSection();
  const row = b.closest('.ck-row'); if (!row) return;
  const c = checks.find((x) => x.id === +row.dataset.id);
  if (act === 'skip') { await sb.from('plan_checks').update({ status: c.status === 'gerek_yok' ? 'bekliyor' : 'gerek_yok' }).eq('id', c.id); await load(); onChange?.(); }
  else if (act === 'del') {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Silinsin mi? Tekrar basın'; return; }
    await sb.from('plan_checks').delete().eq('id', c.id); await load(); onChange?.();
  } else if (act === 'up' || act === 'down') {
    const list = checks.filter((x) => secName(x) === secName(c)), i = list.indexOf(c), o = list[act === 'up' ? i - 1 : i + 1];
    if (!o) return;
    const [a, z] = c.sort === o.sort ? [c.sort + (act === 'up' ? -1 : 1), o.sort] : [o.sort, c.sort];
    await Promise.all([sb.from('plan_checks').update({ sort: a }).eq('id', c.id), sb.from('plan_checks').update({ sort: z }).eq('id', o.id)]);
    await load();
  } else if (act === 'tolib') {
    const { error } = await sb.from('check_library').insert({ grp: 'Sık kullanılanlar', section: c.section, text: c.text, responsible: c.responsible, sort: 100000 });
    toast(error ? (error.code === '23505' ? 'Bu madde zaten hazır maddelerde.' : errMsg(error)) : 'Madde “Sık kullanılanlar” grubuna kaydedildi.', error && error.code !== '23505' ? 'err' : undefined);
    loadLibrary(true);
  }
});
document.addEventListener('click', (e) => { if (!e.target.closest('.ck-menu')) document.querySelectorAll('.ck-pop.open').forEach((p) => p.classList.remove('open')); });
$('#ckFilter').addEventListener('click', (e) => {
  const b = e.target.closest('[data-f]'); if (!b) return;
  filter = b.dataset.f; document.querySelectorAll('#ckFilter button').forEach((x) => x.classList.toggle('on', x === b)); render();
});

/* ---------- hazır maddeler ---------- */
$('#ckLibBtn').addEventListener('click', () => openLib());
async function openLib() {
  libSel = new Set(); $('#ckLibQ').value = '';
  await loadLibrary(true);
  const groups = [...new Set(lib.map((x) => x.grp))];
  if (!libGroup || !groups.includes(libGroup)) libGroup = groups[0] || null;
  renderLib(); libModal.classList.add('open');
  setTimeout(() => $('#ckLibQ').focus(), 50);
}
const inList = (t) => checks.some((c) => c.text.toLocaleLowerCase('tr') === t.toLocaleLowerCase('tr'));
function renderLib() {
  const q = $('#ckLibQ').value.trim().toLocaleLowerCase('tr');
  const groups = [...new Set(lib.map((x) => x.grp))];
  $('#ckGroups').innerHTML = groups.map((g) => {
    const n = lib.filter((x) => x.grp === g).length, s = lib.filter((x) => x.grp === g && libSel.has(x.id)).length;
    return `<button type="button" class="${!q && g === libGroup ? 'on' : ''}" data-g="${esc(g)}"><span>${esc(g)}</span><small>${s ? `<b>${s} seçili</b> · ` : ''}${n}</small></button>`;
  }).join('');
  const items = lib.filter((x) => (q ? `${x.text} ${x.section || ''} ${x.responsible || ''}`.toLocaleLowerCase('tr').includes(q) : x.grp === libGroup));
  const by = new Map();
  for (const x of items) { const k = q ? `${x.grp} › ${x.section || GENEL}` : x.section || GENEL; if (!by.has(k)) by.set(k, []); by.get(k).push(x); }
  $('#ckLibList').innerHTML = [...by].map(([sec, xs]) => {
    const free = xs.filter((x) => !inList(x.text));
    return `<div class="ck-lib-sec"><div class="ck-lib-sh"><b>${esc(sec)}</b>${free.length ? `<button type="button" class="linkbtn" data-all="${xs.map((x) => x.id).join(',')}">${free.every((x) => libSel.has(x.id)) ? 'Seçimi kaldır' : 'Tümünü seç'}</button>` : ''}</div>
      ${xs.map((x) => `<label class="ck-lib-item ${inList(x.text) ? 'has' : ''}"><input type="checkbox" data-id="${x.id}" ${libSel.has(x.id) ? 'checked' : ''} ${inList(x.text) ? 'disabled' : ''}>
        <span>${esc(x.text)}${inList(x.text) ? ' <em>listede</em>' : ''}</span>${x.responsible ? `<small>${esc(x.responsible)}</small>` : '<small></small>'}
        <button type="button" class="ck-lib-del" data-del="${x.id}" title="Hazır maddelerden sil" aria-label="Hazır maddelerden sil">×</button></label>`).join('')}</div>`;
  }).join('') || `<p class="muted" style="padding:16px">${q ? 'Aramaya uyan madde yok.' : 'Bu grupta madde yok.'}</p>`;
  $('#ckLibSel').textContent = libSel.size ? `${libSel.size} madde seçildi` : '';
  $('#ckLibAdd').disabled = !libSel.size;
  $('#ckLibAdd').textContent = libSel.size ? `${libSel.size} maddeyi ekle` : 'Seçilenleri ekle';
}
$('#ckGroups').addEventListener('click', (e) => { const b = e.target.closest('[data-g]'); if (!b) return; libGroup = b.dataset.g; $('#ckLibQ').value = ''; renderLib(); });
$('#ckLibQ').addEventListener('input', renderLib);
$('#ckLibList').addEventListener('change', (e) => { const id = +e.target.dataset.id; if (!id) return; e.target.checked ? libSel.add(id) : libSel.delete(id); renderLib(); });
$('#ckLibList').addEventListener('click', async (e) => {
  const all = e.target.closest('[data-all]');
  if (all) {
    const ids = all.dataset.all.split(',').map(Number).filter((id) => !inList(lib.find((x) => x.id === id).text));
    const on = ids.every((id) => libSel.has(id));
    ids.forEach((id) => (on ? libSel.delete(id) : libSel.add(id)));
    return renderLib();
  }
  const del = e.target.closest('[data-del]');
  if (del) {
    e.preventDefault();
    if (del.dataset.sure !== '1') { del.dataset.sure = '1'; del.textContent = 'Sil?'; del.classList.add('sure'); setTimeout(() => { if (del.isConnected) { del.dataset.sure = ''; del.textContent = '×'; del.classList.remove('sure'); } }, 3000); return; }
    const { error } = await sb.from('check_library').delete().eq('id', +del.dataset.del);
    if (error) return toast(errMsg(error), 'err');
    libSel.delete(+del.dataset.del); await loadLibrary(true); renderLib();
  }
});
$('#ckLibAdd').addEventListener('click', async () => {
  const rows = lib.filter((x) => libSel.has(x.id)).map((x) => ({ section: x.section, text: x.text, responsible: x.responsible }));
  const n = await addItems(rows);
  if (n) { libModal.classList.remove('open'); toast(`${n} madde eklendi.`); }
});
$('#ckNlAdd').addEventListener('click', async () => {
  const v = (s) => $(s).value.trim() || null;
  const row = { grp: v('#ckNlGrp') || libGroup || 'Sık kullanılanlar', section: v('#ckNlSec'), text: v('#ckNlText'), responsible: v('#ckNlResp'), sort: 100000 };
  if (!row.text) return $('#ckNlText').focus();
  const { data, error } = await sb.from('check_library').insert(row).select().single();
  if (error) return toast(error.code === '23505' ? 'Bu madde bu grupta zaten var.' : errMsg(error), 'err');
  $('#ckNlText').value = ''; libGroup = row.grp;
  await loadLibrary(true); if (data?.id) libSel.add(data.id); renderLib();
  toast('Hazır madde kaydedildi.');
});

/* ---------- başka etkinlikten kopyala ---------- */
// Otomatik eşleşme yalnız adı (sayılar ve noktalama dışında) aynı olan etkinliklerde olur.
// Adı biraz değişmişse ("Festivali" → "Fest", eklenen bir kelime…) benzer adlı geçmiş listeler öneri olarak öne çıkar.
const norm = (t) => (t || '').replace(/İ/g, 'i').replace(/I/g, 'ı').toLocaleLowerCase('tr').replace(/[0-9]+/g, ' ').replace(/[^\p{L}]+/gu, ' ').trim();
const STOP = new Set(['ve', 'ile', 'için', 'de', 'da', 'the', 'etkinliği', 'etkinlik', 'nilüfer', 'belediyesi']);
function similarity(a, b) {
  const A = norm(a), B = norm(b);
  if (!A || !B) return 0;
  if (A === B) return 1;
  const ta = [...new Set(A.split(' ').filter((w) => w.length > 1 && !STOP.has(w)))], tb = [...new Set(B.split(' ').filter((w) => w.length > 1 && !STOP.has(w)))];
  const same = (x, y) => x === y || (x.length >= 4 && y.length >= 4 && (x.startsWith(y) || y.startsWith(x)));   // fest ~ festivali, söyleşi ~ söyleşileri
  const hit = ta.filter((x) => tb.some((y) => same(x, y))).length;
  const tok = ta.length && tb.length ? hit / Math.max(1, Math.min(ta.length, tb.length)) * (0.75 + 0.25 * Math.min(ta.length, tb.length) / Math.max(ta.length, tb.length)) : 0;
  const bi = (x) => { const r = new Map(), z = x.replace(/ /g, ''); for (let i = 0; i < z.length - 1; i++) { const k = z.slice(i, i + 2); r.set(k, (r.get(k) || 0) + 1); } return r; };
  const ba = bi(A), bb = bi(B); let inter = 0, na = 0, nb = 0;
  ba.forEach((v, k) => { na += v; inter += Math.min(v, bb.get(k) || 0); }); bb.forEach((v) => (nb += v));
  const dice = na + nb ? (2 * inter) / (na + nb) : 0;
  return Math.max(tok, dice);
}
const SIM = 0.5;
let copyList = [];
/** Kontrol listesi olan diğer etkinlikler; ada benzerliğe göre sıralı, ilk maddelerden önizleme ile */
async function loadCandidates() {
  const { data: cs } = await sb.from('plan_checks').select('plan_item_id,text,sort').neq('plan_item_id', ev.id).order('sort').limit(20000);
  const by = new Map(); (cs || []).forEach((c) => { if (!by.has(c.plan_item_id)) by.set(c.plan_item_id, []); by.get(c.plan_item_id).push(c.text); });
  const ids = [...by.keys()];
  const { data } = ids.length ? await sb.from('plan_items').select('id,title,plan_date,place').in('id', ids).order('plan_date', { ascending: false }) : { data: [] };
  copyList = (data || []).filter((x) => x.id !== ev.id && by.has(x.id))
    .map((x) => ({ ...x, n: by.get(x.id).length, preview: by.get(x.id).slice(0, 4), sim: similarity(ev.title, x.title) }))
    .sort((x, y) => (y.sim >= SIM) - (x.sim >= SIM) || (y.sim >= SIM ? y.sim - x.sim : 0) || y.plan_date.localeCompare(x.plan_date));
  return copyList;
}
/** Liste boşsa: benzer adlı geçmiş etkinlikleri öner */
async function suggest() {
  const box = $('#ckSuggest'); if (!box) return;
  await loadCandidates();
  const top = copyList.filter((x) => x.sim >= SIM).slice(0, 3);
  if (!checks.length && top.length) {
    box.innerHTML = `<h4>Geçmiş yıllardan benzer adlı etkinlikler</h4><p class="muted">Adı birebir aynı olmadığı için liste otomatik gelmedi. Aynı etkinlikse listesini kullanın; bu etkinlik ona bağlanır ve gelecek yıllarda otomatik gelir.</p>
      ${top.map((x) => `<div class="ck-sug"><div><b>${esc(x.title)}</b><small>${esc([trDate(x.plan_date), x.place, `${x.n} madde`].filter(Boolean).join(' · '))}</small>
        <span class="ck-prev">${x.preview.map(esc).join(' · ')}${x.n > x.preview.length ? ' …' : ''}</span></div>
        <button class="btn sm" type="button" data-use="${x.id}">Bu listeyi kullan</button></div>`).join('')}`;
    box.hidden = false;
  }
}
async function copyFrom(src, replace = false) {
  const { data: n, error } = await sb.rpc('plan_checks_copy_from', { p_dst: ev.id, p_src: src, p_replace: replace });
  if (error) { toast(errMsg(error), 'err'); return false; }
  const x = copyList.find((y) => y.id === src);
  if (x) $('#ckFrom').textContent = `Bu liste ${trDate(x.plan_date)} tarihli “${x.title}” etkinliğinin listesinden kopyalandı. Gelecek yıllarda da buradan devam eder.`;
  toast(`${n} madde kopyalandı.`);
  await load(); onChange?.();
  return true;
}
$('#ckBody').addEventListener('click', (e) => { const b = e.target.closest('[data-use]'); if (b) { b.disabled = true; copyFrom(+b.dataset.use); } });

$('#ckCopyBtn').addEventListener('click', () => openCopy());
async function openCopy() {
  copySrc = null; $('#ckCopyQ').value = ''; $('#ckCopyErr').textContent = ''; $('#ckCopyReplace').checked = false;
  $('#ckCopyReplace').parentElement.style.display = checks.length ? '' : 'none';
  $('#ckCopyList').innerHTML = '<p class="muted" style="padding:12px">Yükleniyor…</p>';
  copyModal.classList.add('open');
  await loadCandidates();
  renderCopy();
  setTimeout(() => $('#ckCopyQ').focus(), 50);
}
function renderCopy() {
  const q = norm($('#ckCopyQ').value);
  const xs = copyList.filter((x) => !q || norm(x.title).includes(q) || x.preview.some((t) => norm(t).includes(q)));
  $('#ckCopyList').innerHTML = xs.map((x) => `<label class="ck-copy-item ${copySrc === x.id ? 'on' : ''}"><input type="radio" name="ckSrc" value="${x.id}" ${copySrc === x.id ? 'checked' : ''}>
    <span><b>${esc(x.title)}${x.sim >= SIM ? ' <i class="ck-sim">Benzer ad</i>' : ''}</b><small>${esc([trDate(x.plan_date), x.place].filter(Boolean).join(' · '))}</small>
      <span class="ck-prev">${x.preview.map(esc).join(' · ')}${x.n > x.preview.length ? ' …' : ''}</span></span><em>${x.n} madde</em></label>`).join('')
    || `<p class="muted" style="padding:12px">${copyList.length ? 'Aramaya uyan etkinlik yok.' : 'Henüz kontrol listesi olan başka etkinlik yok. “Hazır maddelerden ekle” ile başlayın.'}</p>`;
  $('#ckCopyGo').disabled = !copySrc;
}
$('#ckCopyQ').addEventListener('input', renderCopy);
$('#ckCopyList').addEventListener('change', (e) => { copySrc = +e.target.value; renderCopy(); });
$('#ckCopyGo').addEventListener('click', async () => {
  $('#ckCopyGo').disabled = true;
  if (await copyFrom(copySrc, $('#ckCopyReplace').checked)) copyModal.classList.remove('open');
  else $('#ckCopyGo').disabled = false;
});

/* ---------- kapatma ---------- */
for (const m of [modal, libModal, copyModal]) m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-close]')) m.classList.remove('open'); });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const pop = document.querySelector('.ck-pop.open');
  if (pop) { e.stopImmediatePropagation(); pop.classList.remove('open'); return; }
  const top = [copyModal, libModal, modal].find((m) => m.classList.contains('open'));
  if (top) { e.stopImmediatePropagation(); top.classList.remove('open'); }
}, true);

/* ---------- Excel ve PDF (H3.01.F04) ---------- */
const ST = { bekliyor: 'Bekliyor', yapildi: 'Yapıldı', gerek_yok: 'Gerek yok' };
$('#ckXlsx').addEventListener('click', async () => {
  const b = $('#ckXlsx');
  b.disabled = true;
  try {
    const blob = await buildReportXlsx([{ name: 'Kontrol listesi', title: `Kontrol listesi · ${ev.title} · ${ev.dateText}`,
      head: ['Bölüm', 'Yapılacak iş', 'Durum', 'Sorumlu', 'Son tarih', 'Açıklama / not'], widths: [20, 60, 12, 22, 12, 40],
      rows: checks.map((c) => [secName(c), c.text, ST[c.status], c.responsible || '', trDate(c.due_date), c.note || '']) }]);
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = `Kontrol-Listesi-${ev.title.replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 60)}-${ev.plan_date}.xlsx`; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch (err) { toast(errMsg(err), 'err'); }
  b.disabled = false;
});
$('#ckPdf').addEventListener('click', () => {
  let i = 0;
  const body = sections().map(([sec, list]) => `<tr class="pp-sec"><td colspan="6">${esc(sec)}</td></tr>` + list.map((c) => `<tr class="${c.status === 'gerek_yok' ? 'pp-skip' : ''}">
    <td>${++i}</td><td class="pp-l">${esc(c.text)}</td><td>${c.status === 'yapildi' ? '✓' : ''}</td><td>${c.status === 'gerek_yok' ? '—' : ''}</td>
    <td class="pp-l">${esc(c.responsible || '')}</td><td class="pp-l">${esc([c.status === 'gerek_yok' ? 'Gerek yok' : '', c.due_date ? `Son tarih: ${trDate(c.due_date)}` : '', c.note || ''].filter(Boolean).join(' · '))}</td></tr>`).join('')).join('');
  $('#plPrint').innerHTML = `<div class="pp-doc pp-ck">
    <table class="pp-head"><tr><td class="pp-logo"><img src="assets/sablon/logo.jpg" alt="Nilüfer Belediyesi"></td>
      <td class="pp-title">ORGANİZASYON / ETKİNLİK<br>GENEL KONTROL LİSTESİ</td>
      <td class="pp-meta"><div><span>Tarih</span>: ${trDate(today)}</div><div><span>Madde</span>: ${checks.length}</div></td></tr>
      <tr><td colspan="3" class="pp-month">ETKİNLİK ADI : ${esc(ev.title)}<span style="float:right">TARİH : ${esc(ev.dateText)}</span></td></tr></table>
    <table class="pp-table"><thead><tr><th style="width:5%">SIRA</th><th style="width:40%">YAPILACAK İŞLER</th><th style="width:8%">YAPILDI</th><th style="width:9%">YAPILMADI</th><th style="width:15%">SORUMLU</th><th style="width:23%">AÇIKLAMA</th></tr></thead>
      <tbody>${body}</tbody></table>
    <div class="pp-foot"><span>H3.01.F04</span><span>Rev.: 19.10.2015 / 0</span></div></div>`;
  document.body.classList.add('print-plan');
  const img = $('#plPrint img'), go = () => { document.title = `Kontrol Listesi ${ev.title}`; window.print(); };
  img.complete ? go() : (img.onload = img.onerror = go);
});
