import { sb, $, esc, errMsg, toast, mountChrome, initAccount, NEIGHBORHOODS, normPhone, validPhone, STATUS, fmtDate,
  GENDERS, EDUCATION, options, ageOn, profileComplete, fmtTicket, qrDataUrl } from './lib.js?v=6';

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
  $('#pDogum').value = p?.birth_date || '';
  $('#pCinsiyet').value = p?.gender || '';
  $('#pEgitim').value = p?.education || '';
  $('#pMahalle').value = p?.neighborhood || '';
  $('#pEmail').value = session?.user.email || '';
  const warn = $('#incomplete');
  if (p && !profileComplete(p)) {
    warn.innerHTML = '<b>Profilinizi tamamlayın.</b> Etkinliklere kayıt olabilmek için doğum tarihi, cinsiyet ve eğitim durumu bilgileriniz gereklidir.';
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
  if (!bd) return fail('Doğum tarihinizi girin.');
  if (ageOn(bd) < 18) return fail('Üyelik yalnızca 18 yaş ve üzeri içindir.');
  if (!$('#pCinsiyet').value || !$('#pEgitim').value) return fail('Cinsiyet ve eğitim durumunu seçin.');
  const row = { first_name: ad, last_name: soyad, phone: normPhone(tel), birth_date: bd, gender: $('#pCinsiyet').value, education: $('#pEgitim').value, neighborhood: $('#pMahalle').value || null };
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

/* ---------- KAYITLARIM ---------- */
let myRegs = [];
const placeOf = (w) => w ? (w.venues ? w.venues.name + (w.rooms ? ' · ' + w.rooms.name : '') : (w.place || '')) : '';
async function loadRegs() {
  const { data, error } = await sb.from('registrations')
    .select('id,status,created_at,note,dependent_id,ticket_code,dependents(first_name,last_name),workshops(title,place,schedule,start_date,venues(name,address),rooms(name))')
    .order('created_at', { ascending: false });
  const box = $('#regList');
  if (error) { box.innerHTML = `<div class="empty">Kayıtlar yüklenemedi: ${esc(errMsg(error))}</div>`; return; }
  if (!data.length) { box.innerHTML = '<div class="empty">Henüz bir kaydınız yok.<br><br><a class="btn" href="index.html#etkinlikler">Etkinliklere Göz At</a></div>'; return; }
  myRegs = data;
  box.innerHTML = data.map((r) => `
    <div class="reg-item">
      <div>
        <h4>${esc(r.workshops?.title || 'Etkinlik')}</h4>
        <div class="meta"><b>Katılımcı:</b>&nbsp;${r.dependents ? `${esc(r.dependents.first_name)} ${esc(r.dependents.last_name)} (çocuğum)` : 'Kendim'}</div>
        <div class="meta">${esc(placeOf(r.workshops))} · ${esc(r.workshops?.schedule || '')}</div>
        ${r.workshops?.start_date ? `<div class="meta">Başlangıç: ${fmtDate(r.workshops.start_date)}</div>` : ''}
        <div style="margin-top:8px"><span class="status ${r.status}">${STATUS[r.status]}</span></div>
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
  $('#tEvent').textContent = w.title || '';
  $('#tPlace').textContent = [placeOf(w), w.venues?.address].filter(Boolean).join(' — ');
  $('#tWhen').textContent = [w.schedule, w.start_date ? 'Başlangıç: ' + fmtDate(w.start_date) : ''].filter(Boolean).join(' · ');
  $('#tCode').textContent = fmtTicket(r.ticket_code);
  $('#tQr').removeAttribute('src'); $('#tQr').alt = 'QR kod yükleniyor…';
  tov.classList.add('open'); document.body.style.overflow = 'hidden';
  try { $('#tQr').src = await qrDataUrl(r.ticket_code, 520); $('#tQr').alt = 'Bilet QR kodu ' + fmtTicket(r.ticket_code); }
  catch { $('#tQr').alt = 'QR kod oluşturulamadı; görevliye bilet kodunu söyleyin.'; }
}
const closeTicket = () => { tov.classList.remove('open'); document.body.style.overflow = ''; };
tov.addEventListener('click', (e) => { if (e.target === tov || e.target.closest('[data-close]')) closeTicket(); });
document.addEventListener('keydown', (e) => e.key === 'Escape' && closeTicket());
$('#tPrint').addEventListener('click', () => window.print());

if (session) { loadChildren(); loadRegs(); if (location.hash === '#cocuklarim') $('#cocuklarim').scrollIntoView(); }
