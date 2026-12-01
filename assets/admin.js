import { sb, $, esc, errMsg, toast, mountChrome, initAccount, STATUS, fmtDate, fmtDateTime, cssUrl, uploadImage, applySettings, GENDERS, EDUCATION, ageOn, requirementParts } from './lib.js?v=6';

mountChrome();

let workshops = [], regs = [], categories = [], departments = [], offices = [], banners = [], settings = {};
let venues = [], venueImages = [], rooms = [], attendanceCount = new Map();
let editing = null, editingCat = null, editingBan = null;

const deptName = (id) => departments.find((d) => d.id === id)?.name || '';
const officeName = (id) => offices.find((o) => o.id === id)?.name || '';
const catName = (id) => categories.find((c) => c.id === id)?.name || '';
const wTitle = (id) => workshops.find((w) => w.id === id)?.title || '';
const count = (wid, st) => regs.filter((r) => r.workshop_id === wid && r.status === st).length;
const opts = (list, first) => (first ? `<option value="">${first}</option>` : '') + list.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('');

/** "Emin misiniz?" iki tıklamalı onay */
function confirmTwice(b, label, msg = 'Emin misiniz?') {
  if (b.dataset.sure === '1') return true;
  b.dataset.sure = '1'; b.textContent = msg;
  setTimeout(() => { b.dataset.sure = ''; b.textContent = label; }, 5000);
  return false;
}

/** Görsel seçme alanı (önizleme + yükleme) */
function imgField(el) {
  const prev = el.querySelector('.img-prev'), input = el.querySelector('input[type=file]');
  let url = null, file = null, blob = null;
  input.addEventListener('change', () => {
    file = input.files[0] || null;
    if (blob) URL.revokeObjectURL(blob);
    if (file) { blob = URL.createObjectURL(file); prev.style.backgroundImage = `url('${blob}')`; }
  });
  el.querySelector('[data-clear]')?.addEventListener('click', () => { url = null; file = null; input.value = ''; prev.style.backgroundImage = ''; });
  return {
    set(u) { url = u || null; file = null; input.value = ''; prev.style.backgroundImage = u ? cssUrl(u) : ''; },
    has() { return !!(file || url); },
    async value(folder) { if (file) { url = await uploadImage(file, folder); file = null; } return url; },
  };
}
$('#wEdu').innerHTML = Object.entries(EDUCATION).map(([k, v]) => `<label><input type="checkbox" value="${k}"> ${v}</label>`).join('');
const wImg = imgField($('#wImgField')), cImg = imgField($('#cImgField')), bImg = imgField($('#bImgField'));

/* ---------- VERİ ---------- */
async function loadAll() {
  const res = await Promise.all([
    sb.from('workshops').select('*').order('start_date', { ascending: true, nullsFirst: false }),
    sb.from('registrations').select('id,status,note,created_at,workshop_id,dependent_id,ticket_code,profiles(first_name,last_name,phone,email,neighborhood,birth_date,gender,education),dependents(first_name,last_name,birth_date,gender,education)').order('created_at'),
    sb.from('categories').select('*').order('sort').order('name'),
    sb.from('departments').select('*').order('sort').order('name'),
    sb.from('offices').select('*').order('sort').order('name'),
    sb.from('banners').select('*').order('sort').order('id'),
    sb.from('site_settings').select('*'),
    sb.from('venues').select('*').order('sort').order('name'),
    sb.from('venue_images').select('*').order('sort').order('id'),
    sb.from('rooms').select('*').order('sort').order('name'),
    sb.from('attendance').select('registration_id'),
  ]);
  const bad = res.find((r) => r.error);
  if (bad) return toast(errMsg(bad.error), 'err');
  [workshops, regs, categories, departments, offices, banners] = res.slice(0, 6).map((r) => r.data);
  settings = Object.fromEntries(res[6].data.map((r) => [r.key, r.value]));
  [venues, venueImages, rooms] = res.slice(7, 10).map((r) => r.data);
  attendanceCount = new Map();
  res[10].data.forEach((a) => attendanceCount.set(a.registration_id, (attendanceCount.get(a.registration_id) || 0) + 1));
  renderVenues();
  renderStats(); renderWs(); renderRegs(); renderCats(); renderDepts(); renderBanners(); renderSite(); fillSelects();
}

function renderStats() {
  const active = workshops.filter((w) => w.is_published).length;
  const kay = regs.filter((r) => r.status === 'kayitli').length;
  const yed = regs.filter((r) => r.status === 'yedek').length;
  const people = new Set(regs.filter((r) => r.status !== 'iptal').map((r) => `${r.profiles?.email}|${r.dependent_id ?? ''}`)).size;
  $('#stats').innerHTML = [[active, 'Yayındaki etkinlik'], [kay, 'Aktif kayıt'], [yed, 'Yedek listede'], [people, 'Farklı katılımcı']]
    .map(([n, l]) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`).join('');
}

function fillSelects() {
  const keep = (sel, html) => { const v = $(sel).value; $(sel).innerHTML = html; $(sel).value = v; };
  keep('#wsCat', opts(categories, 'Tüm kategoriler'));
  keep('#wsDept', opts(departments, 'Tüm müdürlükler'));
  keep('#fDept', opts(departments, 'Tüm müdürlükler'));
  keep('#fWs', '<option value="">Tüm etkinlikler</option>' + workshops.map((w) => `<option value="${w.id}">${esc(w.title)}</option>`).join(''));
}

/* ---------- ETKİNLİKLER ---------- */
function renderWs() {
  const q = $('#wsSearch').value.toLocaleLowerCase('tr'), cat = +$('#wsCat').value, dep = +$('#wsDept').value;
  const rows = workshops.filter((w) => (!q || (w.title + ' ' + venueLabel(w)).toLocaleLowerCase('tr').includes(q)) && (!cat || w.category_id === cat) && (!dep || w.department_id === dep));
  $('#wsBody').innerHTML = rows.length ? rows.map((w) => {
    const k = count(w.id, 'kayitli'), y = count(w.id, 'yedek');
    return `<tr>
      <td><span class="thumb" style="background-image:${cssUrl(w.image_url)}"></span></td>
      <td><b>${esc(w.title)}</b></td>
      <td>${esc(catName(w.category_id))}</td>
      <td>${esc(deptName(w.department_id))}${w.office_id ? `<br><span class="muted">${esc(officeName(w.office_id))}</span>` : ''}</td>
      <td>${esc(venueLabel(w)) || '<span class="muted">—</span>'}</td>
      <td style="white-space:normal;max-width:200px">${requirementParts(w).map(esc).join(' · ') || '<span class="muted">Herkes</span>'}</td>
      <td>${fmtDate(w.start_date)}</td>
      <td>${k}/${w.capacity}${y ? ` <span class="status yedek">+${y} yedek</span>` : ''}</td>
      <td><label class="switch"><input type="checkbox" data-pub="${w.id}" ${w.is_published ? 'checked' : ''}> ${w.is_published ? 'Evet' : 'Hayır'}</label></td>
      <td><button class="btn sm ghost" data-list="${w.id}">Kayıtlar</button><button class="btn sm ghost" data-edit="${w.id}">Düzenle</button><button class="btn sm danger" data-del="${w.id}">Sil</button></td></tr>`;
  }).join('') : '<tr><td colspan="10" class="muted" style="text-align:center;padding:24px">Etkinlik bulunamadı.</td></tr>';
}
$('#wsSearch').addEventListener('input', renderWs);
['#wsCat', '#wsDept'].forEach((s) => $(s).addEventListener('change', renderWs));

$('#wsBody').addEventListener('change', async (e) => {
  const id = e.target.dataset.pub; if (!id) return;
  const { error } = await sb.from('workshops').update({ is_published: e.target.checked }).eq('id', id);
  if (error) { toast(errMsg(error), 'err'); e.target.checked = !e.target.checked; return; }
  toast(e.target.checked ? 'Etkinlik yayına alındı.' : 'Etkinlik yayından kaldırıldı.');
  loadAll();
});
$('#wsBody').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.edit) openWs(workshops.find((w) => w.id === +b.dataset.edit));
  if (b.dataset.list) { switchTab('regs'); $('#fWs').value = b.dataset.list; renderRegs(); }
  if (b.dataset.del) {
    const n = regs.filter((r) => r.workshop_id === +b.dataset.del).length;
    if (!confirmTwice(b, 'Sil', n ? `${n} kayıt da silinir, emin misiniz?` : 'Emin misiniz?')) return;
    const { error } = await sb.from('workshops').delete().eq('id', +b.dataset.del);
    if (error) return toast(errMsg(error), 'err');
    toast('Etkinlik silindi.'); loadAll();
  }
});

function fillWsOffices(selected = '') {
  const dep = +$('#wDept').value;
  const list = offices.filter((o) => o.department_id === dep);
  $('#wOffice').innerHTML = '<option value="">— Büro yok —</option>' + list.map((o) => `<option value="${o.id}">${esc(o.name)}</option>`).join('');
  $('#wOffice').value = selected || '';
  $('#wOffice').disabled = !list.length;
}
$('#wDept').addEventListener('change', () => fillWsOffices());

const venueLabel = (w) => {
  const v = venues.find((x) => x.id === w.venue_id), r = rooms.find((x) => x.id === w.room_id);
  return v ? v.name + (r ? ' · ' + r.name : '') : (w.place || '');
};
function fillWsRooms(selected = '') {
  const list = rooms.filter((r) => r.venue_id === +$('#wVenue').value);
  $('#wRoom').innerHTML = '<option value="">— Oda belirtilmedi —</option>' + list.map((r) => `<option value="${r.id}">${esc(r.name)}${r.capacity ? ` (${r.capacity} kişilik)` : ''}</option>`).join('');
  $('#wRoom').value = selected || '';
  $('#wRoom').disabled = !list.length;
}
$('#wVenue').addEventListener('change', () => fillWsRooms());
$('#wRoom').addEventListener('change', () => {
  const r = rooms.find((x) => x.id === +$('#wRoom').value);
  if (r?.capacity && !$('#wCap').value) $('#wCap').value = r.capacity;
});

const wsModal = $('#wsModal');
function openWs(w = null) {
  if (!categories.length || !departments.length || !venues.length) {
    toast('Önce en az bir kategori, bir müdürlük ve bir mekan oluşturun.', 'err');
    switchTab(!categories.length ? 'cats' : !departments.length ? 'depts' : 'venues'); return;
  }
  editing = w;
  $('#wsTitle').textContent = w ? 'Etkinliği Düzenle' : 'Yeni Etkinlik';
  $('#wCat').innerHTML = categories.map((c) => `<option value="${c.id}">${esc(c.name)}${c.is_active ? '' : ' (gizli)'}</option>`).join('');
  $('#wDept').innerHTML = opts(departments);
  $('#wTitle').value = w?.title || '';
  $('#wCat').value = w?.category_id || categories[0].id;
  $('#wDept').value = w?.department_id || departments[0].id;
  fillWsOffices(w?.office_id);
  $('#wVenue').innerHTML = venues.map((v) => `<option value="${v.id}">${esc(v.name)}${v.is_active ? '' : ' (gizli)'}</option>`).join('');
  $('#wVenue').value = w?.venue_id || venues[0].id;
  fillWsRooms(w?.room_id);
  $('#wSchedule').value = w?.schedule || '';
  $('#wStart').value = w?.start_date || '';
  $('#wCap').value = w?.capacity || '';
  $('#wDesc').value = w?.description || '';
  $('#wMinAge').value = w?.min_age ?? ''; $('#wMaxAge').value = w?.max_age ?? ''; $('#wGender').value = w?.gender || '';
  document.querySelectorAll('#wEdu input').forEach((c) => (c.checked = !!w?.education_levels?.includes(c.value)));
  wImg.set(w?.image_url);
  $('#wPub').checked = w ? w.is_published : true;
  $('#wErr').classList.remove('show');
  wsModal.classList.add('open');
}
$('#newWs').addEventListener('click', () => openWs());

$('#wsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fail = (m) => { const x = $('#wErr'); x.textContent = m; x.classList.add('show'); };
  const row = {
    title: $('#wTitle').value.trim(), category_id: +$('#wCat').value, department_id: +$('#wDept').value,
    office_id: $('#wOffice').value ? +$('#wOffice').value : null,
    venue_id: +$('#wVenue').value, room_id: $('#wRoom').value ? +$('#wRoom').value : null,
    place: null, schedule: $('#wSchedule').value.trim(),
    start_date: $('#wStart').value || null, capacity: +$('#wCap').value,
    description: $('#wDesc').value.trim() || null, is_published: $('#wPub').checked,
    min_age: $('#wMinAge').value === '' ? null : +$('#wMinAge').value,
    max_age: $('#wMaxAge').value === '' ? null : +$('#wMaxAge').value,
    gender: $('#wGender').value || null,
    education_levels: [...document.querySelectorAll('#wEdu input:checked')].map((c) => c.value),
  };
  if (!row.education_levels.length) row.education_levels = null;
  if (row.title.length < 2 || !row.venue_id || !row.schedule) return fail('Başlık, mekan ve program zorunludur.');
  if (!(row.capacity > 0)) return fail('Kontenjan 1 veya daha büyük olmalıdır.');
  if ([row.min_age, row.max_age].some((a) => a != null && (a < 0 || a > 120))) return fail('Yaş 0 ile 120 arasında olmalıdır.');
  if (row.min_age != null && row.max_age != null && row.min_age > row.max_age) return fail('En az yaş, en fazla yaştan büyük olamaz.');
  if (editing && row.capacity < count(editing.id, 'kayitli')) return fail(`Bu etkinlikte ${count(editing.id, 'kayitli')} aktif kayıt var; kontenjan bundan az olamaz.`);
  const btn = e.target.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Kaydediliyor…';
  try {
    row.image_url = await wImg.value('etkinlikler');
    const { error } = editing ? await sb.from('workshops').update(row).eq('id', editing.id) : await sb.from('workshops').insert(row);
    if (error) throw error;
    toast(editing ? 'Etkinlik güncellendi.' : 'Etkinlik eklendi.');
    wsModal.classList.remove('open'); loadAll();
  } catch (err) { fail(errMsg(err)); }
  finally { btn.disabled = false; btn.textContent = 'Kaydet'; }
});

/* ---------- KAYITLAR ---------- */
/** Kaydın katılımcısı: çocuk ise çocuk, değilse üyenin kendisi */
const participant = (r) => r.dependents ? { ...r.dependents, child: true } : { ...(r.profiles || {}), child: false };
function filteredRegs() {
  const wid = +$('#fWs').value, dep = +$('#fDept').value, st = $('#fStatus').value, q = $('#fSearch').value.toLocaleLowerCase('tr').trim();
  return regs.filter((r) => {
    if (wid && r.workshop_id !== wid) return false;
    if (dep && workshops.find((w) => w.id === r.workshop_id)?.department_id !== dep) return false;
    if (st && r.status !== st) return false;
    if (q) { const p = r.profiles || {}, d = r.dependents || {}; if (!`${p.first_name} ${p.last_name} ${d.first_name || ''} ${d.last_name || ''} ${p.phone} ${p.email}`.toLocaleLowerCase('tr').includes(q)) return false; }
    return true;
  });
}
function renderRegs() {
  const rows = filteredRegs();
  $('#regCount').textContent = `${rows.length} kayıt listeleniyor`;
  $('#regBody').innerHTML = rows.length ? rows.map((r) => {
    const p = r.profiles || {}, x = participant(r);
    return `<tr>
      <td><b>${esc(x.first_name)} ${esc(x.last_name)}</b>${x.child ? ' <span class="status yedek" style="background:#ede9fe;color:#6d28d9">Çocuk</span>' : ''}</td>
      <td>${x.birth_date ? ageOn(x.birth_date) + ' yaş' : '—'} · ${esc(GENDERS[x.gender] || '—')}</td>
      <td>${esc(EDUCATION[x.education] || '—')}</td>
      <td>${x.child ? `${esc(p.first_name)} ${esc(p.last_name)}` : '<span class="muted">Kendisi</span>'}</td>
      <td><a href="tel:${esc(p.phone)}">${esc(p.phone)}</a></td>
      <td>${esc(p.email)}</td>
      <td>${esc(wTitle(r.workshop_id))}</td>
      <td><span class="status ${r.status}">${STATUS[r.status]}</span></td>
      <td>${attendanceCount.get(r.id) ? `<b>${attendanceCount.get(r.id)}</b> gün` : '<span class="muted">—</span>'}</td>
      <td>${fmtDateTime(r.created_at)}</td>
      <td style="white-space:normal;max-width:200px">${esc(r.note || '')}</td>
      <td>${r.status === 'yedek' ? `<button class="btn sm ghost" data-promote="${r.id}">Asıl listeye al</button>` : ''}
          ${r.status !== 'iptal' ? `<button class="btn sm danger" data-cancel="${r.id}">İptal</button>` : ''}</td></tr>`;
  }).join('') : '<tr><td colspan="12" class="muted" style="text-align:center;padding:24px">Kayıt bulunamadı.</td></tr>';
}
['#fWs', '#fDept', '#fStatus'].forEach((s) => $(s).addEventListener('change', renderRegs));
$('#fSearch').addEventListener('input', renderRegs);

$('#regBody').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.cancel) {
    if (!confirmTwice(b, 'İptal')) return;
    const { error } = await sb.rpc('cancel_registration', { p_id: +b.dataset.cancel });
    if (error) return toast(errMsg(error), 'err');
    toast('Kayıt iptal edildi; varsa sıradaki yedek asıl listeye alındı.');
  }
  if (b.dataset.promote) {
    const r = regs.find((x) => x.id === +b.dataset.promote), w = workshops.find((x) => x.id === r.workshop_id);
    if (count(w.id, 'kayitli') >= w.capacity && !confirmTwice(b, 'Asıl listeye al', 'Kontenjan aşılacak, emin misiniz?')) return;
    const { error } = await sb.from('registrations').update({ status: 'kayitli', updated_at: new Date().toISOString() }).eq('id', r.id);
    if (error) return toast(errMsg(error), 'err');
    toast('Asıl listeye alındı.');
  }
  loadAll();
});

$('#csvBtn').addEventListener('click', () => {
  const rows = filteredRegs();
  if (!rows.length) return toast('Aktarılacak kayıt yok.', 'err');
  const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const head = ['Katılımcı Ad', 'Katılımcı Soyad', 'Çocuk mu?', 'Doğum Tarihi', 'Yaş', 'Cinsiyet', 'Eğitim Durumu', 'Veli/Üye Ad Soyad', 'Telefon', 'E-posta', 'Mahalle', 'Etkinlik', 'Müdürlük', 'Büro', 'Durum', 'Katılım (gün)', 'Bilet Kodu', 'Kayıt Tarihi', 'Not'];
  const lines = rows.map((r) => {
    const p = r.profiles || {}, x = participant(r), w = workshops.find((y) => y.id === r.workshop_id) || {};
    return [x.first_name, x.last_name, x.child ? 'Evet' : 'Hayır', x.birth_date ? new Date(x.birth_date + 'T00:00:00').toLocaleDateString('tr-TR') : '', x.birth_date ? ageOn(x.birth_date) : '', GENDERS[x.gender] || '', EDUCATION[x.education] || '',
      `${p.first_name} ${p.last_name}`, p.phone, p.email, p.neighborhood, w.title, deptName(w.department_id), officeName(w.office_id), STATUS[r.status], attendanceCount.get(r.id) || 0, r.ticket_code || '', fmtDateTime(r.created_at), r.note].map(cell).join(';');
  });
  const blob = new Blob(['﻿' + [head.map(cell).join(';'), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); const wid = $('#fWs').value;
  a.href = URL.createObjectURL(blob);
  a.download = `kayitlar-${wid ? wTitle(+wid).replace(/[^\wçğıöşüÇĞİÖŞÜ]+/g, '-') : 'tumu'}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click(); URL.revokeObjectURL(a.href);
});

/* ---------- KATEGORİLER ---------- */
function renderCats() {
  $('#catBody').innerHTML = categories.length ? categories.map((c) => `<tr>
    <td>${c.image_url ? `<span class="thumb" style="background-image:${cssUrl(c.image_url)}"></span>` : `<span class="thumb" style="background:${esc(c.color)}"></span>`}</td>
    <td><span class="swatch" style="background:${esc(c.color)}"></span><b>${esc(c.name)}</b></td>
    <td style="white-space:normal;max-width:280px">${esc(c.description || '')}</td>
    <td>${c.sort}</td>
    <td>${workshops.filter((w) => w.category_id === c.id).length}</td>
    <td><label class="switch"><input type="checkbox" data-cact="${c.id}" ${c.is_active ? 'checked' : ''}> ${c.is_active ? 'Evet' : 'Hayır'}</label></td>
    <td><button class="btn sm ghost" data-cedit="${c.id}">Düzenle</button><button class="btn sm danger" data-cdel="${c.id}">Sil</button></td></tr>`).join('')
    : '<tr><td colspan="7" class="muted" style="text-align:center;padding:24px">Henüz kategori yok.</td></tr>';
}
$('#catBody').addEventListener('change', async (e) => {
  const id = e.target.dataset.cact; if (!id) return;
  const { error } = await sb.from('categories').update({ is_active: e.target.checked }).eq('id', id);
  if (error) { toast(errMsg(error), 'err'); e.target.checked = !e.target.checked; return; }
  toast(e.target.checked ? 'Kategori sitede gösteriliyor.' : 'Kategori ve etkinlikleri sitede gizlendi.'); loadAll();
});
$('#catBody').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.cedit) openCat(categories.find((c) => c.id === +b.dataset.cedit));
  if (b.dataset.cdel) {
    const n = workshops.filter((w) => w.category_id === +b.dataset.cdel).length;
    if (n) return toast(`Bu kategoride ${n} etkinlik var. Önce etkinlikleri başka kategoriye taşıyın.`, 'err');
    if (!confirmTwice(b, 'Sil')) return;
    const { error } = await sb.from('categories').delete().eq('id', +b.dataset.cdel);
    if (error) return toast(errMsg(error), 'err');
    toast('Kategori silindi.'); loadAll();
  }
});
const catModal = $('#catModal');
function openCat(c = null) {
  editingCat = c;
  $('#catTitle').textContent = c ? 'Kategoriyi Düzenle' : 'Yeni Kategori';
  $('#cName').value = c?.name || ''; $('#cDesc').value = c?.description || '';
  $('#cColor').value = c?.color || '#0092a8';
  $('#cSort').value = c?.sort ?? (Math.max(0, ...categories.map((x) => x.sort)) + 1);
  $('#cActive').checked = c ? c.is_active : true;
  cImg.set(c?.image_url); $('#cErr').classList.remove('show');
  catModal.classList.add('open');
}
$('#newCat').addEventListener('click', () => openCat());
$('#catForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fail = (m) => { const x = $('#cErr'); x.textContent = m; x.classList.add('show'); };
  const row = { name: $('#cName').value.trim(), description: $('#cDesc').value.trim() || null, color: $('#cColor').value, sort: +$('#cSort').value || 0, is_active: $('#cActive').checked };
  if (row.name.length < 2) return fail('Kategori adını girin.');
  const btn = e.target.querySelector('[type=submit]'); btn.disabled = true;
  try {
    row.image_url = await cImg.value('kategoriler');
    const { error } = editingCat ? await sb.from('categories').update(row).eq('id', editingCat.id) : await sb.from('categories').insert(row);
    if (error) throw error;
    toast(editingCat ? 'Kategori güncellendi.' : 'Kategori eklendi.'); catModal.classList.remove('open'); loadAll();
  } catch (err) { fail(errMsg(err)); } finally { btn.disabled = false; }
});

/* ---------- MÜDÜRLÜKLER VE BÜROLAR ---------- */
function renderDepts() {
  $('#deptList').innerHTML = departments.length ? departments.map((d) => {
    const offs = offices.filter((o) => o.department_id === d.id);
    const n = workshops.filter((w) => w.department_id === d.id).length;
    return `<div class="dept-block">
      <div class="dept-head">
        <div><h4 data-dname="${d.id}">${esc(d.name)}</h4><span class="muted">${n} etkinlik · ${offs.length} büro</span></div>
        <div><button class="btn sm ghost" data-drename="${d.id}">Adını değiştir</button><button class="btn sm danger" data-ddel="${d.id}">Sil</button></div>
      </div>
      <div class="office-list">${offs.map((o) => `<span class="office-chip">${esc(o.name)}
        <button title="Adını değiştir" data-orename="${o.id}">✎</button><button title="Sil" data-odel="${o.id}">×</button></span>`).join('') || '<span class="muted">Henüz büro eklenmemiş.</span>'}</div>
      <form class="inline-form" data-addoffice="${d.id}"><input placeholder="Yeni büro adı" maxlength="120"><button class="btn sm" type="submit">+ Büro Ekle</button></form>
    </div>`;
  }).join('') : '<div class="empty">Henüz müdürlük eklenmemiş.</div>';
}
$('#deptForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('#deptName').value.trim(); if (name.length < 2) return toast('Müdürlük adını girin.', 'err');
  const { error } = await sb.from('departments').insert({ name, sort: departments.length + 1 });
  if (error) return toast(errMsg(error), 'err');
  $('#deptName').value = ''; toast('Müdürlük eklendi.'); loadAll();
});
$('#deptList').addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-addoffice]'); if (!f) return; e.preventDefault();
  const name = f.querySelector('input').value.trim(); if (name.length < 2) return toast('Büro adını girin.', 'err');
  const { error } = await sb.from('offices').insert({ department_id: +f.dataset.addoffice, name });
  if (error) return toast(errMsg(error), 'err');
  toast('Büro eklendi.'); loadAll();
});
/** Satır içi yeniden adlandırma */
function inlineRename(el, current, save) {
  const form = document.createElement('form'); form.className = 'inline-form'; form.style.marginTop = '0';
  form.innerHTML = `<input maxlength="120"><button class="btn sm" type="submit">Kaydet</button><button class="btn sm ghost" type="button">Vazgeç</button>`;
  form.querySelector('input').value = current;
  el.replaceWith(form); form.querySelector('input').focus();
  form.querySelector('[type=button]').addEventListener('click', () => renderDepts());
  form.addEventListener('submit', async (e) => { e.preventDefault(); const v = form.querySelector('input').value.trim(); if (v.length < 2) return; await save(v); });
}
$('#deptList').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.drename) {
    const d = departments.find((x) => x.id === +b.dataset.drename);
    inlineRename($(`[data-dname="${d.id}"]`), d.name, async (name) => {
      const { error } = await sb.from('departments').update({ name }).eq('id', d.id);
      if (error) return toast(errMsg(error), 'err'); toast('Müdürlük adı güncellendi.'); loadAll();
    });
  }
  if (b.dataset.orename) {
    const o = offices.find((x) => x.id === +b.dataset.orename);
    inlineRename(b.closest('.office-chip'), o.name, async (name) => {
      const { error } = await sb.from('offices').update({ name }).eq('id', o.id);
      if (error) return toast(errMsg(error), 'err'); toast('Büro adı güncellendi.'); loadAll();
    });
  }
  if (b.dataset.ddel) {
    const id = +b.dataset.ddel;
    if (workshops.some((w) => w.department_id === id)) return toast('Bu müdürlüğe bağlı etkinlikler var. Önce onları taşıyın veya silin.', 'err');
    if (!confirmTwice(b, 'Sil', 'Büroları da silinir, emin misiniz?')) return;
    const { error } = await sb.from('departments').delete().eq('id', id);
    if (error) return toast(errMsg(error), 'err'); toast('Müdürlük silindi.'); loadAll();
  }
  if (b.dataset.odel) {
    const id = +b.dataset.odel;
    if (workshops.some((w) => w.office_id === id)) return toast('Bu büroya bağlı etkinlikler var. Önce onları taşıyın.', 'err');
    if (!confirmTwice(b, '×', '?')) return;
    const { error } = await sb.from('offices').delete().eq('id', id);
    if (error) return toast(errMsg(error), 'err'); toast('Büro silindi.'); loadAll();
  }
});

/* ---------- BANNERLAR ---------- */
function renderBanners() {
  $('#bannerBody').innerHTML = banners.length ? banners.map((b) => `<tr>
    <td><span class="thumb" style="width:150px;height:40px;background-image:${cssUrl(b.image_url)}"></span></td>
    <td>${esc(b.title || '—')}</td>
    <td style="max-width:220px;overflow:hidden;text-overflow:ellipsis">${esc(b.link_url || '—')}</td>
    <td>${b.sort}</td>
    <td><label class="switch"><input type="checkbox" data-bact="${b.id}" ${b.is_active ? 'checked' : ''}> ${b.is_active ? 'Evet' : 'Hayır'}</label></td>
    <td><button class="btn sm ghost" data-bedit="${b.id}">Düzenle</button><button class="btn sm danger" data-bdel="${b.id}">Sil</button></td></tr>`).join('')
    : '<tr><td colspan="6" class="muted" style="text-align:center;padding:24px">Henüz banner yok. Ana sayfada varsayılan yazılı alan gösteriliyor.</td></tr>';
}
$('#bannerBody').addEventListener('change', async (e) => {
  const id = e.target.dataset.bact; if (!id) return;
  const { error } = await sb.from('banners').update({ is_active: e.target.checked }).eq('id', id);
  if (error) { toast(errMsg(error), 'err'); e.target.checked = !e.target.checked; return; }
  toast('Banner güncellendi.'); loadAll();
});
$('#bannerBody').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.bedit) openBan(banners.find((x) => x.id === +b.dataset.bedit));
  if (b.dataset.bdel) {
    if (!confirmTwice(b, 'Sil')) return;
    const { error } = await sb.from('banners').delete().eq('id', +b.dataset.bdel);
    if (error) return toast(errMsg(error), 'err'); toast('Banner silindi.'); loadAll();
  }
});
const banModal = $('#banModal');
function openBan(b = null) {
  editingBan = b;
  $('#banTitle').textContent = b ? 'Banner Düzenle' : 'Yeni Banner';
  bImg.set(b?.image_url); $('#bTitle').value = b?.title || ''; $('#bLink').value = b?.link_url || '';
  $('#bSort').value = b?.sort ?? banners.length + 1; $('#bActive').checked = b ? b.is_active : true;
  $('#bErr').classList.remove('show'); banModal.classList.add('open');
}
$('#newBanner').addEventListener('click', () => openBan());
$('#banForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fail = (m) => { const x = $('#bErr'); x.textContent = m; x.classList.add('show'); };
  if (!bImg.has()) return fail('Bir görsel seçin.');
  const link = $('#bLink').value.trim();
  if (link && !/^(https?:\/\/|[a-z0-9_-]+\.html|#)/i.test(link)) return fail('Bağlantı https:// ile başlamalı ya da site içi bir sayfa olmalı (ör. index.html#etkinlikler).');
  const btn = e.target.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Yükleniyor…';
  try {
    const row = { image_url: await bImg.value('bannerlar'), title: $('#bTitle').value.trim() || null, link_url: link || null, sort: +$('#bSort').value || 0, is_active: $('#bActive').checked };
    const { error } = editingBan ? await sb.from('banners').update(row).eq('id', editingBan.id) : await sb.from('banners').insert(row);
    if (error) throw error;
    toast(editingBan ? 'Banner güncellendi.' : 'Banner eklendi.'); banModal.classList.remove('open'); loadAll();
  } catch (err) { fail(errMsg(err)); } finally { btn.disabled = false; btn.textContent = 'Kaydet'; }
});

/* ---------- SİTE GÖRSELLERİ ---------- */
function renderSite() {
  document.querySelectorAll('[data-setting]').forEach((el) => {
    const v = settings[el.dataset.setting];
    el.querySelector('.img-prev').style.backgroundImage = v ? cssUrl(v) : (el.dataset.setting === 'logo_url' ? cssUrl($('header .logos img')?.src) : '');
  });
}
document.querySelectorAll('[data-setting]').forEach((el) => {
  const key = el.dataset.setting;
  el.querySelector('input[type=file]').addEventListener('change', async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      toast('Yükleniyor…');
      const url = await uploadImage(file, 'site');
      const { error } = await sb.from('site_settings').upsert({ key, value: url, updated_at: new Date().toISOString() });
      if (error) throw error;
      toast('Görsel güncellendi.'); await loadAll(); applySettings();
    } catch (err) { toast(errMsg(err), 'err'); } finally { e.target.value = ''; }
  });
  el.querySelector('[data-reset]').addEventListener('click', async (e) => {
    if (!confirmTwice(e.target, e.target.textContent === 'Kaldır' ? 'Kaldır' : 'Varsayılana dön')) return;
    const { error } = await sb.from('site_settings').delete().eq('key', key);
    if (error) return toast(errMsg(error), 'err');
    toast('Varsayılan görsele dönüldü.'); setTimeout(() => location.reload(), 600);
  });
});

/* ---------- MEKANLAR VE ODALAR ---------- */
const imagesOf = (vid) => venueImages.filter((i) => i.venue_id === vid);
function renderVenues() {
  $('#venueList').innerHTML = venues.length ? venues.map((v) => {
    const imgs = imagesOf(v.id), rs = rooms.filter((r) => r.venue_id === v.id);
    const n = workshops.filter((w) => w.venue_id === v.id).length;
    return `<div class="venue-block">
      <div><div class="venue-cover" style="background-image:${cssUrl(imgs[0]?.image_url)}">${imgs.length ? '' : 'Resim yok'}</div>
        ${imgs.length > 1 ? `<div class="venue-thumbs">${imgs.slice(1, 5).map((i) => `<span style="background-image:${cssUrl(i.image_url)}"></span>`).join('')}</div>` : ''}</div>
      <div>
        <div class="dept-head">
          <div><h4>${esc(v.name)} ${v.is_active ? '' : '<span class="status iptal">Gizli</span>'}</h4>
            <span class="muted">${esc(v.address || 'Adres girilmemiş')} · ${n} etkinlik · ${imgs.length} resim</span></div>
          <div><button class="btn sm ghost" data-vedit="${v.id}">Düzenle / Resimler</button><button class="btn sm danger" data-vdel="${v.id}">Sil</button></div>
        </div>
        <div class="office-list">${rs.map((r) => `<span class="office-chip">${esc(r.name)}${r.capacity ? ` <span class="muted">(${r.capacity})</span>` : ''}
          <button title="Düzenle" data-rrename="${r.id}">✎</button><button title="Sil" data-rdel="${r.id}">×</button></span>`).join('') || '<span class="muted">Henüz oda/salon eklenmemiş.</span>'}</div>
        <form class="inline-form" data-addroom="${v.id}"><input name="n" placeholder="Yeni oda / salon adı" maxlength="120"><input name="c" type="number" min="1" placeholder="Kapasite" style="max-width:120px;min-width:100px"><button class="btn sm" type="submit">+ Oda Ekle</button></form>
      </div></div>`;
  }).join('') : '<div class="empty">Henüz mekan eklenmemiş.</div>';
}
$('#venueList').addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-addroom]'); if (!f) return; e.preventDefault();
  const name = f.n.value.trim(), cap = f.c.value ? +f.c.value : null;
  if (!name) return toast('Oda adını girin.', 'err');
  const { error } = await sb.from('rooms').insert({ venue_id: +f.dataset.addroom, name, capacity: cap });
  if (error) return toast(errMsg(error), 'err');
  toast('Oda eklendi.'); loadAll();
});
$('#venueList').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.vedit) openVenue(venues.find((v) => v.id === +b.dataset.vedit));
  if (b.dataset.vdel) {
    const id = +b.dataset.vdel;
    if (workshops.some((w) => w.venue_id === id)) return toast('Bu mekanda etkinlikler var. Önce onları başka mekana taşıyın veya silin.', 'err');
    if (!confirmTwice(b, 'Sil', 'Odaları ve resimleri de silinir, emin misiniz?')) return;
    const { error } = await sb.from('venues').delete().eq('id', id);
    if (error) return toast(errMsg(error), 'err'); toast('Mekan silindi.'); loadAll();
  }
  if (b.dataset.rdel) {
    const id = +b.dataset.rdel;
    if (workshops.some((w) => w.room_id === id)) return toast('Bu odada etkinlikler var. Önce onları başka odaya taşıyın.', 'err');
    if (!confirmTwice(b, '×', '?')) return;
    const { error } = await sb.from('rooms').delete().eq('id', id);
    if (error) return toast(errMsg(error), 'err'); toast('Oda silindi.'); loadAll();
  }
  if (b.dataset.rrename) {
    const r = rooms.find((x) => x.id === +b.dataset.rrename);
    const chip = b.closest('.office-chip');
    const form = document.createElement('form'); form.className = 'inline-form'; form.style.marginTop = '0';
    form.innerHTML = `<input name="n" maxlength="120"><input name="c" type="number" min="1" placeholder="Kapasite" style="max-width:110px;min-width:90px"><button class="btn sm" type="submit">Kaydet</button><button class="btn sm ghost" type="button">Vazgeç</button>`;
    form.n.value = r.name; form.c.value = r.capacity ?? '';
    chip.replaceWith(form); form.n.focus();
    form.querySelector('[type=button]').addEventListener('click', renderVenues);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault(); const name = form.n.value.trim(); if (!name) return;
      const { error } = await sb.from('rooms').update({ name, capacity: form.c.value ? +form.c.value : null }).eq('id', r.id);
      if (error) return toast(errMsg(error), 'err'); toast('Oda güncellendi.'); loadAll();
    });
  }
});

// Mekan formu + resim galerisi
const venueModal = $('#venueModal');
let editingVenue = null, gallery = [];   // gallery: [{id?, url, file?}]
function renderGallery() {
  $('#vGallery').innerHTML = gallery.length ? gallery.map((g, i) => `
    <div class="g ${i === 0 ? 'cover' : ''} ${g.file ? 'new' : ''}" style="background-image:${g.file ? `url('${g.url}')` : cssUrl(g.url)}">
      ${i === 0 ? '<span class="tag">Kapak</span>' : ''}
      <div class="gtools">
        ${i > 0 ? `<button type="button" data-gl="${i}" title="Öne al">←</button>` : ''}
        ${i < gallery.length - 1 ? `<button type="button" data-gr="${i}" title="Geri al">→</button>` : ''}
        <button type="button" data-gx="${i}" title="Kaldır">✕</button>
      </div></div>`).join('') : '<span class="muted">Henüz resim yok. Aşağıdan bir veya birden fazla resim seçin.</span>';
}
$('#vGallery').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const swap = (a, c) => { [gallery[a], gallery[c]] = [gallery[c], gallery[a]]; };
  if (b.dataset.gl) swap(+b.dataset.gl, +b.dataset.gl - 1);
  if (b.dataset.gr) swap(+b.dataset.gr, +b.dataset.gr + 1);
  if (b.dataset.gx) { const [g] = gallery.splice(+b.dataset.gx, 1); if (g.file) URL.revokeObjectURL(g.url); }
  renderGallery();
});
$('#vFiles').addEventListener('change', (e) => {
  for (const f of e.target.files) {
    if (!/^image\/(jpeg|png|webp|gif)$/.test(f.type)) { toast(`${f.name}: yalnızca JPG, PNG, WEBP veya GIF.`, 'err'); continue; }
    if (f.size > 5 * 1024 * 1024) { toast(`${f.name}: en fazla 5 MB olabilir.`, 'err'); continue; }
    gallery.push({ file: f, url: URL.createObjectURL(f) });
  }
  e.target.value = ''; renderGallery();
});
function openVenue(v = null) {
  editingVenue = v;
  $('#venueTitle').textContent = v ? 'Mekanı Düzenle' : 'Yeni Mekan';
  $('#vName').value = v?.name || ''; $('#vAddress').value = v?.address || ''; $('#vPhone').value = v?.phone || '';
  $('#vMap').value = v?.map_url || ''; $('#vDesc').value = v?.description || '';
  $('#vSort').value = v?.sort ?? venues.length + 1; $('#vActive').checked = v ? v.is_active : true;
  gallery = v ? imagesOf(v.id).map((i) => ({ id: i.id, url: i.image_url })) : [];
  renderGallery(); $('#vErr').classList.remove('show');
  venueModal.classList.add('open');
}
$('#newVenue').addEventListener('click', () => openVenue());
$('#venueForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fail = (m) => { const x = $('#vErr'); x.textContent = m; x.classList.add('show'); };
  const row = {
    name: $('#vName').value.trim(), address: $('#vAddress').value.trim() || null, phone: $('#vPhone').value.trim() || null,
    map_url: $('#vMap').value.trim() || null, description: $('#vDesc').value.trim() || null,
    sort: +$('#vSort').value || 0, is_active: $('#vActive').checked,
  };
  if (row.name.length < 2) return fail('Mekan adını girin.');
  if (row.map_url && !/^https:\/\//.test(row.map_url)) return fail('Harita bağlantısı https:// ile başlamalıdır.');
  const btn = e.target.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Kaydediliyor…';
  try {
    let vid = editingVenue?.id;
    if (vid) { const { error } = await sb.from('venues').update(row).eq('id', vid); if (error) throw error; }
    else { const { data, error } = await sb.from('venues').insert(row).select('id').single(); if (error) throw error; vid = data.id; }
    // kaldırılan resimler
    const keep = new Set(gallery.filter((g) => g.id).map((g) => g.id));
    const removed = (editingVenue ? imagesOf(vid) : []).filter((i) => !keep.has(i.id)).map((i) => i.id);
    if (removed.length) { const { error } = await sb.from('venue_images').delete().in('id', removed); if (error) throw error; }
    // yeni resimleri yükle, sıraları kaydet
    for (let i = 0; i < gallery.length; i++) {
      const g = gallery[i];
      if (g.file) {
        btn.textContent = `Resim yükleniyor (${i + 1}/${gallery.length})…`;
        const url = await uploadImage(g.file, 'mekanlar');
        const { error } = await sb.from('venue_images').insert({ venue_id: vid, image_url: url, sort: i });
        if (error) throw error;
      } else {
        const { error } = await sb.from('venue_images').update({ sort: i }).eq('id', g.id);
        if (error) throw error;
      }
    }
    toast(editingVenue ? 'Mekan güncellendi.' : 'Mekan eklendi.');
    venueModal.classList.remove('open'); loadAll();
  } catch (err) { fail(errMsg(err)); }
  finally { btn.disabled = false; btn.textContent = 'Kaydet'; }
});

/* ---------- PERSONEL VE YETKİLER ---------- */
const ROLE = { admin: 'Yönetici', checker: 'Bilet Kontrol' };
async function loadStaff() {
  const { data, error } = await sb.rpc('admin_list_staff');
  if (error) { $('#staffBody').innerHTML = `<tr><td colspan="5">${esc(errMsg(error))}</td></tr>`; return; }
  $('#staffBody').innerHTML = data.map((u) => `<tr>
    <td><b>${esc(u.full_name)}</b>${u.user_id === myId ? ' <span class="muted">(siz)</span>' : ''}</td>
    <td>${esc(u.email)}</td>
    <td><span class="status ${u.role === 'admin' ? 'kayitli' : 'yedek'}">${ROLE[u.role]}</span></td>
    <td>${fmtDate(u.created_at)}</td>
    <td>${u.role === 'admin' && u.user_id === myId ? '' : `<button class="btn sm danger" data-revoke="${u.user_id}" data-role="${u.role}">Yetkiyi Kaldır</button>`}</td></tr>`).join('')
    || '<tr><td colspan="5" class="muted" style="text-align:center;padding:24px">Personel yok.</td></tr>';
}
$('#staffForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#staffEmail').value.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast('Geçerli bir e-posta girin.', 'err');
  const { error } = await sb.rpc('admin_grant_role', { p_email: email, p_role: $('#staffRole').value });
  if (error) return toast(errMsg(error), 'err');
  $('#staffEmail').value = ''; toast(`${ROLE[$('#staffRole').value]} yetkisi verildi.`); loadStaff();
});
$('#staffBody').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-revoke]'); if (!b) return;
  if (!confirmTwice(b, 'Yetkiyi Kaldır')) return;
  const { error } = await sb.rpc('admin_revoke_role', { p_user_id: b.dataset.revoke, p_role: b.dataset.role });
  if (error) return toast(errMsg(error), 'err');
  toast('Yetki kaldırıldı.'); loadStaff();
});

/* ---------- MODALLAR VE SEKMELER ---------- */
[wsModal, catModal, banModal, venueModal].forEach((m) => m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-close]')) m.classList.remove('open'); }));
document.addEventListener('keydown', (e) => e.key === 'Escape' && [wsModal, catModal, banModal, venueModal].forEach((m) => m.classList.remove('open')));

const TABS = ['ws', 'regs', 'cats', 'depts', 'venues', 'staff', 'banners', 'site'];
function switchTab(t) {
  document.querySelectorAll('#adminTabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
  $('#adminH').textContent = $(`#adminTabs [data-t="${t}"]`).textContent.trim();
  TABS.forEach((x) => ($('#tab-' + x).style.display = x === t ? '' : 'none'));
  history.replaceState(null, '', '#' + t);
  if (t === 'staff') loadStaff();
}
$('#adminTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) switchTab(b.dataset.t); });

/* ---------- BAŞLAT ---------- */
const { session, isAdmin } = await initAccount();
const myId = session?.user.id;
if (!session) location.replace('giris.html?next=admin.html');
else if (!isAdmin) $('#denied').style.display = '';
else {
  $('#app').style.display = '';
  if (TABS.includes(location.hash.slice(1))) switchTab(location.hash.slice(1));
  loadAll();
}
