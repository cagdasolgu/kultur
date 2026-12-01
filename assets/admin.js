import { sb, $, esc, errMsg, toast, mountChrome, initAccount, CATS, STATUS, fmtDate, fmtDateTime } from './lib.js';

mountChrome();

let workshops = [];
let regs = [];
let editing = null;

async function loadAll() {
  const [w, r] = await Promise.all([
    sb.from('workshops').select('*').order('start_date', { ascending: true, nullsFirst: false }),
    sb.from('registrations')
      .select('id,status,note,created_at,workshop_id,profiles(first_name,last_name,phone,email,neighborhood,birth_year)')
      .order('created_at', { ascending: true }),
  ]);
  if (w.error) return toast(errMsg(w.error), 'err');
  if (r.error) return toast(errMsg(r.error), 'err');
  workshops = w.data; regs = r.data;
  renderStats(); renderWs(); fillWsSelect(); renderRegs();
}

const count = (wid, st) => regs.filter((r) => r.workshop_id === wid && r.status === st).length;

function renderStats() {
  const active = workshops.filter((w) => w.is_published).length;
  const kay = regs.filter((r) => r.status === 'kayitli').length;
  const yed = regs.filter((r) => r.status === 'yedek').length;
  const people = new Set(regs.filter((r) => r.status !== 'iptal').map((r) => r.profiles?.email)).size;
  $('#stats').innerHTML = [
    [active, 'Yayındaki atölye/eğitim'], [kay, 'Aktif kayıt'], [yed, 'Yedek listede'], [people, 'Kayıtlı vatandaş'],
  ].map(([n, l]) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`).join('');
}

/* ---------- ATÖLYELER ---------- */
function renderWs() {
  const q = $('#wsSearch').value.toLocaleLowerCase('tr');
  const rows = workshops.filter((w) => !q || (w.title + ' ' + w.place).toLocaleLowerCase('tr').includes(q));
  $('#wsBody').innerHTML = rows.length ? rows.map((w) => {
    const k = count(w.id, 'kayitli'), y = count(w.id, 'yedek');
    return `<tr>
      <td><b>${esc(w.title)}</b></td>
      <td>${w.kind === 'egitim' ? 'Eğitim' : 'Atölye'}</td>
      <td>${esc(CATS[w.category])}</td>
      <td>${esc(w.place)}</td>
      <td>${esc(w.schedule)}</td>
      <td>${fmtDate(w.start_date)}</td>
      <td>${k}/${w.capacity}${y ? ` <span class="status yedek">+${y} yedek</span>` : ''}</td>
      <td><label class="switch"><input type="checkbox" data-pub="${w.id}" ${w.is_published ? 'checked' : ''}> ${w.is_published ? 'Evet' : 'Hayır'}</label></td>
      <td>
        <button class="btn sm ghost" data-list="${w.id}">Kayıtlar</button>
        <button class="btn sm ghost" data-edit="${w.id}">Düzenle</button>
        <button class="btn sm danger" data-del="${w.id}">Sil</button>
      </td></tr>`;
  }).join('') : '<tr><td colspan="9" class="muted" style="text-align:center;padding:24px">Atölye bulunamadı.</td></tr>';
}
$('#wsSearch').addEventListener('input', renderWs);

$('#wsBody').addEventListener('change', async (e) => {
  const id = e.target.dataset.pub; if (!id) return;
  const { error } = await sb.from('workshops').update({ is_published: e.target.checked }).eq('id', id);
  if (error) { toast(errMsg(error), 'err'); e.target.checked = !e.target.checked; return; }
  toast(e.target.checked ? 'Atölye yayına alındı.' : 'Atölye yayından kaldırıldı.');
  loadAll();
});

$('#wsBody').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.edit) openWs(workshops.find((w) => w.id === +b.dataset.edit));
  if (b.dataset.list) { switchTab('regs'); $('#fWs').value = b.dataset.list; renderRegs(); }
  if (b.dataset.del) {
    const w = workshops.find((x) => x.id === +b.dataset.del);
    const n = regs.filter((r) => r.workshop_id === w.id).length;
    if (b.dataset.sure !== '1') {
      b.dataset.sure = '1';
      b.textContent = n ? `${n} kayıt da silinir, emin misiniz?` : 'Emin misiniz?';
      setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Sil'; }, 5000);
      return;
    }
    const { error } = await sb.from('workshops').delete().eq('id', w.id);
    if (error) return toast(errMsg(error), 'err');
    toast('Atölye silindi.');
    loadAll();
  }
});

const wsModal = $('#wsModal');
function openWs(w = null) {
  editing = w;
  $('#wsTitle').textContent = w ? 'Atölyeyi Düzenle' : 'Yeni Atölye / Eğitim';
  $('#wTitle').value = w?.title || '';
  $('#wKind').value = w?.kind || 'atolye';
  $('#wCat').value = w?.category || 'sanat';
  $('#wPlace').value = w?.place || '';
  $('#wSchedule').value = w?.schedule || '';
  $('#wStart').value = w?.start_date || '';
  $('#wCap').value = w?.capacity || '';
  $('#wDesc').value = w?.description || '';
  $('#wImg').value = w?.image_url || '';
  $('#wPub').checked = w ? w.is_published : true;
  $('#wErr').classList.remove('show');
  wsModal.classList.add('open');
}
const closeWs = () => wsModal.classList.remove('open');
wsModal.addEventListener('click', (e) => { if (e.target === wsModal || e.target.closest('[data-close]')) closeWs(); });
$('#newWs').addEventListener('click', () => openWs());
$('#wKind').addEventListener('change', () => { if ($('#wKind').value === 'egitim') $('#wCat').value = 'egitim'; });

$('#wsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fail = (m) => { const x = $('#wErr'); x.textContent = m; x.classList.add('show'); };
  const row = {
    title: $('#wTitle').value.trim(), kind: $('#wKind').value, category: $('#wCat').value,
    place: $('#wPlace').value.trim(), schedule: $('#wSchedule').value.trim(),
    start_date: $('#wStart').value || null, capacity: +$('#wCap').value,
    description: $('#wDesc').value.trim() || null, image_url: $('#wImg').value.trim() || null,
    is_published: $('#wPub').checked,
  };
  if (row.title.length < 2 || !row.place || !row.schedule) return fail('Başlık, yer ve program zorunludur.');
  if (!(row.capacity > 0)) return fail('Kontenjan 1 veya daha büyük olmalıdır.');
  if (row.image_url && !/^https:\/\//.test(row.image_url)) return fail('Görsel adresi https:// ile başlamalıdır.');
  if (editing && row.capacity < count(editing.id, 'kayitli')) {
    return fail(`Bu atölyede ${count(editing.id, 'kayitli')} aktif kayıt var; kontenjan bundan az olamaz.`);
  }
  const q = editing ? sb.from('workshops').update(row).eq('id', editing.id) : sb.from('workshops').insert(row);
  const { error } = await q;
  if (error) return fail(errMsg(error));
  toast(editing ? 'Atölye güncellendi.' : 'Atölye eklendi.');
  closeWs(); loadAll();
});

/* ---------- KAYITLAR ---------- */
function fillWsSelect() {
  const cur = $('#fWs').value;
  $('#fWs').innerHTML = '<option value="">Tüm atölyeler</option>' +
    workshops.map((w) => `<option value="${w.id}">${esc(w.title)}</option>`).join('');
  $('#fWs').value = cur;
}

function filteredRegs() {
  const wid = $('#fWs').value, st = $('#fStatus').value, q = $('#fSearch').value.toLocaleLowerCase('tr').trim();
  return regs.filter((r) => {
    if (wid && r.workshop_id !== +wid) return false;
    if (st && r.status !== st) return false;
    if (q) {
      const p = r.profiles || {};
      const hay = `${p.first_name} ${p.last_name} ${p.phone} ${p.email}`.toLocaleLowerCase('tr');
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderRegs() {
  const rows = filteredRegs();
  const wTitle = (id) => workshops.find((w) => w.id === id)?.title || '';
  $('#regCount').textContent = `${rows.length} kayıt listeleniyor`;
  $('#regBody').innerHTML = rows.length ? rows.map((r) => {
    const p = r.profiles || {};
    return `<tr>
      <td><b>${esc(p.first_name)} ${esc(p.last_name)}</b></td>
      <td><a href="tel:${esc(p.phone)}">${esc(p.phone)}</a></td>
      <td>${esc(p.email)}</td>
      <td>${esc(p.neighborhood || '')}</td>
      <td>${esc(p.birth_year || '')}</td>
      <td>${esc(wTitle(r.workshop_id))}</td>
      <td><span class="status ${r.status}">${STATUS[r.status]}</span></td>
      <td>${fmtDateTime(r.created_at)}</td>
      <td style="white-space:normal;max-width:200px">${esc(r.note || '')}</td>
      <td>
        ${r.status === 'yedek' ? `<button class="btn sm ghost" data-promote="${r.id}">Asıl listeye al</button>` : ''}
        ${r.status !== 'iptal' ? `<button class="btn sm danger" data-cancel="${r.id}">İptal</button>` : ''}
      </td></tr>`;
  }).join('') : '<tr><td colspan="10" class="muted" style="text-align:center;padding:24px">Kayıt bulunamadı.</td></tr>';
}
['#fWs', '#fStatus'].forEach((s) => $(s).addEventListener('change', renderRegs));
$('#fSearch').addEventListener('input', renderRegs);

$('#regBody').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.cancel) {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Emin misiniz?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'İptal'; }, 4000); return; }
    const { error } = await sb.rpc('cancel_registration', { p_id: +b.dataset.cancel });
    if (error) return toast(errMsg(error), 'err');
    toast('Kayıt iptal edildi; varsa sıradaki yedek asıl listeye alındı.');
  }
  if (b.dataset.promote) {
    const r = regs.find((x) => x.id === +b.dataset.promote);
    const w = workshops.find((x) => x.id === r.workshop_id);
    if (count(w.id, 'kayitli') >= w.capacity && b.dataset.sure !== '1') {
      b.dataset.sure = '1'; b.textContent = 'Kontenjan aşılacak, emin misiniz?';
      setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Asıl listeye al'; }, 5000);
      return;
    }
    const { error } = await sb.from('registrations').update({ status: 'kayitli', updated_at: new Date().toISOString() }).eq('id', r.id);
    if (error) return toast(errMsg(error), 'err');
    toast('Asıl listeye alındı.');
  }
  loadAll();
});

$('#csvBtn').addEventListener('click', () => {
  const rows = filteredRegs();
  if (!rows.length) return toast('Aktarılacak kayıt yok.', 'err');
  const wTitle = (id) => workshops.find((w) => w.id === id)?.title || '';
  // Excel'de formül enjeksiyonunu önle (=,+,-,@ ile başlayan hücreler)
  const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const head = ['Ad', 'Soyad', 'Telefon', 'E-posta', 'Mahalle', 'Doğum Yılı', 'Atölye', 'Durum', 'Kayıt Tarihi', 'Not'];
  const lines = rows.map((r) => {
    const p = r.profiles || {};
    return [p.first_name, p.last_name, p.phone, p.email, p.neighborhood, p.birth_year, wTitle(r.workshop_id), STATUS[r.status], fmtDateTime(r.created_at), r.note].map(cell).join(';');
  });
  const blob = new Blob(['﻿' + [head.map(cell).join(';'), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  const wid = $('#fWs').value;
  a.href = URL.createObjectURL(blob);
  a.download = `kayitlar-${wid ? wTitle(+wid).replace(/[^\wçğıöşüÇĞİÖŞÜ]+/g, '-') : 'tumu'}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
});

/* ---------- SEKMELER ---------- */
function switchTab(t) {
  document.querySelectorAll('#adminTabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
  $('#tab-ws').style.display = t === 'ws' ? '' : 'none';
  $('#tab-regs').style.display = t === 'regs' ? '' : 'none';
}
$('#adminTabs').addEventListener('click', (e) => e.target.dataset.t && switchTab(e.target.dataset.t));

/* ---------- BAŞLAT ---------- */
const { session, isAdmin } = await initAccount();
if (!session) location.replace('giris.html?next=admin.html');
else if (!isAdmin) $('#denied').style.display = '';
else { $('#app').style.display = ''; loadAll(); }
