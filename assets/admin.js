import { openPlan } from './yillik-plan.js?v=101';
import { openReports, reportBadge } from './etkinlik-rapor.js?v=101';
import { openSurveys, surveyBadge } from './anketler.js?v=101';
import { openCostEditor, sumCosts, tl } from './maliyet.js?v=101';
import { openArtists, artistBadge } from './sanatci-admin.js?v=101';
import { openTrack, trackBadge, resetTrackRooms, setTrackAccess } from './salon-takip.js?v=101';
import { sb, $, esc, errMsg, toast, mountChrome, initAccount, STATUS, fmtDate, fmtDateTime, cssUrl, uploadImage, applySettings, GENDERS, EDUCATION, ageOn, requirementParts, loadGroups, GROUP_DEFAULTS, isPhoneAccount, validTc, maskTc, NEIGHBORHOODS } from './lib.js?v=101';

mountChrome();

let workshops = [], regs = [], categories = [], departments = [], offices = [], banners = [], settings = {};
let venues = [], venueImages = [], rooms = [], attendanceCount = new Map(), programs = [];
let sessions = [], attendanceRows = [], rules = {}, strikes = [], absences = [];
let wsCosts = new Map();
/** Dönemin katılımcı sayısı: yoklama alındıysa en az bir seansa gelenler, alınmadıysa kayıtlılar */
function wsPeople(wid) {
  const ids = new Set(regs.filter((r) => r.workshop_id === wid).map((r) => r.id));
  const came = new Set(attendanceRows.filter((a) => ids.has(a.registration_id)).map((a) => a.registration_id));
  return came.size ? { n: came.size, hint: 'Yoklamaya göre en az bir seansa gelen kişi sayısı' } : { n: count(wid, 'kayitli'), hint: 'Yoklama alınmadığı için kayıtlı kişi sayısı' };
}
function wsCostBtn(w) {
  const c = sumCosts(wsCosts.get(w.id), wsPeople(w.id).n || null);
  return c.n ? `<button class="btn sm ghost" data-cost="${w.id}" title="Maliyet kalemleri${c.perCash != null ? ' · kişi başı ' + tl(c.perCash) : ''}">${tl(c.cash)}</button>` : `<button class="btn sm ghost" data-cost="${w.id}" title="Maliyet kalemleri">Maliyet</button>`;
}
let editing = null, editingCat = null, editingBan = null;
let participants = [];
/** Birim personeli ise { id, name } — yalnız kendi müdürlüğünü görür; genel yöneticide null */
let unit = null;
const PT_COLS = 'first_name,last_name,phone,birth_year,birth_date,education,tc_no,guardian_tc,gender,neighborhood,guardian_name,guardian_phone';

const deptName = (id) => departments.find((d) => d.id === id)?.name || '';
const officeName = (id) => offices.find((o) => o.id === id)?.name || '';
const catName = (id) => categories.find((c) => c.id === id)?.name || '';
const wTitle = (id) => { const w = workshops.find((x) => x.id === id); return w ? w.title + (w.term_label ? ' · ' + w.term_label : '') : ''; };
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
$('#pEdu').innerHTML = Object.entries(EDUCATION).map(([k, v]) => `<label><input type="checkbox" value="${k}"> ${v}</label>`).join('');
const pImg = imgField($('#pImgField')), cImg = imgField($('#cImgField')), bImg = imgField($('#bImgField'));

/* ---------- VERİ ---------- */
async function loadAll() {
  const res = await Promise.all([
    sb.from('workshops').select('*').order('start_date', { ascending: true, nullsFirst: false }),
    sb.from('registrations').select(`id,status,note,created_at,workshop_id,dependent_id,participant_id,ticket_code,cancel_reason,participants(${PT_COLS}),profiles(first_name,last_name,phone,email,neighborhood,birth_date,gender,education,tc_no),dependents(first_name,last_name,birth_date,gender,education)`).order('created_at'),
    sb.from('categories').select('*').order('sort').order('name'),
    sb.from('departments').select('*').order('sort').order('name'),
    sb.from('offices').select('*').order('sort').order('name'),
    sb.from('banners').select('*').order('sort').order('id'),
    sb.from('site_settings').select('*'),
    sb.from('venues').select('*').order('sort').order('name'),
    sb.from('venue_images').select('*').order('sort').order('id'),
    sb.from('rooms').select('*').order('sort').order('name'),
    sb.from('attendance').select('registration_id,session_id'),
    sb.from('sessions').select('*').order('starts_at'),
    sb.from('rules').select('*').single(),
    sb.from('strikes').select('*,profiles(first_name,last_name,phone),dependents(first_name,last_name)').order('created_at', { ascending: false }),
    sb.from('absences').select('*').order('created_at', { ascending: false }),
    sb.from('programs').select('*').order('title'),
    sb.from('participants').select('*,profiles(member_confirmed_at,created_by_staff)').order('first_name').order('last_name'),
    sb.from('event_costs').select('workshop_id,amount,source').not('workshop_id', 'is', null),
  ]);
  const bad = res.find((r) => r.error);
  if (bad) return toast(errMsg(bad.error), 'err');
  [workshops, regs, categories, departments, offices, banners] = res.slice(0, 6).map((r) => r.data);
  settings = Object.fromEntries(res[6].data.map((r) => [r.key, r.value]));
  [venues, venueImages, rooms] = res.slice(7, 10).map((r) => r.data);
  attendanceCount = new Map();
  attendanceRows = res[10].data;
  attendanceRows.forEach((a) => attendanceCount.set(a.registration_id, (attendanceCount.get(a.registration_id) || 0) + 1));
  sessions = res[11].data; rules = res[12].data || {}; strikes = res[13].data; absences = res[14].data; programs = res[15].data;
  participants = res[16].data || [];
  wsCosts = new Map(); (res[17].data || []).forEach((c) => wsCosts.set(c.workshop_id, [...(wsCosts.get(c.workshop_id) || []), c]));
  document.querySelectorAll('.rule-abs').forEach((x) => (x.textContent = rules.absence_limit ?? 3));
  renderAbsences(); fillRules();
  renderVenues();
  renderStats(); renderWs(); renderRegs(); renderCats(); renderDepts(); renderBanners(); renderSite(); fillSelects(); renderPeople();
  surveyBadge();                 // anketler: dönüş bekleyen görüş / şikâyet
  if (unit) return;              // birim personeli: genel yönetim rozetleri yüklenmez
  loadExt().then(renderCats);   // dış kaynak listesi ve kategori sayıları
  loadStudioBookings();          // stüdyo: onay bekleyen sayısı
  loadHallApps();                // salon tahsisi: yeni başvuru sayısı
  trackBadge();                  // takip çizelgesi: eksik bilgili yaklaşan kayıtlar
  artistBadge();                 // sanatçı başvuruları: yeni başvurular
  reportBadge();                 // etkinlik raporları: raporu girilmemiş geçmiş etkinlikler
}

function renderStats() {
  const active = workshops.filter((w) => w.is_published).length;
  const kay = regs.filter((r) => r.status === 'kayitli').length;
  const yed = regs.filter((r) => r.status === 'yedek').length;
  const people = new Set(regs.filter((r) => r.status !== 'iptal').map((r) => r.participant_id ? `p${r.participant_id}` : `${r.profiles?.email}|${r.dependent_id ?? ''}`)).size;
  $('#stats').innerHTML = [[active, 'Yayındaki dönem'], [kay, 'Aktif kayıt'], [yed, 'Yedek listede'], [people, 'Farklı katılımcı']]
    .map(([n, l]) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`).join('');
}

function fillSelects() {
  const keep = (sel, html) => { const v = $(sel).value; $(sel).innerHTML = html; $(sel).value = v; };
  keep('#wsCat', opts(categories, 'Tüm kategoriler'));
  keep('#wsDept', opts(departments, 'Tüm müdürlükler'));
  keep('#fDept', opts(departments, 'Tüm müdürlükler'));
  keep('#ppDept', opts(departments, 'Tüm müdürlükler'));
  keep('#fWs', '<option value="">Tüm dönemler</option>' + [...workshops].sort((a, b) => wTitle(a.id).localeCompare(wTitle(b.id), 'tr')).map((w) => `<option value="${w.id}">${esc(wTitle(w.id))}</option>`).join(''));
}

/* ---------- PROGRAMLAR VE DÖNEMLER ---------- */
const termsOf = (pid) => workshops.filter((w) => w.program_id === pid)
  .sort((a, b) => (b.start_date || '9999').localeCompare(a.start_date || '9999') || b.id - a.id);
function termState(w) {
  const list = sessions.filter((x) => x.workshop_id === w.id), now = new Date();
  if (!list.length) return ['iptal', 'Seans yok'];
  if (new Date(list[list.length - 1].ends_at) < now) return ['iptal', 'Tamamlandı'];
  if (new Date(list[0].starts_at) > now) return ['yedek', 'Kayıt dönemi'];
  return ['kayitli', 'Devam ediyor'];
}
function renderWs() {
  const q = $('#wsSearch').value.toLocaleLowerCase('tr'), cat = +$('#wsCat').value, dep = +$('#wsDept').value;
  const list = programs.filter((p) => (!q || p.title.toLocaleLowerCase('tr').includes(q)) && (!cat || p.category_id === cat) && (!dep || p.department_id === dep));
  $('#progList').innerHTML = list.length ? list.map((p) => {
    const terms = termsOf(p.id);
    return `<div class="prog-block ${p.is_active ? '' : 'off'}">
      <div class="prog-head">
        <span class="thumb" style="width:96px;height:58px;background-image:${cssUrl(p.image_url || categories.find((c) => c.id === p.category_id)?.image_url)}"></span>
        <div style="flex:1;min-width:0">
          <h4>${esc(p.title)} ${p.is_active ? '' : '<span class="status iptal">Pasif</span>'}${p.visibility === 'internal' ? ' <span class="status vis-int" title="Sitede görünmez; kayıtları personel alır">Yalnız personel kaydı</span>' : ''}</h4>
          <div class="muted">${esc(catName(p.category_id))} · ${esc(deptName(p.department_id))}${p.office_id ? ' · ' + esc(officeName(p.office_id)) : ''}</div>
          <div class="muted">Şartlar: ${requirementParts(p).map(esc).join(' · ') || 'Herkes'}</div>
          <div class="m-sum">${terms.length ? `${terms.length} dönem / grup · ${terms.reduce((t, w) => t + count(w.id, 'kayitli'), 0)} kayıt${terms.some((w) => termState(w)[1] === 'Devam ediyor' || termState(w)[1] === 'Kayıt dönemi') ? ' · <span class="status kayitli">Açık</span>' : ''}` : 'Henüz dönem yok'}</div>
        </div>
        <div class="prog-actions">
          <button class="btn sm" data-newterm="${p.id}">+ Yeni Dönem / Grup</button>
          <button class="btn sm ghost" data-pedit="${p.id}">Programı Düzenle</button>
          ${terms.length ? '' : `<button class="btn sm danger" data-pdel="${p.id}">Sil</button>`}
        </div>
      </div>
      ${terms.length ? `<div class="table-wrap" style="margin-top:10px"><table>
        <thead><tr><th>Dönem / grup</th><th>Mekan</th><th>Seanslar</th><th>Durum</th><th>Doluluk</th><th>Yayında</th><th></th></tr></thead>
        <tbody>${terms.map((w) => {
          const k = count(w.id, 'kayitli'), y = count(w.id, 'yedek'), [cls, st] = termState(w);
          return `<tr>
            <td><b>${esc(w.term_label || '—')}</b><br><span class="muted">${esc(w.schedule)}</span></td>
            <td>${esc(venueLabel(w)) || '<span class="muted">—</span>'}</td>
            <td>${sessCell(w.id)}</td>
            <td><span class="status ${cls}">${st}</span></td>
            <td>${k}/${w.capacity}${y ? ` <span class="status yedek">+${y} yedek</span>` : ''}</td>
            <td><label class="switch"><input type="checkbox" data-pub="${w.id}" ${w.is_published ? 'checked' : ''}> ${w.is_published ? 'Evet' : 'Hayır'}</label></td>
            <td><button class="btn sm" data-sreg="${w.id}" title="Vatandaş adına kayıt">+ Kayıt</button><button class="btn sm ghost" data-list="${w.id}">Kayıtlar</button>${wsCostBtn(w)}<button class="btn sm ghost" data-edit="${w.id}">Düzenle</button><button class="btn sm danger" data-del="${w.id}">Sil</button></td></tr>`;
        }).join('')}</tbody></table></div>` : '<p class="muted" style="margin-top:10px">Bu programın henüz dönemi yok. “+ Yeni Dönem / Grup” ile açın.</p>'}
    </div>`;
  }).join('') : '<div class="empty">Program bulunamadı.</div>';
}
$('#wsSearch').addEventListener('input', renderWs);
['#wsCat', '#wsDept'].forEach((s) => $(s).addEventListener('change', renderWs));

$('#progList').addEventListener('change', async (e) => {
  const id = e.target.dataset.pub; if (!id) return;
  const { error } = await sb.from('workshops').update({ is_published: e.target.checked }).eq('id', id);
  if (error) { toast(errMsg(error), 'err'); e.target.checked = !e.target.checked; return; }
  toast(e.target.checked ? 'Dönem yayına alındı.' : 'Dönem yayından kaldırıldı.');
  loadAll();
});
// Telefonda program kartı özet: başlığa dokununca ayrıntılar ve dönemler açılır
$('#progList').addEventListener('click', (e) => {
  if (!mobile.matches || e.target.closest('a,button,input,select,label')) return;
  const h = e.target.closest('.prog-head'); if (h) h.closest('.prog-block').classList.toggle('open');
});
$('#progList').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.edit) { const w = workshops.find((x) => x.id === +b.dataset.edit); openWs(programs.find((p) => p.id === w.program_id), w); }
  if (b.dataset.newterm) { const p = programs.find((x) => x.id === +b.dataset.newterm); openWs(p, null, termsOf(p.id)[0]); }
  if (b.dataset.pedit) openProg(programs.find((p) => p.id === +b.dataset.pedit));
  if (b.dataset.sreg) openStaffReg({ wsId: +b.dataset.sreg });
  if (b.dataset.cost) {
    const w = workshops.find((x) => x.id === +b.dataset.cost), pp = wsPeople(w.id);
    openCostEditor({ kind: 'ws', id: w.id, title: wTitle(w.id), sub: [venueLabel(w), w.schedule].filter(Boolean).join(' · '),
      people: pp.n || null, peopleLocked: true, peopleHint: pp.hint, sessions: sessions.filter((x) => x.workshop_id === w.id).length,
      onSave: () => loadAll() });
  }
  if (b.dataset.list) { switchTab('regs'); $('#fWs').value = b.dataset.list; renderRegs(); }
  if (b.dataset.del) {
    const n = regs.filter((r) => r.workshop_id === +b.dataset.del).length;
    if (!confirmTwice(b, 'Sil', n ? `${n} kayıt da silinir, emin misiniz?` : 'Emin misiniz?')) return;
    const { error } = await sb.from('workshops').delete().eq('id', +b.dataset.del);
    if (error) return toast(errMsg(error), 'err');
    toast('Dönem silindi.'); loadAll();
  }
  if (b.dataset.pdel) {
    if (!confirmTwice(b, 'Sil')) return;
    const { error } = await sb.from('programs').delete().eq('id', +b.dataset.pdel);
    if (error) return toast(errMsg(error), 'err');
    toast('Program silindi.'); loadAll();
  }
});

/* --- Program formu --- */
const progModal = $('#progModal');
let editingProg = null;
function fillProgOffices(selected = '') {
  const dep = +$('#pDept').value;
  const list = offices.filter((o) => o.department_id === dep);
  $('#pOffice').innerHTML = '<option value="">— Büro yok —</option>' + list.map((o) => `<option value="${o.id}">${esc(o.name)}</option>`).join('');
  $('#pOffice').value = selected || '';
  $('#pOffice').disabled = !list.length;
}
$('#pDept').addEventListener('change', () => fillProgOffices());
function openProg(p = null) {
  if (!categories.length || !departments.length) {
    toast('Önce en az bir kategori ve bir müdürlük oluşturun.', 'err');
    switchTab(!categories.length ? 'cats' : 'depts'); return;
  }
  editingProg = p;
  $('#progTitle').textContent = p ? 'Programı Düzenle' : 'Yeni Program';
  $('#pCat').innerHTML = categories.filter((c) => (c.kind || 'kisa') === 'kisa' || c.id === p?.category_id).map((c) => `<option value="${c.id}">${esc(c.name)}${c.is_active ? '' : ' (gizli)'}</option>`).join('');
  $('#pDept').innerHTML = opts(unit ? departments.filter((d) => d.id === unit.id) : departments);
  $('#pDept').disabled = !!unit;
  $('#pVis').value = p?.visibility || (unit ? 'internal' : 'public');
  $('#pTitle').value = p?.title || '';
  $('#pCat').value = p?.category_id || $('#pCat').options[0]?.value;
  $('#pDept').value = unit ? unit.id : (p?.department_id || departments[0].id);
  fillProgOffices(p?.office_id);
  $('#pDesc').value = p?.description || '';
  $('#pMinAge').value = p?.min_age ?? ''; $('#pMaxAge').value = p?.max_age ?? ''; $('#pGender').value = p?.gender || '';
  document.querySelectorAll('#pEdu input').forEach((c) => (c.checked = !!p?.education_levels?.includes(c.value)));
  pImg.set(p?.image_url);
  $('#pActive').checked = p ? p.is_active : true;
  $('#pSurvey').checked = p ? p.survey_enabled !== false : true;
  $('#pErr').classList.remove('show');
  progModal.classList.add('open');
}
$('#newProg').addEventListener('click', () => openProg());
$('#progForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fail = (m) => { const x = $('#pErr'); x.textContent = m; x.classList.add('show'); };
  const row = {
    title: $('#pTitle').value.trim(), category_id: +$('#pCat').value, department_id: +$('#pDept').value,
    office_id: $('#pOffice').value ? +$('#pOffice').value : null, description: $('#pDesc').value.trim() || null,
    min_age: $('#pMinAge').value === '' ? null : +$('#pMinAge').value,
    max_age: $('#pMaxAge').value === '' ? null : +$('#pMaxAge').value,
    gender: $('#pGender').value || null,
    education_levels: [...document.querySelectorAll('#pEdu input:checked')].map((c) => c.value),
    is_active: $('#pActive').checked, visibility: $('#pVis').value, survey_enabled: $('#pSurvey').checked,
  };
  if (!row.education_levels.length) row.education_levels = null;
  if (row.title.length < 2) return fail('Program adını girin.');
  if ([row.min_age, row.max_age].some((a) => a != null && (a < 0 || a > 120))) return fail('Yaş 0 ile 120 arasında olmalıdır.');
  if (row.min_age != null && row.max_age != null && row.min_age > row.max_age) return fail('En az yaş, en fazla yaştan büyük olamaz.');
  const btn = e.target.querySelector('[type=submit]'); btn.disabled = true;
  try {
    row.image_url = await pImg.value('programlar');
    let pid = editingProg?.id;
    if (pid) { const { error } = await sb.from('programs').update(row).eq('id', pid); if (error) throw error; }
    else { const { data, error } = await sb.from('programs').insert(row).select('id').single(); if (error) throw error; pid = data.id; }
    progModal.classList.remove('open');
    toast(editingProg ? 'Program güncellendi; tüm dönemlerine uygulandı.' : 'Program oluşturuldu. Şimdi ilk dönemini açın.');
    await loadAll();
    const np = programs.find((p) => p.id === pid);
    if (!editingProg && np) openWs(np, null);
  } catch (err) { fail(errMsg(err)); }
  finally { btn.disabled = false; }
});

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

/* --- Seanslar --- */
let sessDraft = [];
const pad = (n) => String(n).padStart(2, '0');
const localDate = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const localTime = (iso) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const toIso = (date, time) => new Date(`${date}T${time}:00`).toISOString();
const hasAttendance = (sid) => attendanceRows.some((a) => a.session_id === sid);
const fmtSess = (iso) => new Date(iso).toLocaleString('tr-TR', { day: '2-digit', month: 'short', weekday: 'short', hour: '2-digit', minute: '2-digit' });
function sessCell(wid) {
  const list = sessions.filter((x) => x.workshop_id === wid);
  if (!list.length) return '<span class="status iptal" title="Seans eklenmeden kayıt alınamaz">Seans yok</span>';
  const next = list.find((x) => new Date(x.starts_at) > new Date());
  return `${list.length} seans<br><span class="muted">${next ? 'Sonraki: ' + fmtSess(next.starts_at) : 'Tamamlandı'}</span>`;
}
function renderSessions() {
  sessDraft.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  $('#sessList').innerHTML = sessDraft.length ? sessDraft.map((x, i) => `
    <div class="inline-form" style="margin-top:6px;align-items:center" data-i="${i}">
      <span class="muted" style="width:26px">${i + 1}.</span>
      <input type="date" data-k="date" value="${x.date}" ${x.locked ? 'disabled' : ''} style="max-width:170px;min-width:140px">
      <input type="time" data-k="start" value="${x.start}" ${x.locked ? 'disabled' : ''} style="max-width:120px;min-width:100px">
      <span>–</span>
      <input type="time" data-k="end" value="${x.end}" ${x.locked ? 'disabled' : ''} style="max-width:120px;min-width:100px">
      ${x.locked ? '<span class="muted" style="font-size:12px">Yoklaması alındı</span>' : `<button class="btn sm danger" type="button" data-sdel="${i}">Sil</button>`}
    </div>`).join('') : '<p class="muted">Henüz seans yok. En az bir seans ekleyin.</p>';
}
$('#sessList').addEventListener('input', (e) => { const row = e.target.closest('[data-i]'); if (row && e.target.dataset.k) sessDraft[+row.dataset.i][e.target.dataset.k] = e.target.value; });
$('#sessList').addEventListener('change', (e) => { if (e.target.dataset.k === 'date') renderSessions(); });
$('#sessList').addEventListener('click', (e) => { const b = e.target.closest('[data-sdel]'); if (b) { sessDraft.splice(+b.dataset.sdel, 1); renderSessions(); } });
$('#sessAdd').addEventListener('click', () => {
  const last = sessDraft[sessDraft.length - 1];
  let date = new Date(); date.setDate(date.getDate() + 7);
  if (last?.date) { date = new Date(last.date + 'T00:00:00'); date.setDate(date.getDate() + 7); }
  sessDraft.push({ date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`, start: last?.start || '18:30', end: last?.end || '20:00' });
  renderSessions();
});
/* Tekrarlanan günlerle seri oluşturma */
const DAYS = [[1, 'Pazartesi'], [2, 'Salı'], [3, 'Çarşamba'], [4, 'Perşembe'], [5, 'Cuma'], [6, 'Cumartesi'], [0, 'Pazar']];
$('#bDays').innerHTML = DAYS.map(([d, n]) => `
  <div class="day" data-d="${d}">
    <label><input type="checkbox" value="${d}"> ${n}</label>
    <input type="time" data-k="s" value="18:30" disabled>
    <span>–</span>
    <input type="time" data-k="e" value="20:00" disabled>
  </div>`).join('');
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function bulkPlan() {
  const days = [...document.querySelectorAll('#bDays .day')].filter((x) => x.querySelector('input[type=checkbox]').checked)
    .map((x) => ({ d: +x.dataset.d, start: x.querySelector('[data-k=s]').value, end: x.querySelector('[data-k=e]').value }));
  const first = $('#bFirst').value, mode = document.querySelector('input[name=bUntil]:checked').value;
  if (!days.length) return 'En az bir ders günü seçin.';
  if (!first) return 'Başlangıç tarihini seçin.';
  for (const x of days) if (!x.start || !x.end || x.end <= x.start) return `${DAYS.find(([d]) => d === x.d)[1]} için bitiş saati başlangıçtan sonra olmalı.`;
  const n = +$('#bCount').value, last = $('#bLast').value;
  if (mode === 'count' && !(n >= 1 && n <= 120)) return 'Toplam seans sayısı 1 ile 120 arasında olmalı.';
  if (mode === 'date' && (!last || last < first)) return 'Son tarih, başlangıç tarihinden sonra olmalı.';
  const out = [], d = new Date(first + 'T00:00:00');
  for (let guard = 0; guard < 800; guard++) {
    const iso = isoDate(d);
    if (mode === 'date' && iso > last) break;
    const day = days.find((x) => x.d === d.getDay());
    if (day) out.push({ date: iso, start: day.start, end: day.end });
    if (mode === 'count' && out.length >= n) break;
    d.setDate(d.getDate() + 1);
  }
  if (!out.length) return 'Seçilen tarih aralığında seçili günlere denk gelen ders yok.';
  if (out.length > 120) return 'En fazla 120 seans oluşturulabilir.';
  return out;
}
function bulkPreview() {
  const plan = bulkPlan(), el = $('#bPreview');
  if (typeof plan === 'string') { el.textContent = plan; el.classList.add('warn'); return; }
  const f = (s) => new Date(s + 'T00:00:00').toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
  const dupes = plan.filter((p) => sessDraft.some((x) => x.date === p.date && x.start === p.start)).length;
  el.classList.remove('warn');
  el.innerHTML = `<b>${plan.length} seans</b> oluşturulacak: ${f(plan[0].date)} – ${f(plan[plan.length - 1].date)}${dupes ? ` <span class="muted">(${dupes} tanesi zaten listede, tekrar eklenmez)</span>` : ''}`;
}
$('#bDays').addEventListener('change', (e) => {
  const day = e.target.closest('.day');
  if (e.target.type === 'checkbox') {
    day.classList.toggle('on', e.target.checked);
    day.querySelectorAll('input[type=time]').forEach((t) => (t.disabled = !e.target.checked));
    // ilk seçilen günün saatini sonraki seçilenlere öner
    const firstOn = [...document.querySelectorAll('#bDays .day.on')].find((x) => x !== day);
    if (e.target.checked && firstOn) {
      day.querySelector('[data-k=s]').value = firstOn.querySelector('[data-k=s]').value;
      day.querySelector('[data-k=e]').value = firstOn.querySelector('[data-k=e]').value;
    }
  }
  bulkPreview();
});
['#bFirst', '#bCount', '#bLast'].forEach((s) => $(s).addEventListener('input', bulkPreview));
document.querySelectorAll('input[name=bUntil]').forEach((r) => r.addEventListener('change', bulkPreview));
$('#bLast').addEventListener('focus', () => { document.querySelector('input[name=bUntil][value=date]').checked = true; bulkPreview(); });
$('#bCount').addEventListener('focus', () => { document.querySelector('input[name=bUntil][value=count]').checked = true; bulkPreview(); });
$('#sessBulkBtn').addEventListener('click', () => {
  const b = $('#sessBulk'), open = b.style.display === 'none';
  b.style.display = open ? '' : 'none';
  if (open && !$('#bFirst').value) $('#bFirst').value = isoDate(new Date());
  if (open) bulkPreview();
});
$('#bCancel').addEventListener('click', () => ($('#sessBulk').style.display = 'none'));
$('#bMake').addEventListener('click', () => {
  const plan = bulkPlan();
  if (typeof plan === 'string') return toast(plan, 'err');
  let added = 0;
  for (const p of plan) if (!sessDraft.some((x) => x.date === p.date && x.start === p.start)) { sessDraft.push(p); added++; }
  $('#sessBulk').style.display = 'none'; renderSessions();
  toast(`${added} seans eklendi. Kaydetmeyi unutmayın.`);
});

/** Taslağı doğrular; hata metni ya da kaydetme planı döndürür */
function readSessions() {
  if (!sessDraft.length) return 'En az bir seans ekleyin. Seansı olmayan etkinliğe kayıt alınamaz.';
  const seen = new Set();
  for (const [i, x] of sessDraft.entries()) {
    if (!x.date || !x.start || !x.end) return `${i + 1}. seansın tarih ve saatlerini doldurun.`;
    if (x.end <= x.start) return `${i + 1}. seansın bitiş saati başlangıçtan sonra olmalı.`;
    const k = x.date + x.start; if (seen.has(k)) return `${i + 1}. seans başka bir seansla aynı zamanda.`; seen.add(k);
  }
  return sessDraft;
}
async function saveSessions(wid, plan) {
  const existing = sessions.filter((x) => x.workshop_id === wid);
  const keep = new Set(plan.filter((x) => x.id).map((x) => x.id));
  const del = existing.filter((x) => !keep.has(x.id) && !hasAttendance(x.id)).map((x) => x.id);
  if (del.length) { const { error } = await sb.from('sessions').delete().in('id', del); if (error) throw error; }
  for (const x of plan) {
    if (x.locked) continue;
    const row = { starts_at: toIso(x.date, x.start), ends_at: toIso(x.date, x.end) };
    if (x.id) {
      const old = existing.find((y) => y.id === x.id);
      if (old && new Date(old.starts_at).getTime() === new Date(row.starts_at).getTime() && new Date(old.ends_at).getTime() === new Date(row.ends_at).getTime()) continue;
      const { error } = await sb.from('sessions').update(row).eq('id', x.id); if (error) throw error;
    } else {
      const { error } = await sb.from('sessions').insert({ ...row, workshop_id: wid }); if (error) throw error;
    }
  }
}

const wsModal = $('#wsModal');
let termProg = null;
/** Dönem formu. w: düzenlenen dönem; copy: yeni dönem için örnek alınacak önceki dönem */
function openWs(p, w = null, copy = null) {
  if (!venues.length) { toast('Önce en az bir mekan oluşturun.', 'err'); switchTab('venues'); return; }
  editing = w; termProg = p;
  const src = w || copy;
  $('#wsTitle').textContent = w ? 'Dönemi Düzenle' : 'Yeni Dönem / Grup';
  $('#wsProg').textContent = `Program: ${p.title}` + (copy && !w ? ' — önceki dönemin mekan, kontenjan ve gün/saat bilgileri kopyalandı; yeni seans tarihlerini girin.' : '');
  $('#wTerm').value = w?.term_label || '';
  $('#wVenue').innerHTML = venues.map((v) => `<option value="${v.id}">${esc(v.name)}${v.is_active ? '' : ' (gizli)'}</option>`).join('');
  $('#wVenue').value = src?.venue_id || venues.find((v) => v.is_active)?.id || venues[0].id;
  fillWsRooms(src?.room_id);
  $('#wSchedule').value = src?.schedule || '';
  $('#wStart').value = w?.start_date || '';
  $('#wCap').value = src?.capacity || '';
  sessDraft = w ? sessions.filter((x) => x.workshop_id === w.id).map((x) => ({ id: x.id, date: localDate(x.starts_at), start: localTime(x.starts_at), end: localTime(x.ends_at), locked: hasAttendance(x.id) })) : [];
  $('#sessBulk').style.display = 'none'; $('#bFirst').value = '';
  renderSessions();
  $('#wPub').checked = w ? w.is_published : true;
  $('#wErr').classList.remove('show');
  wsModal.classList.add('open');
}

$('#wsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fail = (m) => { const x = $('#wErr'); x.textContent = m; x.classList.add('show'); };
  const row = {
    program_id: termProg.id, term_label: $('#wTerm').value.trim(),
    venue_id: +$('#wVenue').value, room_id: $('#wRoom').value ? +$('#wRoom').value : null,
    place: null, schedule: $('#wSchedule').value.trim(),
    capacity: +$('#wCap').value, is_published: $('#wPub').checked,
  };
  if (row.term_label.length < 2) return fail('Dönem / grup adını girin (ör. 2027 Kış · Salı Grubu).');
  if (workshops.some((x) => x.program_id === termProg.id && x.id !== editing?.id && (x.term_label || '').toLocaleLowerCase('tr') === row.term_label.toLocaleLowerCase('tr'))) return fail('Bu programda aynı adlı bir dönem zaten var.');
  if (!row.venue_id || !row.schedule) return fail('Mekan ve gün/saat özeti zorunludur.');
  if (!(row.capacity > 0)) return fail('Kontenjan 1 veya daha büyük olmalıdır.');
  if (editing && row.capacity < count(editing.id, 'kayitli')) return fail(`Bu dönemde ${count(editing.id, 'kayitli')} aktif kayıt var; kontenjan bundan az olamaz.`);
  const plan = readSessions(); if (typeof plan === 'string') return fail(plan);
  const btn = e.target.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Kaydediliyor…';
  try {
    let wid = editing?.id;
    if (wid) { const { error } = await sb.from('workshops').update(row).eq('id', wid); if (error) throw error; }
    else { const { data, error } = await sb.from('workshops').insert(row).select('id').single(); if (error) throw error; wid = data.id; }
    await saveSessions(wid, plan);
    toast(editing ? 'Dönem güncellendi.' : 'Yeni dönem açıldı.');
    wsModal.classList.remove('open'); loadAll();
  } catch (err) { fail(errMsg(err)); }
  finally { btn.disabled = false; btn.textContent = 'Kaydet'; }
});

/* ---------- KAYITLAR ---------- */
/** Kaydın katılımcısı: çocuk ise çocuk, değilse üyenin kendisi */
const participant = (r) => r.participants ? { ...r.participants, child: !!r.participants.guardian_name, internal: true }
  : r.dependents ? { ...r.dependents, child: true } : { ...(r.profiles || {}), child: false };
/** Kaydın iletişim telefonu (üye, veli veya personelin girdiği katılımcı) */
const regPhone = (r) => r.participants ? (r.participants.phone || r.participants.guardian_phone || '') : (r.profiles?.phone || '');
/** Yaş: üyede doğum tarihinden, personel kaydında doğum yılından (yaklaşık) */
const ageText = (x) => x.birth_date ? ageOn(x.birth_date) + ' yaş' : x.birth_year ? `~${new Date().getFullYear() - x.birth_year} yaş` : '—';
function filteredRegs() {
  const wid = +$('#fWs').value, dep = +$('#fDept').value, st = $('#fStatus').value, q = $('#fSearch').value.toLocaleLowerCase('tr').trim();
  return regs.filter((r) => {
    if (wid && r.workshop_id !== wid) return false;
    if (dep && workshops.find((w) => w.id === r.workshop_id)?.department_id !== dep) return false;
    if (st && r.status !== st) return false;
    if (q) { const p = r.profiles || {}, d = r.dependents || r.participants || {}; if (!`${p.first_name || ''} ${p.last_name || ''} ${d.first_name || ''} ${d.last_name || ''} ${regPhone(r)} ${p.email || ''} ${r.participants?.guardian_name || ''}`.toLocaleLowerCase('tr').includes(q)) return false; }
    return true;
  });
}
function renderRegs() {
  const rows = filteredRegs();
  $('#regCount').textContent = `${rows.length} kayıt listeleniyor`;
  $('#regBody').innerHTML = rows.length ? rows.map((r) => {
    const p = r.profiles || {}, x = participant(r);
    return `<tr>
      <td><b>${esc(x.first_name)} ${esc(x.last_name)}</b>${x.child ? ' <span class="status yedek" style="background:#ede9fe;color:#6d28d9">Çocuk</span>' : ''}${x.internal ? ' <span class="status vis-int" title="Siteye üye değil; personel kaydetti">Personel kaydı</span>' : ''}</td>
      <td>${ageText(x)} · ${esc(GENDERS[x.gender] || '—')}</td>
      <td>${esc(EDUCATION[x.education] || '—')}</td>
      <td>${x.internal ? (x.guardian_name ? esc(x.guardian_name) : '<span class="muted">Kendisi</span>') : x.child ? `${esc(p.first_name)} ${esc(p.last_name)}` : '<span class="muted">Kendisi</span>'}</td>
      <td><a href="tel:${esc(regPhone(r))}">${esc(regPhone(r))}</a></td>
      <td>${x.internal ? '<span class="muted">—</span>' : isPhoneAccount(p.email) ? '<span class="muted">Telefonla üye</span>' : esc(p.email)}</td>
      <td>${esc(wTitle(r.workshop_id))}</td>
      <td><span class="status ${r.status}">${STATUS[r.status]}${r.cancel_reason === 'devamsizlik' ? ' (devamsızlık)' : ''}</span></td>
      <td>${attendanceCount.get(r.id) ? `<b>${attendanceCount.get(r.id)}</b> seans` : '<span class="muted">—</span>'}</td>
      <td>${absCount(r.id) ? `<b style="color:#b42318">${absCount(r.id)}</b>` : '<span class="muted">—</span>'}</td>
      <td>${fmtDateTime(r.created_at)}</td>
      <td style="white-space:normal;max-width:200px">${esc(r.note || '')}</td>
      <td>${r.status === 'yedek' ? `<button class="btn sm ghost" data-promote="${r.id}">Asıl listeye al</button>` : ''}
          ${r.status !== 'iptal' ? `<button class="btn sm danger" data-cancel="${r.id}">İptal</button>` : ''}</td></tr>`;
  }).join('') : '<tr><td colspan="13" class="muted" style="text-align:center;padding:24px">Kayıt bulunamadı.</td></tr>';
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
  const head = ['Katılımcı Ad', 'Katılımcı Soyad', 'T.C. Kimlik No', 'Çocuk mu?', 'Doğum Tarihi', 'Yaş', 'Cinsiyet', 'Eğitim Durumu', 'Veli/Üye Ad Soyad', 'Telefon', 'E-posta', 'Mahalle', 'Etkinlik', 'Müdürlük', 'Büro', 'Durum', 'Katılım (seans)', 'Devamsızlık', 'Bilet Kodu', 'Kayıt Tarihi', 'Not'];
  const lines = rows.map((r) => {
    const p = r.profiles || {}, x = participant(r), w = workshops.find((y) => y.id === r.workshop_id) || {};
    const guardian = x.internal ? (x.guardian_name || 'Kendisi') : `${p.first_name} ${p.last_name}`;
    return [x.first_name, x.last_name, x.child ? '' : (x.tc_no || ''), x.child ? 'Evet' : 'Hayır', x.birth_date ? new Date(x.birth_date + 'T00:00:00').toLocaleDateString('tr-TR') : x.birth_year || '', x.birth_date ? ageOn(x.birth_date) : x.birth_year ? new Date().getFullYear() - x.birth_year : '', GENDERS[x.gender] || '', EDUCATION[x.education] || '',
      guardian, regPhone(r), x.internal ? 'Personel kaydı (üye değil)' : isPhoneAccount(p.email) ? 'Telefonla üye' : p.email, x.internal ? x.neighborhood : p.neighborhood, w.title, deptName(w.department_id), officeName(w.office_id), STATUS[r.status] + (r.cancel_reason === 'devamsizlik' ? ' (devamsızlık)' : ''), attendanceCount.get(r.id) || 0, absCount(r.id), r.ticket_code || '', fmtDateTime(r.created_at), r.note].map(cell).join(';');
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
    <td><span class="swatch" style="background:${esc(c.color)}"></span><b>${esc(c.name)}</b>${c.source_slug ? `<small class="muted" style="display:block;font-size:11px">Bilet sitesiyle eşitlenir${c.source_active === false ? ' · bilet sitesinde kaldırıldı' : ''}</small>` : ''}</td>
    <td>${KIND_LABEL[c.kind] || KIND_LABEL.kisa}</td>
    <td style="white-space:normal;max-width:280px">${esc(c.description || '')}</td>
    <td>${c.sort}</td>
    <td>${['uzun', 'koro', 'etkinlik'].includes(c.kind) ? `${externals.filter((x) => x.category_id === c.id).length || '—'}` : workshops.filter((w) => w.category_id === c.id).length}</td>
    <td><label class="switch"><input type="checkbox" data-cact="${c.id}" ${c.is_active ? 'checked' : ''}> ${c.is_active ? 'Evet' : 'Hayır'}</label></td>
    <td><button class="btn sm ghost" data-cedit="${c.id}">Düzenle</button><button class="btn sm danger" data-cdel="${c.id}">Sil</button></td></tr>`).join('')
    : '<tr><td colspan="8" class="muted" style="text-align:center;padding:24px">Henüz kategori yok.</td></tr>';
}
const KIND_LABEL = { kisa: 'Kısa Dönem Atölyeler', uzun: 'Uzun Dönem Sanat Eğitimleri', koro: 'Uzun Dönem · Koro', etkinlik: 'Kültür-Sanat Etkinlikleri' };

/* ---------- Üst kategoriler (top_groups) ---------- */
const GRP_TYPE = { etkinlik: 'Hazır · biletli etkinlikler (bilet sitesinden)', kisa: 'Hazır · kayıt bu sitede', uzun: 'Hazır · Nilüfer Sanat Atölyeleri sitesinden', ozel: 'Eklenen · kayıt bu sitede' };
let groupNames = GROUP_DEFAULTS;
function fillGroups(g) {
  groupNames = g;
  $('#gEgitim').value = g.egitim.menu || g.egitim.name;
  const rows = [g.etkinlik, g.kisa, g.uzun, ...g._custom];
  $('#grpBody').innerHTML = rows.map((x) => `<tr data-key="${esc(x.key)}">
      <td><input type="color" data-f="color" value="${esc(x.color || '#0092a8')}" class="tr-color"></td>
      <td><input data-f="name" value="${esc(x.name)}" maxlength="60"><small class="muted" style="display:block;font-size:11px;margin-top:3px">${GRP_TYPE[x.kind] || ''}</small></td>
      <td><input data-f="menu" value="${esc(x.menu)}" maxlength="40"></td>
      <td><input data-f="note" value="${esc(x.note || '')}" maxlength="30"></td>
      <td><input data-f="desc" value="${esc(x.desc || '')}" maxlength="200"></td>
      <td><input data-f="sort" type="number" value="${x.sort}" style="width:64px"></td>
      <td>${x.builtin ? '<span class="muted" style="font-size:12px">Her zaman</span>' : `<input data-f="is_active" type="checkbox" ${x.is_active ? 'checked' : ''}>`}</td>
      <td>${x.builtin ? '' : `<button class="btn sm danger" type="button" data-gdel="${esc(x.key)}">Sil</button>`}</td></tr>`).join('');
  $('#gnSort').value = Math.max(0, ...rows.map((x) => x.sort)) + 1;
  Object.assign(KIND_LABEL, { kisa: g.kisa.name, uzun: g.uzun.name, koro: `${g.uzun.name} · Koro`, etkinlik: g.etkinlik.name });
  g._custom.forEach((x) => { KIND_LABEL[x.key] = x.name; });
  const cur = $('#cKind').value;
  $('#cKind').innerHTML = [['kisa', `${g.kisa.name} (kayıt bu sitede)`], ...g._custom.map((x) => [x.key, `${x.name} (kayıt bu sitede)${x.is_active ? '' : ' · pasif'}`]),
    ['uzun', g.uzun.name], ['koro', `${g.uzun.name} · Koro (başvurulu, koro kartıyla listelenir)`], ['etkinlik', `${g.etkinlik.name} (biletli)`]]
    .map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
  if (cur) $('#cKind').value = cur;
  if (categories.length) renderCats();
}
loadGroups().then(fillGroups);
const grpErr = (m) => { $('#grpErr').textContent = m || ''; };
const slugKey = (t) => t.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'k$1').slice(0, 24) || 'grup';
$('#groupForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const eg = $('#gEgitim').value.trim();
  if (eg.length < 2) return grpErr('“Atölye ve Eğitimler” menü başlığını yazın.');
  const ups = [];
  for (const tr of document.querySelectorAll('#grpBody tr')) {
    const v = (f) => tr.querySelector(`[data-f=${f}]`);
    const name = v('name').value.trim(), menu = v('menu').value.trim() || name;
    if (name.length < 2) return grpErr('Üst kategori adları boş bırakılamaz.');
    const row = { name, menu, note: v('note').value.trim() || null, descr: v('desc').value.trim() || null, color: v('color').value, sort: +v('sort').value || 0 };
    if (v('is_active')) row.is_active = v('is_active').checked;
    ups.push(sb.from('top_groups').update(row).eq('key', tr.dataset.key));
  }
  ups.push(sb.from('top_groups').update({ name: eg, menu: eg }).eq('key', 'egitim'));
  const res = await Promise.all(ups), bad = res.find((r) => r.error);
  if (bad) return grpErr(errMsg(bad.error));
  grpErr(''); fillGroups(await loadGroups(true));
  toast('Üst kategoriler kaydedildi. Sitede hemen görünür.');
});
$('#gnAdd').addEventListener('click', async () => {
  const name = $('#gnName').value.trim();
  if (name.length < 2) return grpErr('Yeni üst kategorinin adını yazın.');
  let key = slugKey(name); const taken = new Set(Object.keys(groupNames).concat(['koro', 'dis', 'tum']));
  for (let i = 2; taken.has(key); i++) key = `${slugKey(name).slice(0, 20)}_${i}`;
  const { error } = await sb.from('top_groups').insert({ key, kind: 'ozel', name, menu: $('#gnMenu').value.trim() || name, note: $('#gnNote').value.trim() || null,
    descr: $('#gnDesc').value.trim() || null, color: $('#gnColor').value, sort: +$('#gnSort').value || 0 });
  if (error) return grpErr(errMsg(error));
  grpErr(''); ['#gnName', '#gnMenu', '#gnNote', '#gnDesc'].forEach((s) => ($(s).value = ''));
  fillGroups(await loadGroups(true));
  toast(`“${name}” eklendi. Şimdi bu üst kategoriye bağlı kategori oluşturabilirsiniz.`);
});
$('#grpBody').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-gdel]'); if (!b) return;
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Emin misiniz?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Sil'; }, 4000); return; }
  const { error } = await sb.from('top_groups').delete().eq('key', b.dataset.gdel);
  if (error) return grpErr(errMsg(error));
  grpErr(''); fillGroups(await loadGroups(true)); toast('Üst kategori silindi.');
});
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
    const n = programs.filter((p) => p.category_id === +b.dataset.cdel).length;
    if (n) return toast(`Bu kategoride ${n} program var. Önce programları başka kategoriye taşıyın.`, 'err');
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
  $('#cKind').value = c?.kind || 'kisa';
  cImg.set(c?.image_url); $('#cErr').classList.remove('show');
  catModal.classList.add('open');
}
$('#newCat').addEventListener('click', () => openCat());
$('#catForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fail = (m) => { const x = $('#cErr'); x.textContent = m; x.classList.add('show'); };
  const row = { name: $('#cName').value.trim(), description: $('#cDesc').value.trim() || null, color: $('#cColor').value, sort: +$('#cSort').value || 0, is_active: $('#cActive').checked, kind: $('#cKind').value };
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
      <div class="dept-logo"><span class="prev">${d.logo_url ? `<img src="${esc(d.logo_url)}" alt="${esc(d.name)} logosu">` : 'Logo yok'}</span>
        <label class="btn sm ghost" style="cursor:pointer">${d.logo_url ? 'Logoyu değiştir' : 'Logo yükle'}<input type="file" data-dlogo="${d.id}" accept="image/png,image/jpeg,image/webp" hidden></label>
        ${d.logo_url ? `<button class="btn sm ghost" data-dlogodel="${d.id}">Logoyu kaldır</button>` : ''}
        <span class="muted" style="font-size:12px">Etkinlik kartlarında ve kayıt penceresinde görünür; logo yoksa birimin adı yazar. Arka planı saydam (PNG) logolar en iyi sonucu verir.</span></div>
      <table class="office-table"><thead><tr><th>Büro</th><th>Büro sorumlusu</th><th style="width:70px">Sıra</th><th></th></tr></thead><tbody>
      ${offs.map((o) => `<tr data-office="${o.id}"><td><input data-of="name" value="${esc(o.name)}" maxlength="120"></td>
        <td><input data-of="manager_name" value="${esc(o.manager_name || '')}" maxlength="100" placeholder="Ad soyad"></td>
        <td><input data-of="sort" type="number" value="${o.sort ?? 0}"></td>
        <td style="white-space:nowrap"><button class="btn sm" type="button" data-osave="${o.id}">Kaydet</button><button class="btn sm danger" type="button" data-odel="${o.id}">Sil</button></td></tr>`).join('')
        || '<tr><td colspan="4" class="muted">Henüz büro eklenmemiş.</td></tr>'}</tbody></table>
      <form class="inline-form" data-addoffice="${d.id}"><input data-new="name" placeholder="Yeni büro adı" maxlength="120"><input data-new="manager" placeholder="Büro sorumlusu" maxlength="100"><button class="btn sm" type="submit">+ Büro Ekle</button></form>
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
  const name = f.querySelector('[data-new=name]').value.trim(); if (name.length < 2) return toast('Büro adını girin.', 'err');
  const manager = f.querySelector('[data-new=manager]').value.trim() || null;
  const { error } = await sb.from('offices').insert({ department_id: +f.dataset.addoffice, name, manager_name: manager, sort: offices.filter((o) => o.department_id === +f.dataset.addoffice).length + 1 });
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
$('#deptList').addEventListener('change', async (e) => {
  const inp = e.target.closest('[data-dlogo]'); if (!inp?.files?.[0]) return;
  const f = inp.files[0];
  if (f.size > 2 * 1024 * 1024) return toast('Logo en fazla 2 MB olabilir.', 'err');
  try {
    const url = await uploadImage(f, 'birimler');
    const { error } = await sb.from('departments').update({ logo_url: url }).eq('id', +inp.dataset.dlogo);
    if (error) throw error; toast('Logo kaydedildi.'); loadAll();
  } catch (err) { toast(errMsg(err), 'err'); }
});
$('#deptList').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.dlogodel) {
    const { error } = await sb.from('departments').update({ logo_url: null }).eq('id', +b.dataset.dlogodel);
    if (error) return toast(errMsg(error), 'err'); toast('Logo kaldırıldı; etkinliklerde birimin adı görünecek.'); loadAll();
  }
  if (b.dataset.drename) {
    const d = departments.find((x) => x.id === +b.dataset.drename);
    inlineRename($(`[data-dname="${d.id}"]`), d.name, async (name) => {
      const { error } = await sb.from('departments').update({ name }).eq('id', d.id);
      if (error) return toast(errMsg(error), 'err'); toast('Müdürlük adı güncellendi.'); loadAll();
    });
  }
  if (b.dataset.osave) {
    const tr = b.closest('tr'), v = (f) => tr.querySelector(`[data-of=${f}]`).value.trim();
    if (v('name').length < 2) return toast('Büro adını girin.', 'err');
    const { error } = await sb.from('offices').update({ name: v('name'), manager_name: v('manager_name') || null, sort: +v('sort') || 0 }).eq('id', +b.dataset.osave);
    if (error) return toast(errMsg(error), 'err'); toast('Büro bilgileri kaydedildi.'); loadAll();
  }
  if (b.dataset.ddel) {
    const id = +b.dataset.ddel;
    if (programs.some((p) => p.department_id === id)) return toast('Bu müdürlüğe bağlı programlar var. Önce onları taşıyın veya silin.', 'err');
    if (!confirmTwice(b, 'Sil', 'Büroları da silinir, emin misiniz?')) return;
    const { error } = await sb.from('departments').delete().eq('id', id);
    if (error) return toast(errMsg(error), 'err'); toast('Müdürlük silindi.'); loadAll();
  }
  if (b.dataset.odel) {
    const id = +b.dataset.odel;
    if (programs.some((p) => p.office_id === id)) return toast('Bu büroya bağlı programlar var. Önce onları taşıyın.', 'err');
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
          <div><h4>${esc(v.name)} ${v.kind === 'kutuphane' ? '<span class="status vis-int">Kütüphane / yazıevi</span>' : ''} ${v.is_active ? '' : '<span class="status iptal">Gizli</span>'}</h4>
            <span class="muted">${esc(v.address || 'Adres girilmemiş')} · ${n} etkinlik · ${imgs.length} resim</span></div>
          <div><button class="btn sm ghost" data-vedit="${v.id}">Düzenle / Resimler</button><button class="btn sm danger" data-vdel="${v.id}">Sil</button></div>
        </div>
        <div class="office-list">${rs.map((r) => `<span class="office-chip ${r.tahsis_open ? 'tahsis' : ''}">${esc(r.name)}${r.capacity ? ` <span class="muted">(${r.capacity})</span>` : ''}
          <label class="tahsis-tg" title="Dernek, okul ve kurumların salon tahsis başvurusu yapabileceği salonlar"><input type="checkbox" data-rtahsis="${r.id}" ${r.tahsis_open ? 'checked' : ''}> Tahsise açık</label>
          <button title="Düzenle" data-rrename="${r.id}">✎</button><button title="Sil" data-rdel="${r.id}">×</button></span>`).join('') || '<span class="muted">Henüz oda/salon eklenmemiş. Salon tahsisine açmak için önce salonu ekleyin.</span>'}</div>
        <form class="inline-form" data-addroom="${v.id}"><input name="n" placeholder="Yeni oda / salon adı" maxlength="120"><input name="c" type="number" min="1" placeholder="Kapasite" style="max-width:120px;min-width:100px"><label class="tahsis-tg"><input type="checkbox" name="t"> Tahsise açık</label><button class="btn sm" type="submit">+ Oda Ekle</button></form>
      </div></div>`;
  }).join('') : '<div class="empty">Henüz mekan eklenmemiş.</div>';
}
$('#venueList').addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-addroom]'); if (!f) return; e.preventDefault();
  const name = f.n.value.trim(), cap = f.c.value ? +f.c.value : null;
  if (!name) return toast('Oda adını girin.', 'err');
  const { error } = await sb.from('rooms').insert({ venue_id: +f.dataset.addroom, name, capacity: cap, tahsis_open: !!f.t?.checked });
  if (error) return toast(errMsg(error), 'err');
  toast('Oda eklendi.'); loadAll();
});
// Salon tahsisine aç / kapat (Salon Tahsis > Salonlar'daki ayarla aynı)
$('#venueList').addEventListener('change', async (e) => {
  const c = e.target.closest('[data-rtahsis]'); if (!c) return;
  const { error } = await sb.from('rooms').update({ tahsis_open: c.checked }).eq('id', +c.dataset.rtahsis);
  if (error) { c.checked = !c.checked; return toast(errMsg(error), 'err'); }
  const r = rooms.find((x) => x.id === +c.dataset.rtahsis); if (r) r.tahsis_open = c.checked;
  c.closest('.office-chip')?.classList.toggle('tahsis', c.checked);
  toast(c.checked ? 'Salon tahsis başvurularına açıldı.' : 'Salon tahsis başvurularına kapatıldı.');
  if (hallRooms.length) loadHallRooms();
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
  $('#vKind').value = v?.kind || 'kulturevi';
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
    sort: +$('#vSort').value || 0, is_active: $('#vActive').checked, kind: $('#vKind').value,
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

/* ---------- DEVAMSIZLIK VE UYARILAR ---------- */
const absCount = (rid) => absences.filter((a) => a.registration_id === rid && !a.excused).length;
const KIND = { gelmedi: 'Habersiz gelmedi', gec_iptal: 'Son saatte iptal' };
function regPerson(r) {
  if (!r) return { name: '—', parent: '' };
  const x = participant(r), p = r.profiles || {};
  return { name: `${x.first_name} ${x.last_name}${x.child ? ' (çocuk)' : ''}`, parent: `${p.first_name} ${p.last_name} · ${p.phone}` };
}
function renderAbsences() {
  const now = new Date();
  $('#strikeBody').innerHTML = strikes.length ? strikes.map((s) => {
    const name = s.dependents ? `${s.dependents.first_name} ${s.dependents.last_name} (çocuk)` : `${s.profiles?.first_name || ''} ${s.profiles?.last_name || ''}`;
    const active = !s.excused && new Date(s.expires_at) > now;
    return `<tr>
      <td><b>${esc(name)}</b></td>
      <td>${esc(s.profiles ? `${s.profiles.first_name} ${s.profiles.last_name} · ${s.profiles.phone}` : '')}</td>
      <td>${KIND[s.kind]}</td><td>${esc(s.workshop_title || '')}</td>
      <td>${s.points ? `<b>${s.points}</b>` : '<span class="muted">0 (ilk geç iptal)</span>'}</td>
      <td>${fmtDate(s.created_at)}</td><td>${fmtDate(s.expires_at)}</td>
      <td>${s.excused ? '<span class="status kayitli">Mazeretli</span>' : active ? '<span class="status iptal" style="background:#fee2e2;color:#991b1b">Geçerli</span>' : '<span class="status iptal">Süresi doldu</span>'}</td>
      <td>${s.absence_id ? '<span class="muted" style="font-size:11px">Devamsızlıktan yönetin</span>' : `<button class="btn sm ghost" data-sx="${s.id}" data-v="${!s.excused}">${s.excused ? 'Mazereti kaldır' : 'Mazeretli say'}</button>`}</td></tr>`;
  }).join('') : '<tr><td colspan="9" class="muted" style="text-align:center;padding:24px">Uyarı puanı yok.</td></tr>';

  const keep = $('#absWs').value;
  $('#absWs').innerHTML = '<option value="">Tüm etkinlikler</option>' + workshops.map((w) => `<option value="${w.id}">${esc(w.title)}</option>`).join('');
  $('#absWs').value = keep;
  const wid = +$('#absWs').value;
  const rows = absences.map((a) => ({ a, r: regs.find((x) => x.id === a.registration_id), s: sessions.find((x) => x.id === a.session_id) }))
    .filter((x) => !wid || x.r?.workshop_id === wid);
  $('#absBody').innerHTML = rows.length ? rows.map(({ a, r, s }) => {
    const pp = regPerson(r), multi = r && sessions.filter((x) => x.workshop_id === r.workshop_id).length > 1;
    return `<tr>
      <td><b>${esc(pp.name)}</b><br><span class="muted">${esc(pp.parent)}</span></td>
      <td>${esc(wTitle(r?.workshop_id))}</td>
      <td>${s ? fmtSess(s.starts_at) : '—'}</td>
      <td>${r ? `${absCount(r.id)}${multi ? ' / ' + rules.absence_limit : ''}` : ''}${r?.cancel_reason === 'devamsizlik' ? '<br><span class="status iptal">Kayıt iptal edildi</span>' : ''}</td>
      <td>${a.excused ? '<span class="status kayitli">Mazeretli</span>' : '<span class="status yedek">Devamsız</span>'}</td>
      <td><button class="btn sm ghost" data-ax="${a.id}" data-v="${!a.excused}">${a.excused ? 'Mazereti kaldır' : 'Mazeretli say'}</button></td></tr>`;
  }).join('') : '<tr><td colspan="6" class="muted" style="text-align:center;padding:24px">Devamsızlık kaydı yok.</td></tr>';
}
$('#absWs').addEventListener('change', renderAbsences);
$('#tab-absences').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const fn = b.dataset.ax ? 'excuse_absence' : b.dataset.sx ? 'excuse_strike' : null; if (!fn) return;
  const { error } = await sb.rpc(fn, { p_id: +(b.dataset.ax || b.dataset.sx), p_excused: b.dataset.v === 'true' });
  if (error) return toast(errMsg(error), 'err');
  toast(b.dataset.v === 'true' ? 'Mazeretli olarak işaretlendi.' : 'Mazeret kaldırıldı.');
  if (b.dataset.ax && b.dataset.v === 'true') toast('Mazeretli sayıldı. Devamsızlıktan iptal edilmiş bir kayıt otomatik geri gelmez; gerekirse Kayıtlar\'dan düzenleyin.');
  loadAll();
});

/* ---------- KATILIM KURALLARI ---------- */
const RF = { rAbs: 'absence_limit', rB1p: 'ban1_points', rB1d: 'ban1_days', rB2p: 'ban2_points', rB2d: 'ban2_days', rExp: 'strike_expiry_days', rFree: 'free_cancel_hours', rGrace: 'roll_grace_days' };
function fillRules() { Object.entries(RF).forEach(([id, k]) => { if (document.activeElement?.id !== id) $('#' + id).value = rules[k] ?? ''; }); }
$('#rulesForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fail = (m) => { const x = $('#rErr'); x.textContent = m; x.classList.add('show'); };
  $('#rErr').classList.remove('show');
  const row = {}; for (const [id, k] of Object.entries(RF)) { const v = $('#' + id).value; if (v === '' || !Number.isInteger(+v) || +v < 0) return fail('Tüm alanlara 0 veya daha büyük tam sayı girin.'); row[k] = +v; }
  if (row.absence_limit < 1 || row.ban1_points < 1 || row.strike_expiry_days < 1) return fail('Devamsızlık sınırı, puan ve geçerlilik süresi en az 1 olmalı.');
  if (row.ban2_points <= row.ban1_points) return fail('2. kısıt puanı, 1. kısıt puanından büyük olmalı.');
  row.updated_at = new Date().toISOString();
  const { error } = await sb.from('rules').update(row).eq('id', true);
  if (error) return fail(errMsg(error));
  toast('Kurallar kaydedildi.'); loadAll();
});

/* ---------- PERSONEL VE YETKİLER ---------- */
const ROLE = { admin: 'Genel Yönetici', unit: 'Birim Personeli', checker: 'Bilet Kontrol', teknik: 'Teknik Ekip', teknik_sorumlu: 'Teknik Ekip Sorumlusu', salon: 'Salon Takip (sahne)', calisma: 'Çalışma Alanı Personeli' };
$('#staffRole').addEventListener('change', () => {
  const on = $('#staffRole').value === 'unit';
  $('#staffDept').style.display = on ? '' : 'none';
  if (on) $('#staffDept').innerHTML = opts(departments, 'Müdürlük seçin');
});
async function loadStaff() {
  const { data, error } = await sb.rpc('admin_list_staff');
  if (error) { $('#staffBody').innerHTML = `<tr><td colspan="5">${esc(errMsg(error))}</td></tr>`; return; }
  $('#staffBody').innerHTML = data.map((u) => `<tr>
    <td><b>${esc(u.full_name)}</b>${u.user_id === myId ? ' <span class="muted">(siz)</span>' : ''}</td>
    <td>${esc(u.email)}</td>
    <td><span class="status ${u.role === 'admin' ? 'kayitli' : u.role === 'unit' ? 'vis-int' : u.role.startsWith('teknik') ? 'tech' : 'yedek'}">${ROLE[u.role] || u.role}</span></td>
    <td>${esc(u.department_name || '') || '<span class="muted">—</span>'}</td>
    <td>${fmtDate(u.created_at)}</td>
    <td>${['admin', 'unit'].includes(u.role) && u.user_id === myId ? '' : `<button class="btn sm danger" data-revoke="${u.user_id}" data-role="${u.role}">Yetkiyi Kaldır</button>`}</td></tr>`).join('')
    || '<tr><td colspan="6" class="muted" style="text-align:center;padding:24px">Personel yok.</td></tr>';
}
$('#staffForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#staffEmail').value.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) && !/^0?5\d{9}$/.test(email.replace(/\D/g, ''))) return toast('Geçerli bir e-posta ya da cep telefonu girin.', 'err');
  const role = $('#staffRole').value, dep = role === 'unit' ? +$('#staffDept').value : null;
  if (role === 'unit' && !dep) return toast('Birim personeli için müdürlük seçin.', 'err');
  const { error } = await sb.rpc('admin_grant_role', { p_email: email, p_role: role, p_department_id: dep });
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

/* ---------- DIŞ KAYNAKLAR (nilufersanatatolye.com) ---------- */
let externals = [];
const SOURCES = { nilufersanatatolye: 'Nilüfer Sanat Atölyeleri', biletnilufer: 'Nilüfer Bilet' };
async function loadExt() {
  const [{ data, error }, { data: st }] = await Promise.all([
    sb.from('external_events').select('*').order('removed_at', { nullsFirst: true }).order('title'),
    sb.from('site_settings').select('key,value,updated_at').in('key', ['sanatatolye_sync', 'biletnilufer_sync', 'haber_sync']),
  ]);
  if (error) { $('#extBody').innerHTML = `<tr><td colspan="7" class="empty">${esc(errMsg(error))}</td></tr>`; return; }
  externals = data || [];
  const line = (key, label, unit) => {
    try {
      const r = JSON.parse((st || []).find((x) => x.key === key)?.value || 'null');
      if (!r) return `${label}: henüz güncellenmedi`;
      return r.ok ? `${label}: ${fmtDateTime(r.at)} · ${r.total} ${unit} (${r.open} ${unit === 'atölye' ? 'kayda açık' : 'seanslı'})`
                  : `${label}: son deneme başarısız (${fmtDateTime(r.at)}) — ${r.error}`;
    } catch { return `${label}: —`; }
  };
  const hs = (() => { try { const r = JSON.parse((st || []).find((x) => x.key === 'haber_sync')?.value || 'null'); return !r ? 'Haberler: henüz güncellenmedi' : r.ok ? `Haberler: ${fmtDateTime(r.at)} · ${r.added} yeni haber` : `Haberler: son deneme başarısız (${fmtDateTime(r.at)}) — ${r.error}`; } catch { return 'Haberler: —'; } })();
  $('#extSync').innerHTML = `${esc(line('sanatatolye_sync', 'Nilüfer Sanat', 'atölye'))}<br>${esc(line('biletnilufer_sync', 'Nilüfer Bilet', 'etkinlik'))}<br>${esc(hs)}`;
  $('#extCat').innerHTML = '<option value="">Tüm kategoriler</option>' + categories.filter((c) => c.kind && c.kind !== 'kisa').map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')
    + '<option value="none">Kategorisiz</option>';
  renderExt();
}
function renderExt() {
  const q = $('#extSearch').value.toLocaleLowerCase('tr').trim(), cat = $('#extCat').value, src = $('#extSrc').value;
  const list = externals.filter((x) => (!q || `${x.title} ${x.venue_names.join(' ')}`.toLocaleLowerCase('tr').includes(q)) &&
    (!src || x.source === src) && (!cat || (cat === 'none' ? !x.category_id : x.category_id === +cat)));
  const tl = (n) => Number(n).toLocaleString('tr-TR') + '₺';
  const now = Date.now();
  $('#extBody').innerHTML = list.map((x) => {
    const fee = x.min_fee == null ? '' : x.min_fee === x.max_fee ? tl(x.min_fee) : `${tl(x.min_fee)}–${tl(x.max_fee)}`;
    let state;
    if (x.removed_at) state = '<span class="status iptal">Kaynakta kaldırıldı</span>';
    else if (x.source === 'biletnilufer') {
      state = x.next_at && Date.parse(x.next_at) >= now - 3 * 3600e3
        ? `<span class="status kayitli">${(x.sessions || []).length ? `${x.sessions.length} seans` : 'Tarihli'}</span><div class="muted" style="font-size:11px">Sıradaki: ${fmtDateTime(x.next_at)}</div>`
        : x.next_at ? '<span class="status iptal">Geçmiş (gizli)</span>' : '<span class="status yedek">Tarih bekleniyor</span>';
    } else state = x.open_count ? `<span class="status kayitli">${x.open_count}/${x.groups.length} grup açık</span>` : '<span class="status yedek">Dolu</span>';
    return `<tr>
      <td>${x.image_url ? `<span class="thumb" style="background-image:${cssUrl(x.image_url)}"></span>` : ''}</td>
      <td><b>${esc(x.title)}</b><div class="muted" style="font-size:11px">${esc(SOURCES[x.source] || x.source)}${x.source_group ? ' · ' + esc(x.source_group) : ''}</div></td>
      <td><select data-extcat="${x.id}"><option value="">— Kategorisiz —</option>${categories.filter((c) => (c.kind && c.kind !== 'kisa') || c.id === x.category_id).map((c) => `<option value="${c.id}" ${c.id === x.category_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></td>
      <td style="font-size:12px">${esc(x.venue_names.join(', ') || '—')}</td>
      <td>${state}${fee ? `<div class="muted" style="font-size:11px">Aylık ${fee}</div>` : ''}</td>
      <td><input type="checkbox" data-extvis="${x.id}" ${x.is_visible ? 'checked' : ''} aria-label="Sitede göster"></td>
      <td><a class="btn sm ghost" href="${esc(x.url)}" target="_blank" rel="noopener">Kaynak ↗</a></td></tr>`;
  }).join('') || '<tr><td colspan="7" class="empty">Kayıt yok.</td></tr>';
}
$('#extSrc').addEventListener('change', renderExt);
$('#extSearch').addEventListener('input', renderExt);
$('#extCat').addEventListener('change', renderExt);
$('#extBody').addEventListener('change', async (e) => {
  const t = e.target, id = +(t.dataset.extcat || t.dataset.extvis);
  if (!id) return;
  const patch = t.dataset.extcat !== undefined ? { category_id: t.value ? +t.value : null } : { is_visible: t.checked };
  const { error } = await sb.from('external_events').update(patch).eq('id', id);
  if (error) { toast(errMsg(error), 'err'); return loadExt(); }
  Object.assign(externals.find((x) => x.id === id), patch);
  toast('Kaydedildi.');
});
$('#extRun').addEventListener('click', async (e) => {
  const b = e.currentTarget; b.disabled = true; b.textContent = 'Güncelleniyor…';
  const res = await Promise.all(['sanatatolye-sync', 'biletnilufer-sync'].map((f) => sb.functions.invoke(f, { body: {} })));
  sb.functions.invoke('nilufer-haber-sync', { body: {} }).catch(() => {});   // haberler (arka planda)
  b.disabled = false; b.textContent = 'Şimdi güncelle';
  const bad = res.find((r) => r.error || !r.data?.ok);
  if (bad) toast('Güncellenemedi: ' + (bad.data?.error || errMsg(bad.error)), 'err');
  else toast(`Güncellendi: ${res[0].data.total} atölye, ${res[1].data.total} etkinlik.`);
  loadExt();
});

/* ---------- MÜZİK STÜDYOSU ---------- */
const ST_LABEL = { bekliyor: ['Onay bekliyor', 'yedek'], onaylandi: ['Onaylandı', 'kayitli'], reddedildi: ['Reddedildi', 'iptal'],
  iptal: ['İptal', 'iptal'], geldi: ['Kullanıldı', 'kayitli'], gelmedi: ['Gelinmedi', 'iptal'] };
const DOW = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
const trDay = (d) => new Date(d).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', weekday: 'short', timeZone: 'Europe/Istanbul' });
const trTime = (d) => new Date(d).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' });
const isoLocal = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
let stBookings = [], stServices = [], stLoaded = false;
$('#sbFrom').value = isoLocal(Date.now()); $('#sbTo').value = isoLocal(Date.now() + 30 * 864e5);

async function loadStudio() {
  await loadStudioBookings();
  if (stLoaded) return;
  stLoaded = true;
  await Promise.all([loadStudioHours(), loadStudioServices(), loadStudioSettings()]);
}
async function loadStudioBookings() {
  const { data, error } = await sb.rpc('admin_studio_bookings', { p_from: $('#sbFrom').value, p_to: $('#sbTo').value });
  if (error) { $('#sbBody').innerHTML = `<tr><td colspan="6" class="empty">${esc(errMsg(error))}</td></tr>`; return; }
  stBookings = data || [];
  renderStudioBookings();
}
function renderStudioBookings() {
  const f = $('#sbStatus').value;
  const list = stBookings.filter((b) => !f || b.status === f);
  const pend = stBookings.filter((b) => b.status === 'bekliyor' && Date.parse(b.ends_at) > Date.now()).length;
  $('#stBadge').textContent = pend; $('#stBadge').style.display = pend ? '' : 'none';
  $('#sbBody').innerHTML = list.map((b) => {
    const [label, cls] = ST_LABEL[b.status] || [b.status, ''];
    const past = Date.parse(b.ends_at) < Date.now();
    const act = [];
    if (b.status === 'bekliyor') act.push(['onaylandi', 'Onayla', ''], ['reddedildi', 'Reddet', 'ghost']);
    if (b.status === 'onaylandi' && past) act.push(['geldi', 'Geldi', ''], ['gelmedi', 'Gelmedi', 'ghost']);
    if (b.status === 'onaylandi' && !past) act.push(['iptal', 'İptal et', 'ghost']);
    return `<tr>
      <td><b>${trDay(b.starts_at)}</b><div class="muted" style="font-size:12px">${trTime(b.starts_at)}–${trTime(b.ends_at)}</div></td>
      <td>${esc(b.service_name)}${b.price != null ? `<div class="muted" style="font-size:12px">${Number(b.price).toLocaleString('tr-TR')}₺</div>` : ''}</td>
      <td><b>${esc(b.full_name || '—')}</b><div class="muted" style="font-size:12px">${esc(b.phone || '')}<br>${esc(b.email || '')}</div></td>
      <td style="font-size:12px;white-space:normal;max-width:240px">${b.people} kişi${b.instruments?.length ? ` · ${esc(b.instruments.join(', '))}` : ''}${b.note ? `<div class="muted">“${esc(b.note)}”</div>` : ''}${b.admin_note ? `<div class="muted">Görevli notu: ${esc(b.admin_note)}</div>` : ''}</td>
      <td><span class="status ${cls}">${label}</span></td>
      <td style="white-space:nowrap">${act.map(([s, t, c]) => `<button class="btn sm ${c}" data-stset="${s}" data-id="${b.id}">${t}</button>`).join(' ')}</td></tr>`;
  }).join('') || '<tr><td colspan="6" class="empty">Bu aralıkta randevu yok.</td></tr>';
}
['#sbFrom', '#sbTo'].forEach((s) => $(s).addEventListener('change', loadStudioBookings));
$('#sbStatus').addEventListener('change', renderStudioBookings);
$('#sbBody').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-stset]'); if (!b) return;
  const s = b.dataset.stset;
  if ((s === 'reddedildi' || s === 'iptal') && b.dataset.sure !== '1') {
    b.dataset.sure = '1'; b.textContent = 'Emin misiniz?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = s === 'iptal' ? 'İptal et' : 'Reddet'; }, 4000); return;
  }
  b.disabled = true;
  const patch = { status: s, decided_at: new Date().toISOString() };
  const { error } = await sb.from('studio_bookings').update(patch).eq('id', +b.dataset.id);
  if (error) { toast(errMsg(error), 'err'); b.disabled = false; return; }
  toast({ onaylandi: 'Randevu onaylandı.', reddedildi: 'Randevu reddedildi; saat yeniden boşa çıktı.', iptal: 'Randevu iptal edildi; saat boşa çıktı.', geldi: 'Kullanıldı olarak işaretlendi.', gelmedi: 'Gelinmedi olarak işaretlendi.' }[s]);
  loadStudioBookings();
});

/* Çalışma saatleri ve kapalı günler */
async function loadStudioHours() {
  const [{ data: h }, { data: c }] = await Promise.all([
    sb.from('studio_hours').select('*').order('weekday'),
    sb.from('studio_closures').select('*').gte('day', isoLocal(Date.now())).order('day'),
  ]);
  $('#hoursRows').innerHTML = (h || []).map((x) => `<div class="hours-row" data-wd="${x.weekday}">
      <label class="check" style="margin:0"><input type="checkbox" ${x.is_open ? 'checked' : ''} data-f="open"> ${DOW[x.weekday - 1]}</label>
      <input type="time" step="1800" value="${x.opens.slice(0, 5)}" data-f="opens" aria-label="${DOW[x.weekday - 1]} açılış">
      <span class="muted">–</span>
      <input type="time" step="1800" value="${x.closes.slice(0, 5)}" data-f="closes" aria-label="${DOW[x.weekday - 1]} kapanış"></div>`).join('');
  $('#closList').innerHTML = (c || []).length ? (c || []).map((x) => `<div class="mine-row"><div><b>${new Date(x.day + 'T12:00:00+03:00').toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' })}</b>
      <span class="muted"> · ${x.starts ? `${x.starts.slice(0, 5)}–${x.ends.slice(0, 5)}` : 'Tüm gün'}${x.reason ? ` · ${esc(x.reason)}` : ''}</span></div>
      <button class="btn sm ghost" type="button" data-cldel="${x.id}">Kaldır</button></div>`).join('') : '<p class="muted" style="font-size:12px">Planlanmış kapalı gün yok.</p>';
}
$('#hoursForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const rows = [...document.querySelectorAll('.hours-row')].map((r) => ({
    weekday: +r.dataset.wd, is_open: r.querySelector('[data-f=open]').checked,
    opens: r.querySelector('[data-f=opens]').value, closes: r.querySelector('[data-f=closes]').value }));
  if (rows.some((r) => r.closes <= r.opens)) return toast('Kapanış saati açılıştan sonra olmalı.', 'err');
  for (const r of rows) {
    const { error } = await sb.from('studio_hours').update({ is_open: r.is_open, opens: r.opens, closes: r.closes }).eq('weekday', r.weekday);
    if (error) return toast(errMsg(error), 'err');
  }
  toast('Çalışma saatleri kaydedildi.');
});
$('#closForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const day = $('#clDay').value, a = $('#clFrom').value, b = $('#clTo').value;
  if (!day) return ($('#clErr').textContent = 'Tarih seçin.');
  if ((a && !b) || (!a && b) || (a && b && b <= a)) return ($('#clErr').textContent = 'Saat aralığı eksik ya da hatalı; tüm gün için iki alanı da boş bırakın.');
  $('#clErr').textContent = '';
  const { error } = await sb.from('studio_closures').insert({ day, starts: a || null, ends: b || null, reason: $('#clReason').value.trim() || null });
  if (error) return toast(errMsg(error), 'err');
  $('#clFrom').value = ''; $('#clTo').value = ''; $('#clReason').value = '';
  toast('Kapalı gün eklendi.'); loadStudioHours();
});
$('#closList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-cldel]'); if (!b) return;
  const { error } = await sb.from('studio_closures').delete().eq('id', +b.dataset.cldel);
  if (error) return toast(errMsg(error), 'err');
  loadStudioHours();
});

/* Hizmetler */
async function loadStudioServices() {
  const { data } = await sb.from('studio_services').select('*').order('sort').order('id');
  stServices = data || [];
  $('#svcBody').innerHTML = stServices.map((s) => `<tr data-sid="${s.id}">
    <td><input data-f="name" value="${esc(s.name)}" maxlength="60"></td>
    <td><select data-f="kind"><option value="prova" ${s.kind === 'prova' ? 'selected' : ''}>Prova</option><option value="kayit" ${s.kind === 'kayit' ? 'selected' : ''}>Kayıt</option></select></td>
    <td><input data-f="duration_min" type="number" min="30" max="480" step="30" value="${s.duration_min}" style="width:90px"></td>
    <td><input data-f="price" type="number" min="0" value="${s.price ?? ''}" style="width:100px"></td>
    <td><input data-f="sort" type="number" value="${s.sort}" style="width:70px"></td>
    <td><input data-f="is_active" type="checkbox" ${s.is_active ? 'checked' : ''}></td>
    <td><button class="btn sm" data-svsave="${s.id}">Kaydet</button></td></tr>`).join('') || '<tr><td colspan="7" class="empty">Hizmet yok.</td></tr>';
}
$('#svcBody').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-svsave]'); if (!b) return;
  const tr = b.closest('tr'), v = (f) => tr.querySelector(`[data-f=${f}]`);
  const patch = { name: v('name').value.trim(), kind: v('kind').value, duration_min: +v('duration_min').value,
    price: v('price').value === '' ? null : +v('price').value, sort: +v('sort').value || 0, is_active: v('is_active').checked };
  if (!patch.name || patch.duration_min < 30 || patch.duration_min % 30) return toast('Ad gerekli; süre 30 dakikanın katı olmalı.', 'err');
  const { error } = await sb.from('studio_services').update(patch).eq('id', +b.dataset.svsave);
  if (error) return toast(errMsg(error), 'err');
  toast('Hizmet kaydedildi.');
});
$('#svcAdd').addEventListener('click', async () => {
  const { error } = await sb.from('studio_services').insert({ name: 'Yeni hizmet', kind: 'prova', duration_min: 60, price: null, sort: 99, is_active: false });
  if (error) return toast(errMsg(error), 'err');
  toast('Hizmet eklendi (pasif). Düzenleyip “Aktif”i işaretleyin.'); loadStudioServices();
});

/* Ayarlar */
async function loadStudioSettings() {
  const { data: s } = await sb.from('studio_settings').select('*').eq('id', 1).maybeSingle();
  if (!s) return;
  $('#ssOpen').checked = s.is_open; $('#ssTitle').value = s.title; $('#ssInfo').value = s.info || '';
  $('#ssSlot').value = String(s.slot_minutes); $('#ssLead').value = s.lead_hours; $('#ssDays').value = s.max_days_ahead;
  $('#ssActive').value = s.max_active; $('#ssCancel').value = s.cancel_hours; $('#ssPeople').value = s.max_people;
  $('#ssShared').checked = s.shared_rooms; $('#ssInst').value = s.instruments.join(', ');
  $('#ssTerms').value = s.terms_url || ''; $('#ssKvkk').value = s.kvkk_url || ''; $('#ssTaah').value = s.taahhut_url || '';
}
$('#stSetForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = (s) => { const v = $(s).value.trim(); return v || null; };
  const urls = ['#ssTerms', '#ssKvkk', '#ssTaah'].map(url);
  if (urls.some((u) => u && !/^https:\/\//.test(u))) return ($('#ssErr').textContent = 'Bağlantılar https:// ile başlamalı.');
  $('#ssErr').textContent = '';
  const patch = {
    is_open: $('#ssOpen').checked, title: $('#ssTitle').value.trim() || '23 Nisan Müzik Stüdyosu', info: $('#ssInfo').value.trim() || null,
    slot_minutes: +$('#ssSlot').value, lead_hours: +$('#ssLead').value, max_days_ahead: +$('#ssDays').value,
    max_active: +$('#ssActive').value, cancel_hours: +$('#ssCancel').value, max_people: +$('#ssPeople').value,
    shared_rooms: $('#ssShared').checked,
    instruments: $('#ssInst').value.split(',').map((x) => x.trim()).filter(Boolean),
    terms_url: urls[0], kvkk_url: urls[1], taahhut_url: urls[2], updated_at: new Date().toISOString(),
  };
  const { error } = await sb.from('studio_settings').update(patch).eq('id', 1);
  if (error) return ($('#ssErr').textContent = errMsg(error));
  toast('Stüdyo ayarları kaydedildi.');
});
$('#stTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-st]'); if (!b) return;
  document.querySelectorAll('#stTabs button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('[data-stp]').forEach((p) => (p.style.display = p.dataset.stp === b.dataset.st ? '' : 'none'));
});

/* ---------- SALON TAHSİSİ ---------- */
const HS_LABEL = { alindi: ['Yeni', 'yedek'], inceleniyor: ['İnceleniyor', 'yedek'], ek_bilgi: ['Ek bilgi istendi', 'warn'],
  onaylandi: ['Onaylandı', 'kayitli'], reddedildi: ['Reddedildi', 'iptal'], iptal: ['İptal', 'iptal'], yanit: ['Başvuran yanıtladı', 'yedek'] };
const HS_ACTIVE = ['alindi', 'inceleniyor', 'ek_bilgi'];
let hallApps = [], hallRooms = [], hallLoaded = false;
const tzo = { timeZone: 'Europe/Istanbul' };
const hDate = (d) => new Date(d).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric', weekday: 'short', ...tzo });
const hTime = (d) => new Date(d).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', ...tzo });
const hallModal = $('#hallModal'), mailModal = $('#mailModal');
[hallModal, mailModal].forEach((m) => m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-close]')) m.classList.remove('open'); }));

async function loadHall() {
  await loadHallApps();
  if (hallLoaded) return;
  hallLoaded = true;
  await Promise.all([loadHallRooms(), loadHallSettings()]);
  loadMail();
}
async function loadHallApps() {
  const { data, error } = await sb.from('hall_applications').select('*, rooms(name, capacity, venues(name))').order('created_at', { ascending: false }).limit(500);
  if (error) { $('#haBody').innerHTML = `<tr><td colspan="6" class="empty">${esc(errMsg(error))}</td></tr>`; return; }
  hallApps = data || [];
  const n = hallApps.filter((a) => a.status === 'alindi').length;
  $('#hsBadge').textContent = n; $('#hsBadge').style.display = n ? '' : 'none';
  renderHallApps();
}
function renderHallApps() {
  const f = $('#haStatus').value, r = +$('#haRoom').value, q = $('#haQ').value.toLocaleLowerCase('tr').trim();
  const list = hallApps.filter((a) => (f === 'aktif' ? HS_ACTIVE.includes(a.status) : !f || a.status === f) && (!r || a.room_id === r) &&
    (!q || `${a.app_no} ${a.org_name || ''} ${a.contact_name} ${a.event_title}`.toLocaleLowerCase('tr').includes(q)));
  $('#haBody').innerHTML = list.map((a) => {
    const [label, cls] = HS_LABEL[a.status] || [a.status, ''];
    return `<tr>
      <td><b>${esc(a.app_no)}</b><div class="muted" style="font-size:12px">${new Date(a.created_at).toLocaleDateString('tr-TR', tzo)}</div></td>
      <td>${a.org_name ? `<b>${esc(a.org_name)}</b><br>` : ''}<span style="font-size:12px">${esc(a.contact_name)}</span></td>
      <td style="white-space:normal;max-width:220px">${esc(a.event_title)}<div class="muted" style="font-size:12px">${esc(a.event_type === 'Diğer' && a.event_type_other ? a.event_type_other : a.event_type)} · ${a.audience} kişi${a.ticketed ? ' · ücretli' : ''}</div></td>
      <td style="font-size:12px"><b>${esc(a.rooms?.name || '')}</b> — ${esc(a.rooms?.venues?.name || '')}<br>${hDate(a.starts_at)} ${hTime(a.starts_at)}–${hTime(a.ends_at)}</td>
      <td><span class="status ${cls}">${label}</span></td>
      <td><button class="btn sm" data-hopen="${a.id}">İncele</button></td></tr>`;
  }).join('') || '<tr><td colspan="6" class="empty">Kayıt yok.</td></tr>';
}
['#haStatus', '#haRoom'].forEach((s) => $(s).addEventListener('change', renderHallApps));
$('#haQ').addEventListener('input', renderHallApps);
$('#haBody').addEventListener('click', (e) => { const b = e.target.closest('[data-hopen]'); if (b) openHall(+b.dataset.hopen); });

async function openHall(id) {
  const a = hallApps.find((x) => x.id === id); if (!a) return;
  const [{ data: ev }, links] = await Promise.all([
    sb.from('hall_app_events').select('*').eq('app_id', id).order('created_at'),
    Promise.all((a.files || []).map(async (f) => {
      const { data } = await sb.storage.from('tahsis').createSignedUrl(f.path, 600);
      return `<a href="${esc(data?.signedUrl || '#')}" target="_blank" rel="noopener">${esc(f.name)}</a> <span class="muted">(${Math.round((f.size || 0) / 1024)} KB)</span>`;
    })),
  ]);
  const from = Date.parse(a.setup_at || a.starts_at), to = Date.parse(a.ends_at);
  const clash = hallApps.filter((x) => x.id !== a.id && x.room_id === a.room_id && ['onaylandi', ...HS_ACTIVE].includes(x.status) &&
    Date.parse(x.setup_at || x.starts_at) < to && Date.parse(x.ends_at) > from);
  const [label, cls] = HS_LABEL[a.status] || [a.status, ''];
  const row = (k, v) => v ? `<tr><th>${k}</th><td>${v}</td></tr>` : '';
  $('#hmTitle').textContent = a.event_title;
  $('#hmSub').innerHTML = `${esc(a.app_no)} · <span class="status ${cls}">${label}</span>`;
  $('#hmBody').innerHTML = `
    ${clash.length ? `<div class="info warn" style="margin-top:12px"><b>Çakışma:</b> ${clash.map((x) => `${esc(x.app_no)} (${esc((HS_LABEL[x.status] || [x.status])[0])}, ${hTime(x.setup_at || x.starts_at)}–${hTime(x.ends_at)})`).join(', ')}</div>` : ''}
    <table class="kv">
      ${row('Başvuran', `${a.applicant_type === 'kurum' ? `<b>${esc(a.org_name || '')}</b>${a.org_activity ? ` · ${esc(a.org_activity)}` : ''}<br>` : 'Kişi başvurusu<br>'}${esc(a.contact_name)} · <a href="tel:${esc(a.contact_phone)}">${esc(a.contact_phone)}</a> · <a href="mailto:${esc(a.contact_email)}">${esc(a.contact_email)}</a>`)}
      ${row('Salon', `${esc(a.rooms?.name || '')} — ${esc(a.rooms?.venues?.name || '')}${a.rooms?.capacity ? ` (${a.rooms.capacity} kişilik)` : ''}`)}
      ${row('Tarih', `${hDate(a.starts_at)} · ${hTime(a.starts_at)}–${hTime(a.ends_at)}${a.setup_at ? ` · kurulum ${hTime(a.setup_at)}` : ''}`)}
      ${row('Alternatif tarih', a.alt_starts_at ? hDate(a.alt_starts_at) : '')}
      ${row('Tür', esc(a.event_type === 'Diğer' && a.event_type_other ? `Diğer: ${a.event_type_other}` : a.event_type))}
      ${row('Katılımcı', `${a.audience} kişi · ${a.ticketed ? 'Ücretli etkinlik' : 'Ücretsiz etkinlik'}`)}
      ${row('Amaç', esc(a.event_purpose))}
      ${row('Açıklamalar', esc(a.description).replace(/\n/g, '<br>'))}
      ${row('Teknik ihtiyaçlar', esc([...(a.tech || []), a.extra_needs].filter(Boolean).join(', ')))}
      ${row('Belgeler', links.join('<br>'))}
    </table>
    <label>Geçmiş</label>
    <ol class="hist">${(ev || []).map((h) => `<li><b>${(HS_LABEL[h.status] || [h.status])[0]}</b>${h.by_staff ? ' <span class="muted">(birim)</span>' : ''} <span class="muted">${new Date(h.created_at).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short', ...tzo })}</span>${h.note ? `<div class="muted">${esc(h.note)}</div>` : ''}</li>`).join('')}</ol>
    <label for="hmNote">Başvurana iletilecek açıklama <span class="muted" style="font-weight:400">(e-postaya ve başvuranın ekranına eklenir; “Ek bilgi iste” ve “Reddet” için zorunlu)</span></label>
    <textarea id="hmNote" rows="3" maxlength="2000"></textarea>
    <div class="hm-actions">
      ${a.status === 'alindi' ? '<button class="btn ghost" data-hset="inceleniyor">İncelemeye al</button>' : ''}
      ${HS_ACTIVE.includes(a.status) ? '<button class="btn ghost" data-hset="ek_bilgi">Ek bilgi iste</button><button class="btn" data-hset="onaylandi">Onayla</button><button class="btn danger" data-hset="reddedildi">Reddet</button>' : ''}
      ${a.status === 'onaylandi' ? '<button class="btn danger" data-hset="iptal">Tahsisi iptal et</button>' : ''}
    </div>
    <p class="err" id="hmErr"></p>
    <label for="hmInternal">İç not <span class="muted" style="font-weight:400">(yalnız yönetim görür)</span></label>
    <textarea id="hmInternal" rows="2" maxlength="2000">${esc(a.internal_note || '')}</textarea>
    <div style="text-align:right;margin-top:8px"><button class="btn sm ghost" data-hint="1">İç notu kaydet</button></div>`;
  hallModal.dataset.id = id;
  hallModal.classList.add('open');
}
$('#hmBody').addEventListener('click', async (e) => {
  const id = +hallModal.dataset.id;
  const b = e.target.closest('[data-hset]');
  if (b) {
    const s = b.dataset.hset, note = $('#hmNote').value;
    if (['reddedildi', 'iptal'].includes(s) && b.dataset.sure !== '1') { b.dataset.sure = '1'; const t = b.textContent; b.textContent = 'Emin misiniz?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = t; }, 4000); return; }
    b.disabled = true;
    const { error } = await sb.rpc('admin_set_hall_status', { p_id: id, p_status: s, p_note: note });
    if (error) { $('#hmErr').textContent = errMsg(error); b.disabled = false; return; }
    toast({ inceleniyor: 'İncelemeye alındı.', ek_bilgi: 'Ek bilgi istendi; başvurana e-posta sıraya alındı.', onaylandi: 'Başvuru onaylandı; salon takip çizelgesine eklendi.', reddedildi: 'Başvuru reddedildi.', iptal: 'Tahsis iptal edildi.' }[s]);
    await loadHallApps(); loadMail(); openHall(id);
    return;
  }
  if (e.target.closest('[data-hint]')) {
    const { error } = await sb.rpc('admin_set_hall_internal_note', { p_id: id, p_note: $('#hmInternal').value });
    if (error) return toast(errMsg(error), 'err');
    toast('İç not kaydedildi.'); loadHallApps();
  }
});

/* Salonlar */
async function loadHallRooms() {
  const { data } = await sb.from('rooms').select('id,name,capacity,features,tahsis_info,tahsis_open,in_tracker,tracker_label,tracker_sort,venue_id,venues(name)').order('name');
  hallRooms = (data || []).sort((x, y) => (x.venues?.name || '').localeCompare(y.venues?.name || '', 'tr') || x.name.localeCompare(y.name, 'tr'));
  const opts = hallRooms.map((r) => `<option value="${r.id}">${esc(r.venues?.name || '')} — ${esc(r.name)}</option>`).join('');
  $('#haRoom').innerHTML = '<option value="">Tüm salonlar</option>' + opts;
  $('#hrBody').innerHTML = hallRooms.map((r) => `<tr data-rid="${r.id}">
    <td><span class="muted" style="font-size:12px">${esc(r.venues?.name || '')}</span><br><b>${esc(r.name)}</b></td>
    <td><input data-f="capacity" type="number" min="1" value="${r.capacity ?? ''}" style="width:90px"></td>
    <td><input data-f="features" value="${esc((r.features || []).join(', '))}" placeholder="Sahne, ses sistemi…"></td>
    <td><input data-f="tahsis_info" value="${esc(r.tahsis_info || '')}" maxlength="200"></td>
    <td><input data-f="tahsis_open" type="checkbox" ${r.tahsis_open ? 'checked' : ''}></td>
    <td><input data-f="in_tracker" type="checkbox" ${r.in_tracker ? 'checked' : ''}></td>
    <td><input data-f="tracker_label" value="${esc(r.tracker_label || '')}" maxlength="40" placeholder="${esc((r.venues?.name || '').toLocaleUpperCase('tr'))}" style="width:150px"> <input data-f="tracker_sort" type="number" value="${r.tracker_sort ?? 0}" style="width:64px"></td>
    <td><button class="btn sm" data-rsave="${r.id}">Kaydet</button></td></tr>`).join('');
}
$('#hrBody').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-rsave]'); if (!b) return;
  const tr = b.closest('tr'), v = (f) => tr.querySelector(`[data-f=${f}]`);
  const patch = { capacity: v('capacity').value ? +v('capacity').value : null, tahsis_open: v('tahsis_open').checked, in_tracker: v('in_tracker').checked, tracker_label: v('tracker_label').value.trim() || null, tracker_sort: +v('tracker_sort').value || 0,
    features: v('features').value.split(',').map((x) => x.trim()).filter(Boolean), tahsis_info: v('tahsis_info').value.trim() || null };
  const { error } = await sb.from('rooms').update(patch).eq('id', +b.dataset.rsave);
  if (error) return toast(errMsg(error), 'err');
  toast('Salon kaydedildi.'); loadHallRooms(); resetTrackRooms();
});

/* Ayarlar */
async function loadHallSettings() {
  const { data: s } = await sb.from('hall_settings').select('*').eq('id', 1).maybeSingle();
  if (!s) return;
  $('#hsOpen').checked = s.is_open; $('#hsInfoT').value = s.info || '';
  $('#hsMin').value = s.min_days_before; $('#hsMax').value = s.max_days_ahead; $('#hsHours').value = s.max_hours;
  $('#hsTypes').value = s.event_types.join(', '); $('#hsTech').value = s.tech_options.join(', ');
  $('#hsRules').value = s.rules_url || ''; $('#hsKvkk').value = s.kvkk_url || ''; $('#hsNotify').value = s.notify_email || '';
}
$('#hsSetForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const val = (s) => $(s).value.trim() || null;
  const urls = [val('#hsRules'), val('#hsKvkk')];
  if (urls.some((u) => u && !/^https:\/\//.test(u))) return ($('#hsErr').textContent = 'Bağlantılar https:// ile başlamalı.');
  const mail = val('#hsNotify');
  if (mail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) return ($('#hsErr').textContent = 'Birim e-postası geçersiz.');
  const types = $('#hsTypes').value.split(',').map((x) => x.trim()).filter(Boolean);
  if (!types.length) return ($('#hsErr').textContent = 'En az bir etkinlik türü girin.');
  $('#hsErr').textContent = '';
  const { error } = await sb.from('hall_settings').update({
    is_open: $('#hsOpen').checked, info: val('#hsInfoT'), min_days_before: +$('#hsMin').value, max_days_ahead: +$('#hsMax').value,
    max_hours: +$('#hsHours').value, event_types: types, tech_options: $('#hsTech').value.split(',').map((x) => x.trim()).filter(Boolean),
    rules_url: urls[0], kvkk_url: urls[1], notify_email: mail, updated_at: new Date().toISOString() }).eq('id', 1);
  if (error) return ($('#hsErr').textContent = errMsg(error));
  toast('Salon tahsis ayarları kaydedildi.');
});

/* E-posta kuyruğu */
let mails = [];
const MAIL_ST = { bekliyor: ['Bekliyor', 'yedek'], gonderildi: ['Gönderildi', 'kayitli'], hata: ['Hata', 'iptal'], iptal: ['İptal', 'iptal'] };
async function loadMail() {
  const { data } = await sb.from('email_outbox').select('*').order('created_at', { ascending: false }).limit(100);
  mails = data || [];
  $('#mailBody').innerHTML = mails.map((m) => {
    const [l, c] = MAIL_ST[m.status] || [m.status, ''];
    return `<tr><td style="font-size:12px">${new Date(m.created_at).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short', ...tzo })}</td>
      <td style="font-size:12px">${esc(m.to_email)}</td><td style="white-space:normal;max-width:320px">${esc(m.subject)}</td>
      <td><span class="status ${c}">${l}</span>${m.error ? `<div class="muted" style="font-size:11px">${esc(m.error)}</div>` : ''}</td>
      <td><button class="btn sm ghost" data-mail="${m.id}">Göster</button></td></tr>`;
  }).join('') || '<tr><td colspan="5" class="empty">Henüz e-posta yok.</td></tr>';
}
$('#mailBody').addEventListener('click', (e) => {
  const b = e.target.closest('[data-mail]'); if (!b) return;
  const m = mails.find((x) => x.id === +b.dataset.mail);
  $('#mmTitle').textContent = m.subject; $('#mmSub').textContent = `Alıcı: ${m.to_email}`; $('#mmBody').textContent = m.body;
  mailModal.classList.add('open');
});
$('#hsTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-hs]'); if (!b) return;
  document.querySelectorAll('#hsTabs button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('[data-hsp]').forEach((p) => (p.style.display = p.dataset.hsp === b.dataset.hs ? '' : 'none'));
  if (b.dataset.hs === 'mail') loadMail();
});

/* ---------- KATILIMCILAR VE VATANDAŞ ADINA KAYIT ---------- */
const srModal = $('#srModal');
const normName = (s) => (s || '').toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim();
const ptName = (x) => `${x.first_name} ${x.last_name}`;
const ptPhone = (x) => x.phone || x.guardian_phone || '';
/** Katılımcının etkin kayıtları (üyeliğe çevrildiyse üyenin kendi adına kayıtları) */
const ptRegs = (id) => { const x = participants.find((y) => y.id === id); return regs.filter((r) => r.status !== 'iptal' && (r.participant_id === id || (x?.user_id && r.user_id === x.user_id && !r.dependent_id))); };
const ptAnyReg = (x) => regs.some((r) => r.participant_id === x.id || (x.user_id && r.user_id === x.user_id));
const PHONE = /^05\d{9}$/;

function renderPeople() {
  const q = normName($('#ppSearch').value), dep = +$('#ppDept').value;
  const list = participants.filter((x) => (!dep || x.department_id === dep)
    && (!q || normName(`${ptName(x)} ${x.phone || ''} ${x.guardian_phone || ''} ${x.guardian_name || ''}`).includes(q)));
  $('#ppCount').textContent = `${list.length} katılımcı`;
  $('#ppBody').innerHTML = list.length ? list.map((x) => {
    const rs = ptRegs(x.id);
    return `<tr>
      <td><b>${esc(ptName(x))}</b>${x.guardian_name ? ' <span class="status yedek" style="background:#ede9fe;color:#6d28d9">Çocuk</span>' : ''}${unit ? '' : `<br><span class="muted">${esc(deptName(x.department_id))}</span>`}</td>
      <td>${x.birth_date ? fmtDate(x.birth_date) : x.birth_year || '—'}${x.tc_no ? `<br><span class="muted" title="T.C. kimlik no">TC ${esc(maskTc(x.tc_no))}</span>` : ''}</td>
      <td>${x.phone ? `<a href="tel:${esc(x.phone)}">${esc(x.phone)}</a>` : '<span class="muted">—</span>'}</td>
      <td>${x.guardian_name ? `${esc(x.guardian_name)}${x.guardian_phone ? `<br><a href="tel:${esc(x.guardian_phone)}">${esc(x.guardian_phone)}</a>` : ''}` : '<span class="muted">—</span>'}</td>
      <td>${esc(x.neighborhood || '') || '<span class="muted">—</span>'}</td>
      <td style="white-space:normal;max-width:240px">${rs.length ? rs.map((r) => `<div>${esc(wTitle(r.workshop_id))} <span class="status ${r.status}">${STATUS[r.status]}</span></div>`).join('') : '<span class="muted">—</span>'}</td>
      <td>${fmtDate(x.consent_at)}</td>
      <td>${x.user_id ? (() => { const pend = x.profiles?.created_by_staff && !x.profiles?.member_confirmed_at;
          return `<span class="status ${pend ? 'yedek' : 'kayitli'}" title="${pend ? 'Vatandaş SMS’teki bağlantıyla üyeliğini henüz onaylamadı' : 'Üyelik onaylandı'}">${x.dependent_id ? 'Veli üyeliğinde' : 'Üye'}${pend ? ' · onay bekliyor' : ''}</span><br><button class="btn sm ghost" data-ppsms="${x.id}" title="${pend ? 'Onay ve şifre belirleme bağlantısını' : 'Şifre yenileme bağlantısını'} yeniden gönder">${pend ? "Onay SMS'i" : "Şifre SMS'i"}</button>`; })()
        : `<span class="status iptal">Açılamadı</span><br><button class="btn sm ghost" data-ppmember="${x.id}" title="Üyeliği açmayı yeniden dener">Üyeliği tamamla</button>`}</td>
      <td><button class="btn sm" data-ppreg="${x.id}">Kayıt Et</button>${x.guardian_name ? '' : `<button class="btn sm ghost" data-ppchild="${x.id}" title="Bu kişinin çocuğunu ekle (çocuk bu kişinin üyeliğine eklenir)">+ Çocuk</button>`}<button class="btn sm ghost" data-ppedit="${x.id}">Düzenle</button>${ptAnyReg(x) || x.user_id ? '' : `<button class="btn sm danger" data-ppdel="${x.id}">Sil</button>`}</td></tr>`;
  }).join('') : '<tr><td colspan="9" class="muted" style="text-align:center;padding:24px">Katılımcı yok. “+ Yeni Katılımcı” veya Kayıtlar bölümündeki “+ Vatandaş Adına Kayıt” ile ekleyin.</td></tr>';
}
$('#ppSearch').addEventListener('input', renderPeople);
$('#ppDept').addEventListener('change', renderPeople);
$('#ppNew').addEventListener('click', () => openStaffReg({ noWs: true }));
$('#staffRegBtn').addEventListener('click', () => openStaffReg({ wsId: +$('#fWs').value || null }));
$('#ppBody').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const x = participants.find((y) => y.id === +(b.dataset.ppreg || b.dataset.ppedit || b.dataset.ppdel || b.dataset.ppmember || b.dataset.ppsms || b.dataset.ppchild));
  if (b.dataset.ppchild) return openStaffReg({ parentOf: x });
  if (b.dataset.ppmember) {
    const miss = memberMissing(x);
    if (miss.length) { toast('Üyelik için eksik: ' + miss.join(', ') + '. Bilgileri tamamlayın.', 'err'); return openStaffReg({ pt: x, edit: true }); }
    if (!confirmTwice(b, 'Üyeliği tamamla')) return;
    return membershipCall({ action: 'create', participant_id: x.id }, x);
  }
  if (b.dataset.ppsms) {
    if (!confirmTwice(b, "Şifre SMS'i", 'Gönderilsin mi?')) return;
    return membershipCall({ action: 'resend', participant_id: x.id }, x);
  }
  if (b.dataset.ppreg) openStaffReg({ pt: x });
  if (b.dataset.ppedit) openStaffReg({ pt: x, edit: true });
  if (b.dataset.ppdel) {
    if (!confirmTwice(b, 'Sil')) return;
    const { error } = await sb.from('participants').delete().eq('id', x.id);
    if (error) return toast(errMsg(error), 'err');
    toast('Katılımcı silindi.'); loadAll();
  }
});

/* --- Üyelik (telefonla) ve şifre SMS'i --- */
async function membershipCall(body, x) {
  const { data, error } = await sb.functions.invoke('uyelik', { body });
  if (error || data?.error) { toast(data?.error || errMsg(error), 'err'); return null; }
  if (data.linked) toast(`${x.first_name} ${x.last_name} mevcut üyeliğine bağlandı; kayıtları artık kendi hesabında.`);
  else if (data.sms === 'gonderildi') toast('Şifre belirleme bağlantısı SMS ile gönderildi.');
  else if (data.created) showLink(x, data.link, data.sms, data.guardian);
  else toast('Üyelik mevcut üyeye bağlandı.');
  loadAll();
  return data;
}
/** SMS gönderilemediyse bağlantı personele gösterilir (kişiye iletilebilsin) */
function showLink(x, link, st, guardian = false) {
  const el = $('#ppLink');
  el.innerHTML = `<b>${esc(x.first_name)} ${esc(x.last_name)}</b>: ${st === 'hata' ? 'SMS gönderilemedi' : 'SMS servisi henüz tanımlı değil'}. Şifre belirleme bağlantısını ${guardian ? 'veliye' : 'kişiye'} iletin (7 gün geçerli, tek kullanımlık):
    <div class="pp-link"><input readonly value="${esc(link)}"><button type="button" class="btn sm" data-copy>Kopyala</button><button type="button" class="btn sm ghost" data-hide>Kapat</button></div>`;
  el.style.display = '';
  if (!$('#tab-people').offsetParent) switchTab('people');
  el.scrollIntoView({ block: 'nearest' });
}
$('#ppLink').addEventListener('click', async (e) => {
  if (e.target.closest('[data-copy]')) { const i = $('#ppLink input'); i.select(); try { await navigator.clipboard.writeText(i.value); toast('Bağlantı kopyalandı.'); } catch { document.execCommand('copy'); } }
  if (e.target.closest('[data-hide]')) $('#ppLink').style.display = 'none';
});

let sr = { pid: null, edit: false, noWs: false };
const srFields = ['#srFirst', '#srLast', '#srBirth', '#srGender', '#srHood', '#srEdu', '#srTc', '#srChild', '#srPhone'];
const srGFields = ['#srGFirst', '#srGLast', '#srGPhone', '#srGTc', '#srGBirth', '#srGGender', '#srGEdu'];
const gName = () => `${$('#srGFirst').value.trim()} ${$('#srGLast').value.trim()}`.trim();
/** "Ayşe Nur Kaya" → ["Ayşe Nur", "Kaya"] */
const splitName = (n) => { const p = String(n || '').trim().split(/\s+/); return p.length > 1 ? [p.slice(0, -1).join(' '), p[p.length - 1]] : [p[0] || '', '']; };
/** Çocuk seçiliyse çocuk ve veli bölümleri; etiketler buna göre */
function srMode() {
  const c = $('#srChild').checked;
  $('#srGuardian').style.display = c ? '' : 'none'; $('#srOwn').style.display = c ? 'none' : ''; $('#srChildHead').style.display = c ? '' : 'none';
  $('#srBirthL').textContent = c ? 'Çocuğun doğum tarihi' : 'Doğum tarihi';
  $('#srGenderL').textContent = c ? 'Çocuğun cinsiyeti' : 'Cinsiyet';
  $('#srEduL').textContent = c ? 'Çocuğun eğitim durumu' : 'Eğitim durumu';
  // Velinin tüm bilgileri yalnız yeni veli girilirken sorulur (veli kayıtlı katılımcıysa bilgileri oradan gelir)
  $('#srGMore').style.display = c && !sr.parentOf && !sr.gPick && !sr.edit && !sr.pid ? '' : 'none';
}
/** Veli kayıtlı katılımcıysa (T.C. ile) bilgileri getirilir */
function srGuardianPick(g) {
  sr.gPick = g || null;
  if (g) {
    $('#srGFirst').value = g.first_name; $('#srGLast').value = g.last_name; $('#srGPhone').value = g.phone || ''; $('#srGTc').value = g.tc_no || '';
    if (!$('#srLast').value) $('#srLast').value = g.last_name;
    if (!$('#srHood').value && NEIGHBORHOODS.includes(g.neighborhood)) $('#srHood').value = g.neighborhood;
  }
  ['#srGFirst', '#srGLast', '#srGPhone'].forEach((f) => ($(f).disabled = !!g || !!sr.parentOf));
  $('#srGNote').textContent = g ? `· kayıtlı katılımcı (${ptName(g)}); bilgileri getirildi${g.user_id ? ', üyeliği var' : ''}` : '';
  srMode();
}
$('#srGTc').addEventListener('input', () => {
  if (sr.parentOf || sr.pid) return;
  const tc = $('#srGTc').value.replace(/\D/g, '');
  const g = tc.length === 11 ? participants.find((x) => !x.guardian_name && x.tc_no === tc && x.department_id === srDept()) : null;
  if (g || sr.gPick) srGuardianPick(g);
});
$('#srGEdu').innerHTML = '<option value="">Belirtilmedi</option>' + Object.entries(EDUCATION).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
$('#srEdu').innerHTML = '<option value="">Belirtilmedi</option>' + Object.entries(EDUCATION).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
$('#srHood').innerHTML = '<option value="">Belirtilmedi</option>' + NEIGHBORHOODS.map((n) => `<option>${esc(n)}</option>`).join('');
/** Üyelik için eksik bilgiler (boşsa tamam) */
const memberMissing = (x) => x.guardian_name
  ? [!x.birth_date && 'çocuğun doğum tarihi', !x.gender && 'çocuğun cinsiyeti', !x.education && 'çocuğun eğitim durumu',
     x.birth_date && ageOn(x.birth_date) >= 18 && '18 yaşını doldurmuş kişi çocuk olarak eklenemez',
     !validTc(x.guardian_tc) && 'velinin T.C. kimlik no', !/^05\d{9}$/.test(x.guardian_phone || '') && 'velinin cep telefonu'].filter(Boolean)
  : [!validTc(x.tc_no) && 'T.C. kimlik no', !/^05\d{9}$/.test(x.phone || '') && 'cep telefonu', !x.birth_date && 'doğum tarihi',
     !x.gender && 'cinsiyet', !x.education && 'eğitim durumu',
     x.birth_date && ageOn(x.birth_date) < 18 && '18 yaşından küçükse “Katılımcı çocuk” seçilip veli bilgisi girilmeli'].filter(Boolean);
/** Kayıt alınabilecek dönemler: seansı bitmemiş olanlar önce */
function staffTerms() {
  const own = workshops.filter((w) => !unit || w.department_id === unit.id);
  const done = (w) => termState(w)[1] === 'Tamamlandı';
  return own.sort((a, b) => done(a) - done(b) || wTitle(a.id).localeCompare(wTitle(b.id), 'tr'));
}
/** Hedef müdürlük: birim personelinde kendi birimi; yöneticide dönemin ya da seçilen müdürlük */
function srDept() {
  if (unit) return unit.id;
  if (sr.parentOf) return sr.parentOf.department_id;
  const w = workshops.find((x) => x.id === +$('#srWs').value);
  return w && !sr.noWs ? w.department_id : +$('#srDept').value;
}
function srLock(pt) {
  sr.pid = pt?.id || null;
  const lock = !!pt && !sr.edit;
  srFields.forEach((f) => ($(f).disabled = lock));
  $('#srKvkkWrap').style.display = pt ? 'none' : '';
  if (!pt) return;
  $('#srFirst').value = pt.first_name; $('#srLast').value = pt.last_name; $('#srPhone').value = pt.phone || '';
  $('#srBirth').value = pt.birth_date || ''; $('#srGender').value = pt.gender || ''; $('#srEdu').value = pt.education || ''; $('#srTc').value = pt.tc_no || '';
  $('#srHood').value = NEIGHBORHOODS.includes(pt.neighborhood) ? pt.neighborhood : pt.neighborhood ? 'Diğer' : '';
  $('#srChild').checked = !!pt.guardian_name;
  [$('#srGFirst').value, $('#srGLast').value] = splitName(pt.guardian_name); $('#srGPhone').value = pt.guardian_phone || ''; $('#srGTc').value = pt.guardian_tc || '';
  srGFields.forEach((f) => ($(f).disabled = lock));
  srMode();
  $('#srMatches').innerHTML = sr.edit ? '' : `<div class="sr-picked">Kayıtlı katılımcı seçildi · KVKK onayı ${fmtDate(pt.consent_at)} <button type="button" class="btn sm ghost" id="srUnpick">Farklı kişi</button></div>`;
}
function openStaffReg({ wsId = null, pt = null, edit = false, noWs = false, parentOf = null } = {}) {
  sr = { pid: null, edit, noWs: noWs || edit, retry: false, parentOf, gPick: null };
  const terms = staffTerms();
  if (!sr.noWs && !terms.length) return toast('Önce bir program ve dönem açın.', 'err');
  $('#srTitle').textContent = edit ? 'Katılımcıyı Düzenle' : sr.noWs ? 'Yeni Katılımcı' : 'Vatandaş Adına Kayıt';
  $('#srSub').style.display = edit ? 'none' : '';
  $('#srWsWrap').style.display = sr.noWs ? 'none' : '';
  $('#srDeptWrap').style.display = !unit && sr.noWs && !edit ? '' : 'none';
  $('#srDept').innerHTML = opts(departments);
  $('#srWs').innerHTML = (parentOf ? '<option value="">— Şimdi bir döneme kaydetme —</option>' : '') + terms.map((w) => `<option value="${w.id}">${esc(wTitle(w.id))}${termState(w)[1] === 'Tamamlandı' ? ' (tamamlandı)' : ''}</option>`).join('');
  if (wsId) $('#srWs').value = wsId;
  $('#srForm').reset(); $('#srMatches').innerHTML = ''; $('#srGNote').textContent = '';
  srGFields.forEach((f) => ($(f).disabled = false));
  if (wsId) $('#srWs').value = wsId;
  $('#srErr').classList.remove('show');
  $('#srSubmit').textContent = sr.noWs ? 'Kaydet' : 'Kaydı Oluştur';
  srLock(pt);
  if (parentOf) {   // velinin bilgileri katılımcıdan gelir; çocuk velinin üyeliğine eklenir
    $('#srTitle').textContent = `Çocuk Ekle — ${ptName(parentOf)}`;
    $('#srSub').textContent = 'Çocuğun bilgilerini girin; çocuk velinin üyeliğine eklenir. İsterseniz bir döneme de kaydedin.';
    $('#srChild').checked = true; $('#srChild').disabled = true;
    $('#srGFirst').value = parentOf.first_name; $('#srGLast').value = parentOf.last_name; $('#srGPhone').value = parentOf.phone || ''; $('#srGTc').value = parentOf.tc_no || '';
    srGFields.forEach((f) => ($(f).disabled = true));
    $('#srGNote').textContent = `· ${ptName(parentOf)}`;
    $('#srLast').value = parentOf.last_name; $('#srHood').value = NEIGHBORHOODS.includes(parentOf.neighborhood) ? parentOf.neighborhood : '';
    $('#srSubmit').textContent = 'Çocuğu Ekle';
  } else { $('#srChild').disabled = false; $('#srSub').textContent = 'Önce T.C. kimlik no ya da telefonla arayın; kişi daha önce eklendiyse bilgileri gelir.'; }
  srMode();
  srWsInfo();
  srModal.classList.add('open');
  setTimeout(() => (parentOf ? $('#srFirst') : pt ? $('#srWs') : $('#srPhone')).focus(), 50);
}
function srWsInfo() {
  const w = workshops.find((x) => x.id === +$('#srWs').value), el = $('#srWsInfo');
  if (!w || sr.noWs) { el.textContent = ''; return; }
  const k = count(w.id, 'kayitli'), full = k >= w.capacity;
  const parts = [`Doluluk ${k}/${w.capacity}${full ? ' — kontenjan dolu, kişi yedek listeye alınır' : ''}`];
  const by = $('#srBirth').value ? +$('#srBirth').value.slice(0, 4) : 0, first = sessions.find((x) => x.workshop_id === w.id);
  if (by > 1900 && (w.min_age != null || w.max_age != null)) {
    const age = new Date(first?.starts_at || Date.now()).getFullYear() - by;
    if ((w.min_age != null && age < w.min_age) || (w.max_age != null && age > w.max_age)) parts.push(`⚠ Yaş şartı ${w.min_age ?? 0}–${w.max_age ?? '…'}; katılımcı yaklaşık ${age} yaşında`);
  }
  if (sr.pid && ptRegs(sr.pid).some((r) => r.workshop_id === w.id)) parts.push('⚠ Bu kişi bu döneme zaten kayıtlı');
  el.innerHTML = parts.map(esc).join('<br>');
  el.classList.toggle('warn', parts.length > 1);
}
$('#srWs').addEventListener('change', () => { srWsInfo(); if (!sr.pid) srSuggest(); });
$('#srBirth').addEventListener('input', srWsInfo);
$('#srChild').addEventListener('change', srMode);
/** Aynı kişi ikinci kez eklenmesin: telefon (kendi veya veli) ya da ad soyad eşleşmesi */
function srSuggest() {
  if (sr.pid || sr.edit) return;
  const ph = $('#srPhone').value.replace(/\D/g, ''), gph = $('#srGPhone').value.replace(/\D/g, ''), tc = $('#srTc').value.replace(/\D/g, '');
  const nm = normName(`${$('#srFirst').value} ${$('#srLast').value}`), dep = srDept();
  const P = sr.parentOf;   // çocuk ekleniyorsa yalnız aynı velinin aynı adlı çocuğu önerilir
  const hits = P ? participants.filter((x) => x.guardian_name && (x.guardian_tc === P.tc_no || x.guardian_phone === P.phone) && normName(ptName(x)) === nm)
    : participants.filter((x) => x.department_id === dep && ((tc.length === 11 && x.tc_no === tc) ||
    (ph.length >= 10 && (x.phone === ph || x.guardian_phone === ph)) || (gph.length >= 10 && (x.phone === gph || x.guardian_phone === gph))
    || (nm.includes(' ') && nm.length > 4 && normName(ptName(x)) === nm))).slice(0, 5);
  $('#srMatches').innerHTML = hits.length ? `<div class="sr-hits"><b>Daha önce eklenmiş olabilir:</b>${hits.map((x) => `<button type="button" class="btn sm ghost" data-pick="${x.id}">${esc(ptName(x))}${x.birth_date ? ' · ' + x.birth_date.slice(0, 4) : x.birth_year ? ' · ' + x.birth_year : ''} · ${esc(ptPhone(x))}${x.tc_no ? ' · TC ' + esc(maskTc(x.tc_no)) : ''}${x.guardian_name ? ' · veli ' + esc(x.guardian_name) : ''}</button>`).join('')}<span class="muted">Aynı kişiyse seçin; değilse formu doldurmaya devam edin.</span></div>` : '';
}
['#srPhone', '#srGPhone', '#srFirst', '#srLast', '#srTc'].forEach((f) => $(f).addEventListener('input', srSuggest));
$('#srMatches').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'srUnpick') { srLock(null); $('#srForm').reset(); srGFields.forEach((f) => ($(f).disabled = false)); srGuardianPick(null); $('#srMatches').innerHTML = ''; srWsInfo(); return; }
  if (b.dataset.pick) { srLock(participants.find((x) => x.id === +b.dataset.pick)); srWsInfo(); }
});
$('#srForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fail = (m) => { const x = $('#srErr'); x.textContent = m; x.classList.add('show'); };
  $('#srErr').classList.remove('show');
  const wid = sr.noWs ? null : +$('#srWs').value || null;
  if (!sr.noWs && !wid && !sr.parentOf) return fail('Dönem / grup seçin.');
  let pid = sr.pid;
  if (wid && pid && ptRegs(pid).some((r) => r.workshop_id === wid)) return fail('Bu kişi bu döneme zaten kayıtlı.');
  const picked = participants.find((x) => x.id === pid);
  const saveRow = !pid || sr.edit || sr.retry;   // seçilmiş (kilitli) kayıtlı kişide form kaydedilmez
  const btn = $('#srSubmit'); btn.disabled = true;
  try {
    let row = picked;
    if (saveRow) {
      const child = $('#srChild').checked;
      row = {
        first_name: $('#srFirst').value.trim(), last_name: $('#srLast').value.trim(),
        phone: child ? null : $('#srPhone').value.replace(/\D/g, '') || null,
        birth_date: $('#srBirth').value || null, birth_year: $('#srBirth').value ? +$('#srBirth').value.slice(0, 4) : null,
        tc_no: $('#srTc').value.replace(/\D/g, '') || null, education: $('#srEdu').value || null,
        gender: $('#srGender').value || null, neighborhood: $('#srHood').value || null,
        guardian_name: child ? gName() || null : null,
        guardian_phone: child ? $('#srGPhone').value.replace(/\D/g, '') || null : null,
        guardian_tc: child ? $('#srGTc').value.replace(/\D/g, '') || null : null,
        updated_at: new Date().toISOString(),
      };
      if (!row.first_name || !row.last_name) throw new Error('Ad ve soyadı girin.');
      if (row.tc_no && !validTc(row.tc_no)) throw new Error('T.C. kimlik numarası geçersiz.');
      if (row.guardian_tc && !validTc(row.guardian_tc)) throw new Error('Velinin T.C. kimlik numarası geçersiz.');
      if (row.birth_date && row.birth_date > new Date().toISOString().slice(0, 10)) throw new Error('Doğum tarihini kontrol edin.');
      const miss = memberMissing(row);
      if (child && !$('#srGFirst').value.trim()) miss.push('velinin adı');
      if (miss.length) throw new Error('Eksik ya da hatalı: ' + miss.join(', ') + '.');
      // Yeni çocuk ve veli kayıtlı değilse: önce veli yetişkin katılımcı olarak eklenir ve üyeliği açılır
      if (child && !pid && !sr.parentOf && !sr.gPick) {
        const g = {
          first_name: $('#srGFirst').value.trim(), last_name: $('#srGLast').value.trim(), phone: row.guardian_phone, tc_no: row.guardian_tc,
          birth_date: $('#srGBirth').value || null, birth_year: $('#srGBirth').value ? +$('#srGBirth').value.slice(0, 4) : null,
          gender: $('#srGGender').value || null, education: $('#srGEdu').value || null, neighborhood: row.neighborhood,
        };
        const gm = memberMissing(g).map((m) => 'velinin ' + (m === 'cinsiyet' ? 'cinsiyeti' : m));
        if (!g.last_name) gm.push('velinin soyadı');
        if (gm.length) throw new Error('Velinin bilgileri eksik ya da hatalı: ' + gm.join(', ') + '.');
        if (!$('#srKvkk').checked) throw new Error('KVKK aydınlatma ve açık rıza onayını işaretleyin.');
        const { data: gp, error: ge } = await sb.from('participants').insert({ ...g, department_id: srDept(), consent_at: new Date().toISOString() }).select('*').single();
        if (ge) throw ge;
        participants.push(gp);
        const { data: gmem, error: gerr } = await sb.functions.invoke('uyelik', { body: { action: 'create', participant_id: gp.id } });
        if (gerr || gmem?.error) { srGuardianPick(gp); throw new Error('Veli eklendi ama üyeliği açılamadı: ' + (gmem?.error || errMsg(gerr)) + ' Bilgileri düzeltip yeniden “Kaydet”e basın.'); }
        sr.gMem = gmem; srGuardianPick({ ...gp, user_id: true });
      }
      if (pid) {
        const { error } = await sb.from('participants').update(row).eq('id', pid); if (error) throw error;
      } else {
        if (!$('#srKvkk').checked) throw new Error('KVKK aydınlatma ve açık rıza onayını işaretleyin.');
        const dep = srDept(); if (!dep) throw new Error('Müdürlük seçin.');
        const { data, error } = await sb.from('participants').insert({ ...row, department_id: dep, consent_at: new Date().toISOString() }).select('id').single();
        if (error) throw error; pid = data.id;
      }
    }
    // Üyelik: her katılımcıya (çocuksa velisine) açılır
    let mem = null;
    if (!(picked?.user_id)) {
      const { data, error } = await sb.functions.invoke('uyelik', { body: { action: 'create', participant_id: pid } });
      if (error || data?.error) {
        sr.pid = pid; sr.retry = true;
        throw new Error((data?.error || errMsg(error)) + ' Katılımcı kaydedildi; bilgileri düzeltip yeniden “Kaydet”e basın.');
      }
      mem = data;
    }
    if (wid) {
      const { data: st, error } = await sb.rpc('staff_register', { p_workshop_id: wid, p_participant_id: pid, p_note: $('#srNote').value.trim() || null });
      if (error) { sr.pid = pid; sr.retry = false; throw error; }
      toast(st === 'yedek' ? 'Kontenjan dolu: katılımcı yedek listeye alındı.' : 'Kayıt oluşturuldu.');
    } else toast(sr.edit ? 'Katılımcı güncellendi.' : sr.parentOf ? 'Çocuk velinin üyeliğine eklendi.' : 'Katılımcı eklendi ve üyeliği açıldı.');
    srModal.classList.remove('open');
    const name = { first_name: $('#srFirst').value.trim() || picked?.first_name, last_name: $('#srLast').value.trim() || picked?.last_name };
    if (sr.gMem?.created) { const gmn = { first_name: $('#srGFirst').value.trim(), last_name: $('#srGLast').value.trim() }; mem = { ...sr.gMem, guardian: true }; name.first_name = gmn.first_name; name.last_name = gmn.last_name; }
    if (mem && mem.created && mem.sms !== 'gonderildi') showLink(name, mem.link, mem.sms, mem.guardian);
    else if (mem?.created) setTimeout(() => toast(mem.guardian ? 'Veliye şifre belirleme SMS’i gönderildi.' : 'Şifre belirleme SMS’i gönderildi.'), 1200);
    loadAll();
  } catch (err) { fail(errMsg(err)); if (pid && !sr.pid) { sr.pid = pid; sr.retry = true; } }
  finally { btn.disabled = false; }
});

/* ---------- MOBİL: tablolar telefonda satır satır kartlara dönüşür ----------
   Her hücreye sütun başlığı data-label olarak yazılır; CSS (≤640 px) satırı karta çevirir.
   Geniş çizelgeler (salon takip, aylık rapor sayıları, yazdırma tabloları) yana kaydırılır. */
const NO_TITLE = ['Görsel', 'Renk', ''];
const SUM_LABELS = ['Durum', 'Etkinlik', 'Doluluk', 'Yetki', 'Hizmet', 'Tarih ve saat', 'Tarih', 'Puan', 'Anket', 'Yanıt', 'Tutar', 'Mükellef'];
const mobile = matchMedia('(max-width:640px)');
document.addEventListener('click', (e) => {
  if (!mobile.matches) return;
  const r = e.target.closest('#app tr.m-fold'); if (!r || e.target.closest('a,button,input,select,textarea,label,.cal-add')) return;
  r.classList.toggle('open');
});
const KEEP_TABLE = 'table.bd, table.kv, table.tr-pivot, table.rp-num, [class^="pp-"], [class*=" pp-"], table.no-cards';
function labelTables() {
  document.querySelectorAll('#app table').forEach((t) => {
    if (t.matches(KEEP_TABLE)) return;
    const head = t.tHead?.rows[t.tHead.rows.length - 1]; if (!head) return;
    const labels = []; [...head.cells].forEach((c) => { for (let k = 0; k < (c.colSpan || 1); k++) labels.push(c.textContent.trim()); });
    t.classList.add('m-cards');
    [...t.tBodies].forEach((b) => [...b.rows].forEach((r) => {
      if (r.dataset.lbl) return; r.dataset.lbl = '1';
      let i = 0;
      [...r.cells].forEach((c) => { if (!c.hasAttribute('data-label')) c.setAttribute('data-label', c.colSpan > 1 ? '' : labels[i] || ''); i += c.colSpan || 1; });
      // Telefonda özet satır: başlık hücresi + özet hücreleri (durum, etkinlik…); dokununca ayrıntılar açılır
      const cells = [...r.cells];
      if (cells.length < 3 || cells.some((c) => c.colSpan > 1)) return;
      const ttl = cells.find((c) => !NO_TITLE.includes(c.dataset.label) && c.textContent.trim());
      if (!ttl || ttl.querySelector('input:not([type=checkbox]),select,textarea')) return;
      ttl.classList.add('ttl'); r.classList.add('m-fold');
      cells.forEach((c) => { if (c !== ttl && SUM_LABELS.includes(c.dataset.label)) c.classList.add('sum'); });
    }));
  });
}
/* MOBİL: araç satırları — arama + "Filtreler" düğmesi; seçimler düğmeye dokununca ikişer yan yana açılır.
   Masaüstünde görünüm değişmez (.tb-more display:contents). */
const isFilterField = (el) => el.matches('select, input[type=date], input[type=month], input[type=week], label:not(.btn)') && !el.matches('.btn');
function enhanceToolbars() {
  document.querySelectorAll('#app .toolbar:not([data-tb])').forEach((tb) => {
    const kids = [...tb.children];
    const search = kids.find((el) => el.matches('input:not([type]), input[type=text], input[type=search]'));
    const fields = kids.filter((el) => el !== search && (isFilterField(el) || (el.matches('span') && el.textContent.trim().length <= 2)));
    tb.dataset.tb = '1';
    if (fields.length < (search ? 1 : 2)) return;
    const more = document.createElement('div'); more.className = 'tb-more';
    fields[0].before(more); fields.forEach((f) => more.append(f));
    if (search) search.classList.add('tb-search');
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'tb-fbtn'; btn.setAttribute('aria-expanded', 'false');
    btn.innerHTML = '<svg class="i" viewBox="0 0 24 24"><path d="M3 5h18l-7 8v6l-4 2v-8z"/></svg>Filtreler<span class="n"></span>';
    (search || more).after(btn); btn.after(more);
    btn.addEventListener('click', () => { const on = tb.classList.toggle('f-open'); btn.setAttribute('aria-expanded', String(on)); });
    const count = () => {
      const n = [...more.querySelectorAll('select')].filter((x) => x.style.display !== 'none' && x.options.length && x.value !== (x.dataset.def ?? x.options[0].value)).length;
      btn.querySelector('.n').textContent = n || ''; btn.classList.toggle('has', n > 0);
    };
    // Varsayılan seçim (ör. dönem başı / sonu) filtre sayılmaz: ilk dolu değer varsayılan kabul edilir
    const setDefs = () => more.querySelectorAll('select').forEach((x) => { if (x.dataset.def === undefined && x.options.length) x.dataset.def = x.value; });
    setDefs(); new MutationObserver(() => { setDefs(); count(); }).observe(more, { childList: true, subtree: true });
    more.addEventListener('change', count); count();
  });
  // Uzun düğme yazıları telefonda kısalır
  document.querySelectorAll('#app .toolbar .btn:not([data-short])').forEach((b) => {
    b.dataset.short = '1';
    if (/Excel|CSV/.test(b.textContent) && !b.querySelector('svg')) b.innerHTML = `<span class="tb-long">${b.innerHTML}</span><span class="tb-short">Excel</span>`;
  });
  // Bölüm açıklamaları telefonda katlanır
  document.querySelectorAll('#app section[id^="tab-"] p:not([data-desc])').forEach((pp) => {
    pp.dataset.desc = '1';
    if (pp.textContent.trim().length < 160 || pp.querySelector('input,select,button,textarea') || pp.closest('table,.overlay,.card,.prog-card')) return;
    pp.classList.add('tab-desc');
    const t = document.createElement('button'); t.type = 'button'; t.className = 'desc-toggle'; t.setAttribute('aria-expanded', 'false');
    t.innerHTML = '<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>Bu bölüm nasıl çalışır?';
    t.addEventListener('click', () => { const on = pp.classList.toggle('open'); t.setAttribute('aria-expanded', String(on)); t.classList.toggle('on', on); });
    pp.before(t);
  });
}
let labelQueued = false;
new MutationObserver(() => { if (labelQueued) return; labelQueued = true; requestAnimationFrame(() => { labelQueued = false; labelTables(); enhanceToolbars(); }); })
  .observe(document.body, { childList: true, subtree: true });
enhanceToolbars();

/* ---------- MODALLAR VE SEKMELER ---------- */
[wsModal, catModal, banModal, venueModal, progModal, srModal].forEach((m) => m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-close]')) m.classList.remove('open'); }));
document.addEventListener('keydown', (e) => e.key === 'Escape' && [wsModal, catModal, banModal, venueModal, progModal, srModal].forEach((m) => m.classList.remove('open')));

const TABS = ['ws', 'people', 'regs', 'surveys', 'absences', 'rules', 'cats', 'plan', 'report', 'studio', 'hall', 'track', 'artist', 'ext', 'depts', 'venues', 'staff', 'banners', 'site'];
function switchTab(t) {
  document.querySelectorAll('#adminTabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
  const tb = $(`#adminTabs [data-t="${t}"]`).cloneNode(true); tb.querySelectorAll('.tab-badge').forEach((x) => x.remove());
  $('#adminH').textContent = tb.textContent.trim();   // rozet sayısı başlığa karışmasın
  $('#adminMenuCur').textContent = tb.textContent.trim();
  setMobileMenu(false);
  TABS.forEach((x) => ($('#tab-' + x).style.display = x === t ? '' : 'none'));
  TABS.forEach((x) => document.body.classList.toggle('tab-' + x, x === t));   // telefonda sayı kutuları yalnız ilgili bölümlerde
  history.replaceState(null, '', '#' + t);
  document.body.classList.toggle('trk', t === 'track' || t === 'plan' || t === 'report');   // geniş sayfa, dar yan menü
  applyRail();
  if (t === 'staff') loadStaff();
  if (t === 'ext') loadExt();
  if (t === 'studio') loadStudio();
  if (t === 'hall') loadHall();
  if (t === 'track') openTrack();
  if (t === 'artist') openArtists();
  if (t === 'plan') openPlan();
  if (t === 'report') openReports();
  if (t === 'surveys') openSurveys();
}
$('#adminTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) switchTab(b.dataset.t); });
/* Mobil: yan menü yerine "Bölüm: …" düğmesi; dokununca bölümler alt alta açılır */
function setMobileMenu(on) {
  $('#adminTabs').classList.toggle('m-open', on);
  $('#adminMenuBtn').classList.toggle('on', on);
  $('#adminMenuBtn').setAttribute('aria-expanded', String(on));
}
$('#adminMenuBtn').addEventListener('click', () => setMobileMenu(!$('#adminTabs').classList.contains('m-open')));
document.addEventListener('click', (e) => { if (!e.target.closest('#adminTabs,#adminMenuBtn')) setMobileMenu(false); });
/** Düğmedeki rozet: menüdeki bekleyen işlerin toplamı */
function syncMenuBadge() {
  const n = [...document.querySelectorAll('#adminTabs .tab-badge')].filter((b) => b.style.display !== 'none').reduce((t, b) => t + (parseInt(b.textContent, 10) || 0), 0);
  const el = $('#adminMenuBadge'); el.textContent = n; el.style.display = n ? '' : 'none';
}
new MutationObserver(syncMenuBadge).observe($('#adminTabs'), { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['style'] });
/* Yan menüyü daralt (tercih hatırlanır; takip çizelgesinde varsayılan dar) */
const railPref = () => { try { return localStorage.getItem('adminRail'); } catch { return null; } };
function applyRail() {
  const p = railPref(), on = p ? p === '1' : document.body.classList.contains('trk');
  document.body.classList.toggle('rail', on);
  $('#railBtn').lastChild.textContent = on ? 'Menüyü genişlet' : 'Menüyü daralt';
}
$('#railBtn').addEventListener('click', () => { const on = !document.body.classList.contains('rail'); try { localStorage.setItem('adminRail', on ? '1' : '0'); } catch {} applyRail(); });
applyRail();

/* ---------- BAŞLAT ---------- */
const { session, isAdmin, isStaff, isHallEditor } = await initAccount();
const myId = session?.user.id;
const UNIT_TABS = ['ws', 'people', 'regs', 'surveys'];
if (!session) location.replace('giris.html?next=admin.html');
else if (!isAdmin && !isStaff && !isHallEditor) $('#denied').style.display = '';
else if (!isAdmin && !isStaff) {
  // Yalnız sahne yetkilisi: yalnız Salon Takip Çizelgesi
  await startTrackOnly();
} else {
  if (!isAdmin && isHallEditor) { UNIT_TABS.push('track'); await setTrackAccessFor(); }
  if (!isAdmin) {
    const { data: me } = await sb.rpc('my_staff');
    unit = { id: me?.department_id, name: me?.department_name || 'Biriminiz' };
    document.body.classList.add('unit-mode');
    document.querySelectorAll('#adminTabs [data-t]').forEach((b) => { if (!UNIT_TABS.includes(b.dataset.t)) b.remove(); });
    document.querySelectorAll('#adminTabs .side-group').forEach((g, i) => i && g.remove());
    ['#wsDept', '#fDept'].forEach((s) => ($(s).style.display = 'none'));
    document.querySelector('.admin-bar .page-sub').textContent = `${unit.name} · programlar, dönemler, kayıtlar ve katılımcılar`;
  } else $('#ppDept').style.display = '';
  $('#adminTabs [data-t="people"]').style.display = '';
  $('#app').style.display = '';
  const h = location.hash.slice(1);
  if (TABS.includes(h) && (!unit || UNIT_TABS.includes(h))) switchTab(h);
  loadAll();
}

/* ---------- Sahne yetkilisi ---------- */
async function setTrackAccessFor() {
  const { data } = await sb.from('hall_editors').select('room_id').eq('user_id', myId);
  setTrackAccess({ admin: false, rooms: new Set((data || []).filter((x) => x.room_id != null).map((x) => x.room_id)), outside: (data || []).some((x) => x.room_id == null) });
}
async function startTrackOnly() {
  await setTrackAccessFor();
  document.body.classList.add('unit-mode', 'track-only');
  document.querySelectorAll('#adminTabs [data-t]').forEach((b) => { if (b.dataset.t !== 'track') b.remove(); });
  document.querySelectorAll('#adminTabs .side-link').forEach((b) => b.remove());
  document.querySelectorAll('#adminTabs .side-group').forEach((g, i) => i && g.remove());
  document.querySelector('.admin-bar .page-sub').textContent = 'Salon takip çizelgesi · yetkili olduğunuz sahnelerde kayıt ekleyip değiştirebilirsiniz';
  $('#app').style.display = '';
  switchTab('track');
}
