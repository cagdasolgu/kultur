// Salon tahsis başvurusu: salon seçimi, salon takvimi, başvuru formu, belgeler ve başvuru takibi
import { sb, esc, $, errMsg, toast, mountChrome, initAccount } from './lib.js?v=102';

mountChrome('salon');
const TZ = 'Europe/Istanbul';
const DAY = 864e5;
const pad = (n) => String(n).padStart(2, '0');
const dKey = (d) => new Date(d).toLocaleDateString('sv-SE', { timeZone: TZ });
const at = (day, hhmm) => new Date(`${day}T${hhmm}:00+03:00`);
const fmtLong = (day) => new Date(`${day}T12:00:00+03:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', weekday: 'long', timeZone: TZ });
const fmtT = (d) => new Date(d).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
const isoDow = (day) => ((new Date(`${day}T12:00:00+03:00`).getUTCDay() + 6) % 7) + 1;
const TIMES = Array.from({ length: 33 }, (_, i) => `${pad(8 + Math.floor(i / 2))}:${i % 2 ? '30' : '00'}`);  // 08:00–24:00
TIMES[32] = '23:59';
const STATUS = {
  alindi: ['Başvuru alındı', 'yedek'], inceleniyor: ['İnceleniyor', 'yedek'], ek_bilgi: ['Ek bilgi istendi', 'warn'],
  onaylandi: ['Onaylandı', 'kayitli'], reddedildi: ['Reddedildi', 'iptal'], iptal: ['İptal edildi', 'iptal'], yanit: ['Ek bilgi gönderildi', 'yedek'],
};
const MAX_FILE = 10 * 1024 * 1024, FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];

let acc = { session: null, profile: null };
let st = null, rooms = [], room = null, busy = [], month = null, selDay = null;

const today = () => dKey(Date.now());
const firstDay = () => dKey(Date.now() + st.min_days_before * DAY);
const lastDay = () => dKey(Date.now() + st.max_days_ahead * DAY);

async function load() {
  const [s, r, a] = await Promise.all([
    sb.from('hall_settings').select('*').eq('id', 1).maybeSingle(),
    sb.from('rooms').select('id,name,capacity,features,tahsis_info,venue_id,venues(name,address)').eq('tahsis_open', true).order('sort').order('name'),
    initAccount(),
  ]);
  if (s.error || r.error) { $('#roomList').innerHTML = `<div class="empty">Yüklenemedi: ${esc(errMsg(s.error || r.error))}</div>`; return; }
  st = s.data; acc = a;
  rooms = (r.data || []).sort((x, y) => (x.venues?.name || '').localeCompare(y.venues?.name || '', 'tr') || x.name.localeCompare(y.name, 'tr'));
  $('#hsInfo').textContent = st.info || '';
  $('#hsClosed').style.display = st.is_open ? 'none' : '';
  const want = +new URLSearchParams(location.search).get('salon');
  room = rooms.find((x) => x.id === want) || rooms[0] || null;
  month = firstDay().slice(0, 7);
  renderRooms();
  await loadBusy();
  loadMine();
}

/* ---------- Salonlar ---------- */
function renderRooms() {
  if (!rooms.length) { $('#roomList').innerHTML = '<div class="empty">Şu an tahsise açık salon yok.</div>'; return; }
  let html = '', last = null;
  for (const r of rooms) {
    if (r.venues?.name !== last) { last = r.venues?.name; html += `<div class="room-venue">${esc(last || '')}</div>`; }
    html += `<button class="room ${room?.id === r.id ? 'on' : ''}" data-room="${r.id}" aria-pressed="${room?.id === r.id}">
      <b>${esc(r.name)}</b><span>${r.capacity ? `${r.capacity} kişilik` : 'Kapasite bilgisi yok'}${r.features?.length ? ' · ' + esc(r.features.join(', ')) : ''}</span>
      ${r.tahsis_info ? `<small>${esc(r.tahsis_info)}</small>` : ''}</button>`;
  }
  $('#roomList').innerHTML = html;
  $('#roomSel').textContent = room ? `${room.name} — ${room.venues?.name || ''}` : '';
}
$('#roomList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-room]'); if (!b) return;
  room = rooms.find((r) => r.id === +b.dataset.room);
  renderRooms(); selDay = null; await loadBusy();
  if (innerWidth < 900) $('#calDays').scrollIntoView({ behavior: 'smooth', block: 'center' });
});

/* ---------- Takvim ---------- */
async function loadBusy() {
  if (!room) return;
  const { data } = await sb.rpc('hall_busy', { p_room: room.id, p_from: today(), p_to: lastDay() });
  busy = (data || []).map((b) => ({ kind: b.kind, s: Date.parse(b.starts_at), e: Date.parse(b.ends_at), label: b.label }));
  renderCal(); renderDay();
}
const dayItems = (day) => { const a = at(day, '00:00').getTime(), b = a + DAY; return busy.filter((x) => x.s < b && x.e > a); };
function dayState(day) {
  if (day < firstDay() || day > lastDay()) return 'out';
  const it = dayItems(day);
  if (!it.length) return 'free';
  if (it.some((x) => x.kind === 'dolu')) {
    const a = at(day, '08:00').getTime(), b = at(day, '23:59').getTime();
    const covered = it.filter((x) => x.kind === 'dolu').reduce((n, x) => n + Math.max(0, Math.min(x.e, b) - Math.max(x.s, a)), 0);
    return covered >= (b - a) * 0.95 ? 'full' : 'part';
  }
  return 'talep';
}
function renderCal() {
  const [y, mo] = month.split('-').map(Number);
  const first = `${month}-01`, days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  $('#calMonth').textContent = new Date(`${first}T12:00:00+03:00`).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric', timeZone: TZ });
  let html = '<span class="cal-blank"></span>'.repeat(isoDow(first) - 1);
  for (let d = 1; d <= days; d++) {
    const day = `${month}-${pad(d)}`, s = dayState(day);
    const lab = { free: 'boş', part: 'kısmen', talep: 'başvuru var', full: 'dolu' }[s];
    html += `<button class="cal-day h-${s} ${day === selDay ? 'on' : ''}" data-day="${day}" ${s === 'out' ? 'disabled' : ''} aria-label="${fmtLong(day)}${lab ? ', ' + lab : ''}">
      <b>${d}</b>${lab ? `<small>${lab}</small>` : ''}</button>`;
  }
  $('#calDays').innerHTML = html;
  $('#calPrev').disabled = month <= firstDay().slice(0, 7);
  $('#calNext').disabled = month >= lastDay().slice(0, 7);
}
function renderDay() {
  if (!selDay || !room) {
    $('#dayBox').innerHTML = `<p class="muted" style="font-size:13px">Takvimden bir gün seçin. Başvurular etkinlikten en az <b>${st?.min_days_before ?? ''} gün</b> önce yapılmalıdır.</p>`;
    return;
  }
  const it = dayItems(selDay).sort((a, b) => a.s - b.s);
  const a0 = at(selDay, '08:00').getTime(), a1 = at(selDay, '23:59').getTime(), span = a1 - a0;
  const bars = it.map((x) => {
    const l = Math.max(0, (Math.max(x.s, a0) - a0) / span * 100), w = Math.max(1.5, (Math.min(x.e, a1) - Math.max(x.s, a0)) / span * 100);
    return `<i class="tl-${x.kind}" style="left:${l}%;width:${w}%" title="${esc(x.label)} ${fmtT(x.s)}–${fmtT(x.e)}"></i>`;
  }).join('');
  $('#dayBox').innerHTML = `<div class="day-card">
    <h4>${fmtLong(selDay)}</h4>
    <div class="timeline">${bars}<span style="left:0">08</span><span style="left:25%">12</span><span style="left:50%">16</span><span style="left:75%">20</span><span style="right:0">24</span></div>
    ${it.length ? `<ul class="day-list">${it.map((x) => `<li class="k-${x.kind}"><b>${fmtT(x.s)}–${fmtT(x.e)}</b> ${esc(x.kind === 'talep' ? 'Değerlendirmede başvuru var' : x.label)}</li>`).join('')}</ul>
      <p class="muted" style="font-size:12px">“Başvuru var” olan saatler için de başvurabilirsiniz; onaylanan başvuru saati kapatır.</p>`
      : '<p class="muted" style="font-size:13px;margin:8px 0">Bu gün salon boş.</p>'}
    <button class="btn lg" id="applyBtn" ${st.is_open ? '' : 'disabled'}>Bu gün için başvur</button></div>`;
}
$('#calDays').addEventListener('click', (e) => { const b = e.target.closest('[data-day]'); if (!b || b.disabled) return; selDay = b.dataset.day; renderCal(); renderDay(); });
const shiftMonth = (n) => { const [y, m] = month.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); month = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`; renderCal(); };
$('#calPrev').addEventListener('click', () => shiftMonth(-1));
$('#calNext').addEventListener('click', () => shiftMonth(1));
$('#dayBox').addEventListener('click', (e) => { if (e.target.closest('#applyBtn')) openForm(); });

/* ---------- Başvuru formu ---------- */
const modal = $('#appModal');
modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('[data-close]')) modal.classList.remove('open'); });
document.addEventListener('keydown', (e) => e.key === 'Escape' && modal.classList.remove('open'));
const opts = (list, sel = '') => list.map((t) => `<option ${t === sel ? 'selected' : ''}>${esc(t)}</option>`).join('');

function openForm() {
  $('#aSub').textContent = `${room.name} — ${room.venues?.name || ''} · ${fmtLong(selDay)}`;
  if (!acc.session) {
    $('#aBody').innerHTML = `<p class="muted" style="margin-top:12px">Başvuru yapmak ve durumunu takip etmek için giriş yapmanız gerekir.</p>
      <div class="actions"><a class="btn lg ghost" href="giris.html?tab=signup&next=salon.html">Üye Ol</a><a class="btn lg" href="giris.html?next=salon.html">Giriş Yap</a></div>`;
    modal.classList.add('open'); return;
  }
  const p = acc.profile || {};
  const link = (u, t) => `<a href="${esc(u || 'kvkk.html')}" target="_blank" rel="noopener">${t}</a>`;
  $('#aBody').innerHTML = `<form id="aForm" novalidate>
    <h4 class="f-sec">Başvuran</h4>
    <div class="seg" id="aType"><button type="button" class="on" data-v="kurum">Kurum / Kuruluş</button><button type="button" data-v="kisi">Kişi</button></div>
    <div class="row" id="orgRow">
      <div><label for="fOrg">Kurumun adı *</label><input id="fOrg" maxlength="150"></div>
      <div><label for="fAct">Faaliyet alanı *</label><input id="fAct" maxlength="200" placeholder="Örn. kültür-sanat derneği"></div>
    </div>
    <div class="row">
      <div><label for="fName">Başvuran yetkilinin adı soyadı *</label><input id="fName" maxlength="100" value="${esc([p.first_name, p.last_name].filter(Boolean).join(' '))}"></div>
      <div><label for="fPhone">Telefon *</label><input id="fPhone" inputmode="tel" placeholder="05xx xxx xx xx" value="${esc(p.phone || '')}"></div>
    </div>
    <label for="fMail">E-posta * <span class="muted" style="font-weight:400">(başvuru sonucu bu adrese bildirilir)</span></label><input id="fMail" type="email" value="${esc(acc.session.user.email || '')}">

    <h4 class="f-sec">Etkinlik</h4>
    <label for="fTitle">Etkinliğin adı *</label><input id="fTitle" maxlength="150">
    <div class="row">
      <div><label for="fType">Etkinliğin türü *</label><select id="fType"><option value="">Seçiniz</option>${opts(st.event_types)}</select></div>
      <div id="otherBox" style="display:none"><label for="fOther">Tür (diğer) *</label><input id="fOther" maxlength="80"></div>
    </div>
    <label for="fPurpose">Etkinliğin amacı *</label><textarea id="fPurpose" rows="2" maxlength="1000"></textarea>
    <div class="row">
      <div><label for="fAud">Tahmini katılımcı *</label><input id="fAud" type="number" min="1" ${room.capacity ? `max="${room.capacity}"` : ''} placeholder="${room.capacity ? `En fazla ${room.capacity}` : ''}"></div>
      <div><label>Etkinlik ücretli mi? *</label><div class="seg" id="aPaid"><button type="button" data-v="0">Hayır</button><button type="button" data-v="1">Evet</button></div></div>
    </div>

    <h4 class="f-sec">Tarih ve saat</h4>
    <p class="muted" style="font-size:13px;margin:0">${fmtLong(selDay)}</p>
    <div class="row">
      <div><label for="fStart">Başlangıç *</label><select id="fStart"><option value="">Seçiniz</option>${opts(TIMES.slice(0, -1))}</select></div>
      <div><label for="fEnd">Bitiş *</label><select id="fEnd"><option value="">Seçiniz</option>${opts(TIMES.slice(1).map((t) => (t === '23:59' ? '24:00' : t)))}</select></div>
      <div><label for="fSetup">Kurulum / prova başlangıcı</label><select id="fSetup"><option value="">Gerekmiyor</option>${opts(TIMES.slice(0, -1))}</select></div>
    </div>
    <label for="fAlt">Alternatif tarih <span class="muted" style="font-weight:400">(talep edilen tarih uygun olmazsa, aynı saatlerde)</span></label>
    <input id="fAlt" type="date" min="${firstDay()}" max="${lastDay()}">

    <h4 class="f-sec">İhtiyaçlar ve açıklama</h4>
    <label>Teknik ihtiyaçlar</label>
    <div class="inst">${st.tech_options.map((t, i) => `<label class="check" style="margin:0"><input type="checkbox" name="tech" value="${esc(t)}" id="tech${i}"> ${esc(t)}</label>`).join('')}</div>
    <label for="fNeeds">Diğer ihtiyaçlar</label><input id="fNeeds" maxlength="1000" placeholder="Örn. fuaye alanında stant, kulis sayısı">
    <label for="fDesc">Açıklamalar *</label><textarea id="fDesc" rows="3" maxlength="3000" placeholder="Etkinlik programı, katılımcılar, sahne düzeni vb."></textarea>
    <label for="fFiles">Belgeler <span class="muted" style="font-weight:400">(isteğe bağlı · en fazla 5 dosya · PDF, JPG, PNG · her biri en çok 10 MB — örn. kurum yazısı, afiş, program)</span></label>
    <input id="fFiles" type="file" multiple accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png">

    <label class="check consent"><input type="checkbox" id="fAccept">
      <span>${link(st.rules_url, 'Salon kullanım koşullarını')} ve ${link(st.kvkk_url, 'KVKK aydınlatma metnini')} okudum, kabul ediyorum. Verdiğim bilgilerin doğru olduğunu beyan ederim.</span></label>
    <p class="err" id="fErr"></p>
    <div class="actions"><button class="btn lg ghost" type="button" data-close>Vazgeç</button><button class="btn lg" type="submit" id="fSend">Başvuruyu Gönder</button></div>
  </form>`;
  let applicant = 'kurum', paid = null;
  $('#aType').addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; applicant = b.dataset.v;
    $('#aType').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); $('#orgRow').style.display = applicant === 'kurum' ? '' : 'none'; });
  $('#aPaid').addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; paid = b.dataset.v === '1';
    $('#aPaid').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); });
  $('#fType').addEventListener('change', () => { $('#otherBox').style.display = $('#fType').value === 'Diğer' ? '' : 'none'; });
  $('#aForm').addEventListener('submit', (e) => { e.preventDefault(); submit(applicant, paid); });
  modal.classList.add('open');
}

async function uploadFiles(list) {
  const out = [];
  for (const f of list) {
    const safe = f.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_').slice(-80);
    const path = `${acc.session.user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${safe}`;
    const { error } = await sb.storage.from('tahsis').upload(path, f, { contentType: f.type, upsert: false });
    if (error) throw error;
    out.push({ path, name: f.name, size: f.size });
  }
  return out;
}
function checkFiles(files, max) {
  if (files.length > max) return `En fazla ${max} dosya yükleyebilirsiniz.`;
  for (const f of files) {
    if (!FILE_TYPES.includes(f.type)) return `“${f.name}” desteklenmeyen bir dosya türü (PDF, JPG, PNG).`;
    if (f.size > MAX_FILE) return `“${f.name}” 10 MB'tan büyük.`;
  }
  return '';
}

async function submit(applicant, paid) {
  const err = (m) => { $('#fErr').textContent = m; $('#fErr').scrollIntoView({ block: 'nearest' }); };
  const v = (id) => $(id).value.trim();
  const phone = v('#fPhone').replace(/\D/g, '').replace(/^90/, '').replace(/^(?!0)/, '0');
  if (applicant === 'kurum' && (v('#fOrg').length < 2 || v('#fAct').length < 2)) return err('Kurum adını ve faaliyet alanını yazın.');
  if (v('#fName').length < 3) return err('Başvuran yetkilinin adını soyadını yazın.');
  if (!/^05\d{9}$/.test(phone)) return err('Geçerli bir cep telefonu yazın (05xx xxx xx xx).');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v('#fMail'))) return err('Geçerli bir e-posta adresi yazın.');
  if (v('#fTitle').length < 3) return err('Etkinliğin adını yazın.');
  if (!v('#fType')) return err('Etkinliğin türünü seçin.');
  if (v('#fType') === 'Diğer' && v('#fOther').length < 2) return err('Etkinlik türünü yazın.');
  if (v('#fPurpose').length < 5) return err('Etkinliğin amacını yazın.');
  const aud = +v('#fAud');
  if (!(aud >= 1)) return err('Tahmini katılımcı sayısını yazın.');
  if (room.capacity && aud > room.capacity) return err(`Katılımcı sayısı salon kapasitesini (${room.capacity}) aşıyor.`);
  if (paid === null) return err('Etkinliğin ücretli olup olmadığını seçin.');
  const st0 = v('#fStart'), en0 = v('#fEnd'), su0 = v('#fSetup');
  if (!st0 || !en0) return err('Başlangıç ve bitiş saatini seçin.');
  const start = at(selDay, st0), end = at(selDay, en0 === '24:00' ? '23:59' : en0), setup = su0 ? at(selDay, su0) : null;
  if (end <= start) return err('Bitiş saati başlangıçtan sonra olmalı.');
  if (setup && setup > start) return err('Kurulum saati etkinlik başlangıcından önce olmalı.');
  if ((end - (setup || start)) / 3600e3 > st.max_hours) return err(`Tahsis süresi kurulum dahil en fazla ${st.max_hours} saat olabilir.`);
  const from = (setup || start).getTime();
  const clash = busy.find((x) => x.kind === 'dolu' && x.s < end.getTime() && x.e > from);
  if (clash) return err(`Salon ${fmtT(clash.s)}–${fmtT(clash.e)} arasında dolu. Lütfen başka saat seçin.`);
  if (v('#fDesc').length < 10) return err('Açıklamalar alanını doldurun.');
  const files = [...$('#fFiles').files];
  const fe = checkFiles(files, 5); if (fe) return err(fe);
  if (!$('#fAccept').checked) return err('Devam etmek için kullanım koşullarını ve KVKK metnini onaylayın.');
  err('');
  const btn = $('#fSend'); btn.disabled = true; btn.textContent = files.length ? 'Belgeler yükleniyor…' : 'Gönderiliyor…';
  try {
    const uploaded = await uploadFiles(files);
    btn.textContent = 'Gönderiliyor…';
    const alt = v('#fAlt');
    const { data, error } = await sb.rpc('submit_hall_application', { p: {
      room_id: room.id, applicant_type: applicant, org_name: applicant === 'kurum' ? v('#fOrg') : '', org_activity: applicant === 'kurum' ? v('#fAct') : '',
      contact_name: v('#fName'), contact_phone: phone, contact_email: v('#fMail'),
      event_title: v('#fTitle'), event_type: v('#fType'), event_type_other: v('#fType') === 'Diğer' ? v('#fOther') : '',
      event_purpose: v('#fPurpose'), description: v('#fDesc'), audience: aud, ticketed: paid,
      starts_at: start.toISOString(), ends_at: end.toISOString(), setup_at: setup ? setup.toISOString() : '',
      alt_starts_at: alt ? at(alt, st0).toISOString() : '',
      tech: [...document.querySelectorAll('input[name=tech]:checked')].map((i) => i.value), extra_needs: v('#fNeeds'),
      files: uploaded, accept: true } });
    if (error) throw error;
    $('#aBody').innerHTML = `<div class="done-box"><div class="done-ic">✓</div>
      <h4>Başvurunuz alındı</h4><p>Başvuru numaranız: <b>${esc(data)}</b></p>
      <p class="muted">Başvurunuz incelendikten sonra <b>${esc(v('#fMail') || '')}</b> adresine e-posta ile bilgi verilecektir. Durumu bu sayfadaki “Başvurularım” bölümünden ve Hesabım sayfasından izleyebilirsiniz.</p>
      <div class="actions" style="justify-content:center"><button class="btn lg" data-close>Tamam</button></div></div>`;
    await loadBusy(); loadMine();
  } catch (e) {
    btn.disabled = false; btn.textContent = 'Başvuruyu Gönder';
    err(errMsg(e));
  }
}

/* ---------- Başvurularım ---------- */
let mine = [];
async function loadMine() {
  if (!acc.session) return;
  const { data } = await sb.rpc('my_hall_applications');
  mine = data || [];
  $('#mineWrap').style.display = mine.length ? '' : 'none';
  $('#mineApps').innerHTML = mine.map((a) => {
    const [label, cls] = STATUS[a.status] || [a.status, ''];
    const active = ['alindi', 'inceleniyor', 'ek_bilgi', 'onaylandi'].includes(a.status) && Date.parse(a.ends_at) > Date.now();
    return `<article class="app-card">
      <div class="app-head"><div><span class="muted" style="font-size:12px">${esc(a.app_no)}</span><h4>${esc(a.event_title)}</h4>
        <div class="muted" style="font-size:13px">${esc(a.room_name)} — ${esc(a.venue_name)} · ${fmtLong(dKey(a.starts_at))} · ${fmtT(a.starts_at)}–${fmtT(a.ends_at)}</div></div>
        <span class="status ${cls}">${label}</span></div>
      ${a.status_note ? `<div class="info ${a.status === 'ek_bilgi' ? 'warn' : ''}" style="margin-top:10px"><b>Birimin açıklaması:</b> ${esc(a.status_note)}</div>` : ''}
      <ol class="hist">${a.history.map((h) => `<li><b>${(STATUS[h.status] || [h.status])[0]}</b> <span class="muted">${new Date(h.at).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short', timeZone: TZ })}</span>${h.note && h.status === 'yanit' ? `<div class="muted">${esc(h.note)}</div>` : ''}</li>`).join('')}</ol>
      ${a.status === 'ek_bilgi' ? `<form class="reply" data-reply="${a.id}">
        <label>Yanıtınız</label><textarea rows="2" maxlength="2000" placeholder="İstenen bilgiyi yazın"></textarea>
        <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png">
        <div style="display:flex;justify-content:flex-end;margin-top:8px"><button class="btn" type="submit">Ek bilgiyi gönder</button></div></form>` : ''}
      ${active ? `<div style="text-align:right;margin-top:8px"><button class="btn sm ghost" data-cancel="${a.id}">Başvuruyu iptal et</button></div>` : ''}
    </article>`;
  }).join('');
}
$('#mineApps').addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-reply]'); if (!f) return;
  e.preventDefault();
  const files = [...f.querySelector('input[type=file]').files];
  const fe = checkFiles(files, 5); if (fe) return toast(fe, 'err');
  const btn = f.querySelector('button'); btn.disabled = true;
  try {
    const up = await uploadFiles(files);
    const { error } = await sb.rpc('reply_hall_application', { p_id: +f.dataset.reply, p_note: f.querySelector('textarea').value, p_files: up });
    if (error) throw error;
    toast('Ek bilginiz iletildi. Başvurunuz yeniden incelemeye alındı.'); loadMine();
  } catch (x) { toast(errMsg(x), 'err'); btn.disabled = false; }
});
$('#mineApps').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-cancel]'); if (!b) return;
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Emin misiniz?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Başvuruyu iptal et'; }, 4000); return; }
  b.disabled = true;
  const { error } = await sb.rpc('cancel_hall_application', { p_id: +b.dataset.cancel });
  if (error) { toast(errMsg(error), 'err'); b.disabled = false; return; }
  toast('Başvurunuz iptal edildi.'); loadMine(); loadBusy();
});

load();
