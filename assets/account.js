import { sb, $, esc, errMsg, toast, mountChrome, initAccount, NEIGHBORHOODS, normPhone, validPhone, STATUS, fmtDate,
  GENDERS, EDUCATION, options, ageOn, profileComplete, fmtTicket, qrDataUrl, isPhoneAccount, validTc } from './lib.js?v=100';

mountChrome('hesap');
const { session, profile } = await initAccount();
if (!session) location.replace('giris.html?next=hesabim.html');

const today = new Date().toISOString().slice(0, 10);
$('#pMahalle').innerHTML = '<option value="">Seçiniz</option>' + NEIGHBORHOODS.map((n) => `<option>${esc(n)}</option>`).join('');
$('#pCinsiyet').innerHTML = options(GENDERS); $('#cCinsiyet').innerHTML = options(GENDERS);
$('#pEgitim').innerHTML = options(EDUCATION); $('#cEgitim').innerHTML = options(EDUCATION);
$('#pDogum').max = today; $('#cDogum').max = today;

/* ---------- PROFİL ---------- */
function fillProfile(p) {
  $('#pAd').value = p?.first_name || '';
  $('#pSoyad').value = p?.last_name || '';
  $('#pTel').value = p?.phone || '';
  $('#pTc').value = p?.tc_no || '';
  $('#pTc').disabled = !!p?.tc_no;   // girildikten sonra değiştirilmez
  $('#pTc').title = p?.tc_no ? 'Değiştirmek için birimle görüşün.' : '';
  $('#pDogum').value = p?.birth_date || '';
  $('#pCinsiyet').value = p?.gender || '';
  $('#pEgitim').value = p?.education || '';
  $('#pMahalle').value = p?.neighborhood || '';
  const byPhone = isPhoneAccount(session?.user.email);
  $('#pEmail').value = byPhone ? 'Telefon numaranızla giriş yapıyorsunuz' : session?.user.email || '';
  $('#pTel').disabled = byPhone;   // telefonla açılan üyelikte numara giriş bilgisidir
  $('#pTel').title = byPhone ? 'Giriş numaranızı değiştirmek için birimle görüşün.' : '';
  const warn = $('#incomplete');
  if (p && !profileComplete(p)) {
    warn.innerHTML = '<b>Profilinizi tamamlayın.</b> Etkinliklere kayıt olabilmek için T.C. kimlik no, doğum tarihi, cinsiyet ve eğitim durumu bilgileriniz gereklidir.';
    warn.style.display = '';
  } else warn.style.display = 'none';
}
fillProfile(profile);

$('#profileForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#pErr'); err.classList.remove('show');
  const fail = (m) => { err.textContent = m; err.classList.add('show'); };
  const ad = $('#pAd').value.trim(), soyad = $('#pSoyad').value.trim(), tel = $('#pTel').value, bd = $('#pDogum').value;
  if (ad.length < 2 || soyad.length < 2) return fail('Ad ve soyadınızı girin.');
  if (!validPhone(tel)) return fail('Geçerli bir cep telefonu girin (05xx xxx xx xx).');
  const tc = $('#pTc').value.replace(/\D/g, '');
  if (!validTc(tc)) return fail('Geçerli bir T.C. kimlik numarası girin.');
  if (!bd) return fail('Doğum tarihinizi girin.');
  if (ageOn(bd) < 18) return fail('Üyelik yalnızca 18 yaş ve üzeri içindir.');
  if (!$('#pCinsiyet').value || !$('#pEgitim').value) return fail('Cinsiyet ve eğitim durumunu seçin.');
  const row = { first_name: ad, last_name: soyad, phone: normPhone(tel), ...(profile?.tc_no ? {} : { tc_no: tc }), birth_date: bd, gender: $('#pCinsiyet').value, education: $('#pEgitim').value, neighborhood: $('#pMahalle').value || null };
  const { error } = await sb.from('profiles').update(row).eq('id', session.user.id);
  if (error) return fail(errMsg(error));
  toast('Bilgileriniz kaydedildi.');
  fillProfile({ ...profile, ...row });
  initAccount();
});

/* ---------- ÇOCUKLARIM ---------- */
let children = [], editingChild = null;
async function loadChildren() {
  const { data, error } = await sb.from('dependents').select('*').order('birth_date', { ascending: false });
  if (error) { $('#childList').innerHTML = `<div class="empty">${esc(errMsg(error))}</div>`; return; }
  children = data;
  $('#childList').innerHTML = children.length ? children.map((c) => `
    <div class="reg-item">
      <div><h4>${esc(c.first_name)} ${esc(c.last_name)}</h4>
        <div class="meta">${ageOn(c.birth_date)} yaş · ${fmtDate(c.birth_date)} · ${GENDERS[c.gender]} · ${EDUCATION[c.education]}</div></div>
      <div style="display:flex;gap:6px"><button class="btn sm ghost" data-cedit="${c.id}">Düzenle</button><button class="btn sm danger" data-cdel="${c.id}">Sil</button></div>
    </div>`).join('') : '<div class="empty">Henüz çocuk eklemediniz.</div>';
}
function openChild(c = null) {
  editingChild = c;
  $('#cAd').value = c?.first_name || ''; $('#cSoyad').value = c?.last_name || (profile?.last_name || '');
  $('#cDogum').value = c?.birth_date || ''; $('#cCinsiyet').value = c?.gender || ''; $('#cEgitim').value = c?.education || '';
  $('#cErr').classList.remove('show');
  $('#childForm').style.display = ''; $('#addChild').style.display = 'none'; $('#cAd').focus();
}
function closeChild() { $('#childForm').style.display = 'none'; $('#addChild').style.display = ''; editingChild = null; }
$('#addChild').addEventListener('click', () => openChild());
$('#cCancel').addEventListener('click', closeChild);
$('#childList').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.cedit) openChild(children.find((c) => c.id === +b.dataset.cedit));
  if (b.dataset.cdel) {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Kayıtları da silinir, emin misiniz?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Sil'; }, 5000); return; }
    const { error } = await sb.from('dependents').delete().eq('id', +b.dataset.cdel);
    if (error) return toast(errMsg(error), 'err');
    toast('Çocuk bilgisi silindi.'); loadChildren(); loadRegs();
  }
});
$('#childForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fail = (m) => { const x = $('#cErr'); x.textContent = m; x.classList.add('show'); };
  const row = { first_name: $('#cAd').value.trim(), last_name: $('#cSoyad').value.trim(), birth_date: $('#cDogum').value, gender: $('#cCinsiyet').value, education: $('#cEgitim').value };
  if (row.first_name.length < 2 || row.last_name.length < 2) return fail('Ad ve soyadı girin.');
  if (!row.birth_date) return fail('Doğum tarihini girin.');
  if (row.birth_date > today) return fail('Doğum tarihi gelecekte olamaz.');
  if (ageOn(row.birth_date) >= 18) return fail('Yalnızca 18 yaşından küçük çocuklar eklenebilir. 18 yaşını doldurmuş kişiler kendi hesaplarını açmalıdır.');
  if (!row.gender || !row.education) return fail('Cinsiyet ve eğitim durumunu seçin.');
  const { error } = editingChild
    ? await sb.from('dependents').update(row).eq('id', editingChild.id)
    : await sb.from('dependents').insert({ ...row, parent_id: session.user.id });
  if (error) return fail(errMsg(error));
  toast(editingChild ? 'Bilgiler güncellendi.' : 'Çocuk eklendi.');
  closeChild(); loadChildren();
});

/* ---------- KURALLAR VE DEVAM DURUMU ---------- */
let rules = { absence_limit: 3, free_cancel_hours: 24, strike_expiry_days: 180 };
const fmtWhen = (iso) => new Date(iso).toLocaleString('tr-TR', { day: 'numeric', month: 'long', weekday: 'short', hour: '2-digit', minute: '2-digit' });
function sessInfo(w) {
  const list = w?.sessions || []; if (!list.length) return '';
  const next = list.find((x) => new Date(x.starts_at) > new Date());
  return `<div class="meta">${list.length > 1 ? `${list.length} seans` : 'Tek seans'}${next ? ` · Sonraki: ${fmtWhen(next.starts_at)}` : ' · Tamamlandı'}</div>`;
}
function lateCancel(r) {
  const list = r.workshops?.sessions || [];
  if (list.length !== 1) return false;
  const ms = new Date(list[0].starts_at) - new Date();
  return ms > 0 && ms < rules.free_cancel_hours * 3600e3;
}
async function loadPenalties() {
  const [{ data: rl }, { data: pens }, { data: st }] = await Promise.all([
    sb.from('rules').select('*').maybeSingle(),
    sb.rpc('my_penalties'),
    sb.from('strikes').select('id,dependent_id,kind,points,created_at,expires_at,excused,workshop_title').order('created_at', { ascending: false }),
  ]);
  if (rl) rules = rl;
  document.querySelectorAll('.rule-exp').forEach((x) => (x.textContent = rules.strike_expiry_days));
  const nameOf = (dep) => dep == null ? 'Kendim' : (() => { const c = children.find((x) => x.id === dep); return c ? `${c.first_name} ${c.last_name}` : 'Çocuğum'; })();
  const rows = (pens || []).filter((x) => x.points > 0 || x.ban_until);
  const recent = (st || []).filter((x) => !x.excused && new Date(x.expires_at) > new Date());
  $('#penList').innerHTML = (rows.length ? rows.map((x) => `
    <div class="pen-box ${x.ban_until ? 'ban' : ''}">
      <div><b>${esc(nameOf(x.dependent_id))}</b><div class="meta">${x.points} uyarı puanı</div></div>
      ${x.ban_until ? `<span class="status iptal" style="background:#fee2e2;color:#991b1b">${fmtDate(x.ban_until)} tarihine kadar yeni kayıt yapamaz</span>` : '<span class="status yedek">Uyarı</span>'}
    </div>`).join('') : '<div class="empty" style="padding:16px">Uyarı puanınız yok. Teşekkürler! 👏</div>') +
    (recent.length ? `<details style="margin-top:8px"><summary class="muted" style="cursor:pointer">Puan geçmişi (${recent.length})</summary>${recent.map((x) => `
      <div class="meta" style="margin-top:6px">${fmtDate(x.created_at)} · ${esc(nameOf(x.dependent_id))} · ${esc(x.workshop_title || '')} · ${x.kind === 'gelmedi' ? 'Habersiz gelmedi' : 'Son saatte iptal'} · <b>${x.points} puan</b> (silinme: ${fmtDate(x.expires_at)})</div>`).join('')}</details>` : '');
}

/* ---------- KAYITLARIM ---------- */
let myRegs = [];
const placeOf = (w) => w ? (w.venues ? w.venues.name + (w.rooms ? ' · ' + w.rooms.name : '') : (w.place || '')) : '';
async function loadRegs() {
  const { data, error } = await sb.from('registrations')
    .select('id,status,created_at,note,dependent_id,ticket_code,cancel_reason,workshop_id,dependents(first_name,last_name),workshops(title,term_label,place,schedule,start_date,venues(name,address),rooms(name),sessions(starts_at,ends_at))')
    .order('created_at', { ascending: false });
  const box = $('#regList');
  if (error) { box.innerHTML = `<div class="empty">Kayıtlar yüklenemedi: ${esc(errMsg(error))}</div>`; return; }
  if (!data.length) { box.innerHTML = '<div class="empty">Henüz bir kaydınız yok.<br><br><a class="btn" href="index.html#etkinlikler">Etkinliklere Göz At</a></div>'; return; }
  myRegs = data;
  const { data: abs } = await sb.from('absences').select('registration_id,excused');
  const absOf = (id) => (abs || []).filter((a) => a.registration_id === id && !a.excused).length;
  data.forEach((r) => (r.workshops?.sessions || []).sort((a, b) => a.starts_at.localeCompare(b.starts_at)));
  box.innerHTML = data.map((r) => `
    <div class="reg-item">
      <div>
        <h4>${esc(r.workshops?.title || 'Etkinlik')}</h4>
        ${r.workshops?.term_label ? `<span class="term-chip">${esc(r.workshops.term_label)}</span>` : ''}
        <div class="meta"><b>Katılımcı:</b>&nbsp;${r.dependents ? `${esc(r.dependents.first_name)} ${esc(r.dependents.last_name)} (çocuğum)` : 'Kendim'}</div>
        <div class="meta">${esc(placeOf(r.workshops))} · ${esc(r.workshops?.schedule || '')}</div>
        ${sessInfo(r.workshops)}
        ${r.status === 'kayitli' && (r.workshops?.sessions?.length || 0) > 1 ? `<div class="meta">Devamsızlık: <b style="color:${absOf(r.id) ? '#b42318' : 'inherit'}">&nbsp;${absOf(r.id)} / ${rules.absence_limit}</b></div>` : ''}
        <div style="margin-top:8px"><span class="status ${r.status}">${r.cancel_reason === 'devamsizlik' ? 'Devamsızlık nedeniyle iptal edildi' : STATUS[r.status]}</span></div>
      </div>
      <div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end">
        ${r.status === 'kayitli' ? `<button class="btn sm" data-ticket="${r.id}">Bileti Göster</button>` : ''}
        ${r.status === 'yedek' ? '<span class="muted" style="font-size:11px;text-align:right">Asıl listeye geçince<br>biletiniz açılır</span>' : ''}
        ${r.status !== 'iptal' ? `<button class="btn sm danger" data-cancel="${r.id}">İptal Et</button>` : ''}
      </div>
    </div>`).join('');
}
$('#regList').addEventListener('click', async (e) => {
  const t = e.target.closest('[data-ticket]');
  if (t) return showTicket(myRegs.find((r) => r.id === +t.dataset.ticket));
  const b = e.target.closest('[data-cancel]'); if (!b) return;
  const reg = myRegs.find((r) => r.id === +b.dataset.cancel);
  if (b.dataset.sure !== '1' && reg?.status === 'kayitli' && lateCancel(reg)) {
    toast(`Etkinliğe ${rules.free_cancel_hours} saatten az kaldı. İlk geç iptaliniz cezasızdır; sonrakiler uyarı puanı sayılır.`, 'err');
  }
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Emin misiniz?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'İptal Et'; }, 4000); return; }
  b.disabled = true;
  const { error } = await sb.rpc('cancel_registration', { p_id: Number(b.dataset.cancel) });
  if (error) { toast(errMsg(error), 'err'); b.disabled = false; return; }
  toast('Kayıt iptal edildi.');
  loadRegs();
});

/* ---------- QR BİLET ---------- */
const tov = $('#ticketModal');
async function showTicket(r) {
  const w = r.workshops || {};
  $('#tWho').textContent = r.dependents ? `${r.dependents.first_name} ${r.dependents.last_name}` : `${profile.first_name} ${profile.last_name}`;
  $('#tEvent').textContent = (w.title || '') + (w.term_label ? ' — ' + w.term_label : '');
  $('#tPlace').textContent = [placeOf(w), w.venues?.address].filter(Boolean).join(' — ');
  $('#tWhen').textContent = [w.schedule, w.start_date ? 'Başlangıç: ' + fmtDate(w.start_date) : ''].filter(Boolean).join(' · ');
  $('#tCode').textContent = fmtTicket(r.ticket_code);
  const ss = w.sessions || [];
  $('#tSess').style.display = ss.length > 1 ? '' : 'none';
  $('#tSess').innerHTML = ss.map((x, i) => `<div class="sess ${new Date(x.starts_at) < new Date() ? 'past' : ''}"><span>${i + 1}.</span><b>${new Date(x.starts_at).toLocaleDateString('tr-TR', { day: '2-digit', month: 'short', weekday: 'short' })}</b><span>${new Date(x.starts_at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}</span></div>`).join('');
  if (ss.length === 1) $('#tWhen').textContent = fmtWhen(ss[0].starts_at);
  $('#tQr').removeAttribute('src'); $('#tQr').alt = 'QR kod yükleniyor…';
  tov.classList.add('open'); document.body.style.overflow = 'hidden';
  try { $('#tQr').src = await qrDataUrl(r.ticket_code, 520); $('#tQr').alt = 'Bilet QR kodu ' + fmtTicket(r.ticket_code); }
  catch { $('#tQr').alt = 'QR kod oluşturulamadı; görevliye bilet kodunu söyleyin.'; }
}
const closeTicket = () => { tov.classList.remove('open'); document.body.style.overflow = ''; };
tov.addEventListener('click', (e) => { if (e.target === tov || e.target.closest('[data-close]')) closeTicket(); });
document.addEventListener('keydown', (e) => e.key === 'Escape' && closeTicket());
$('#tPrint').addEventListener('click', () => window.print());

if (session) { loadChildren().then(loadPenalties).then(loadRegs); if (location.hash === '#cocuklarim') $('#cocuklarim').scrollIntoView(); }

/* ---------- MÜZİK STÜDYOSU RANDEVULARI ---------- */
const ST_STATUS = {
  bekliyor: ['Onay bekliyor', 'yedek'], onaylandi: ['Onaylandı', 'kayitli'], reddedildi: ['Reddedildi', 'iptal'],
  iptal: ['İptal edildi', 'iptal'], geldi: ['Kullanıldı', 'kayitli'], gelmedi: ['Gelinmedi', 'iptal'],
};
async function loadStudio() {
  const box = $('#stList'); if (!box) return;
  const { data } = await sb.from('studio_bookings').select('id,service_name,starts_at,ends_at,people,price,status,admin_note')
    .eq('user_id', session.user.id).order('starts_at', { ascending: false }).limit(20);
  const tz = { timeZone: 'Europe/Istanbul' };
  const t = (d) => new Date(d).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', ...tz });
  box.innerHTML = (data || []).length ? data.map((b) => {
    const [label, cls] = ST_STATUS[b.status] || [b.status, ''];
    const can = ['bekliyor', 'onaylandi'].includes(b.status) && Date.parse(b.starts_at) > Date.now();
    return `<div class="mine-row"><div><b>${esc(b.service_name)}</b> <span class="status ${cls}">${label}</span>
      <div class="muted" style="font-size:12px">${new Date(b.starts_at).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long', ...tz })} · ${t(b.starts_at)}–${t(b.ends_at)} · ${b.people} kişi</div>
      ${b.admin_note ? `<div class="muted" style="font-size:12px">Not: ${esc(b.admin_note)}</div>` : ''}</div>
      ${can ? `<button class="btn sm ghost" data-stcancel="${b.id}">İptal et</button>` : ''}</div>`;
  }).join('') : '<span class="muted">Henüz stüdyo randevunuz yok.</span>';
}
$('#stList')?.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-stcancel]'); if (!b) return;
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Emin misiniz?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'İptal et'; }, 4000); return; }
  b.disabled = true;
  const { error } = await sb.rpc('cancel_studio_booking', { p_id: +b.dataset.stcancel });
  if (error) { toast(errMsg(error), 'err'); b.disabled = false; return; }
  toast('Stüdyo randevunuz iptal edildi.'); loadStudio();
});
loadStudio();

/* ---------- SALON TAHSİS BAŞVURULARI ---------- */
const HS_STATUS = { alindi: ['Başvuru alındı', 'yedek'], inceleniyor: ['İnceleniyor', 'yedek'], ek_bilgi: ['Ek bilgi istendi', 'warn'],
  onaylandi: ['Onaylandı', 'kayitli'], reddedildi: ['Reddedildi', 'iptal'], iptal: ['İptal edildi', 'iptal'] };
(async () => {
  const box = $('#hsList'); if (!box) return;
  const { data } = await sb.rpc('my_hall_applications');
  const tz = { timeZone: 'Europe/Istanbul' };
  box.innerHTML = (data || []).length ? data.slice(0, 10).map((a) => {
    const [label, cls] = HS_STATUS[a.status] || [a.status, ''];
    return `<div class="mine-row"><div><b>${esc(a.event_title)}</b> <span class="status ${cls}">${label}</span>
      <div class="muted" style="font-size:12px">${esc(a.app_no)} · ${esc(a.room_name)} — ${esc(a.venue_name)} · ${new Date(a.starts_at).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', ...tz })}</div>
      ${a.status === 'ek_bilgi' ? '<div style="font-size:12px;color:#c2410c">Ek bilgi istendi — yanıtlamak için “ayrıntılar”a gidin.</div>' : ''}</div></div>`;
  }).join('') : '<span class="muted">Henüz salon tahsis başvurunuz yok.</span>';
})();

/* ---------- SANATÇI BAŞVURULARI ---------- */
const SA_STATUS = { alindi: ['Başvuru alındı', 'yedek'], inceleniyor: ['İnceleniyor', 'yedek'], ek_bilgi: ['Ek bilgi istendi', 'warn'],
  havuzda: ['Sanatçı havuzunda', 'kayitli'], secildi: ['Etkinlik için seçildi', 'kayitli'], reddedildi: ['Olumsuz', 'iptal'], geri_cekildi: ['Geri çekildi', 'iptal'] };
(async () => {
  const box = $('#saList'); if (!box) return;
  const { data } = await sb.rpc('my_artist_applications');
  if (!(data || []).length) { $('#sanatciBox').style.display = 'none'; return; }
  box.innerHTML = data.slice(0, 10).map((a) => {
    const [label, cls] = SA_STATUS[a.status] || [a.status, ''];
    return `<div class="mine-row"><div><b>${esc(a.artist_name)}</b> <span class="status ${cls}">${label}</span>
      <div class="muted" style="font-size:12px">${esc(a.app_no)} · ${esc(a.discipline === 'Diğer' && a.discipline_other ? a.discipline_other : a.discipline)}${a.status === 'secildi' && a.selected_for ? ' · ' + esc(a.selected_for) : ''}</div>
      ${a.status === 'ek_bilgi' ? '<div style="font-size:12px;color:#c2410c">Ek bilgi istendi — yanıtlamak için “ayrıntılar”a gidin.</div>' : ''}</div></div>`;
  }).join('');
})();
