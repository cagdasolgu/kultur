import { sb, $, esc, errMsg, toast, mountChrome, initAccount, NEIGHBORHOODS, normPhone, validPhone, STATUS, fmtDate } from './lib.js';

mountChrome('hesap');
const { session, profile } = await initAccount();
if (!session) location.replace('giris.html?next=hesabim.html');

$('#pMahalle').innerHTML = '<option value="">Seçiniz</option>' + NEIGHBORHOODS.map((n) => `<option>${esc(n)}</option>`).join('');

function fillProfile(p) {
  $('#pAd').value = p?.first_name || '';
  $('#pSoyad').value = p?.last_name || '';
  $('#pTel').value = p?.phone || '';
  $('#pDogum').value = p?.birth_year || '';
  $('#pMahalle').value = p?.neighborhood || '';
  $('#pEmail').value = session?.user.email || '';
}
fillProfile(profile);
if (profile && (!profile.first_name || !/^05\d{9}$/.test(profile.phone))) {
  toast('Kayıt olabilmek için profil bilgilerinizi tamamlayın.', 'err');
}

$('#profileForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#pErr'); err.classList.remove('show');
  const fail = (m) => { err.textContent = m; err.classList.add('show'); };
  const ad = $('#pAd').value.trim(), soyad = $('#pSoyad').value.trim(), tel = $('#pTel').value, by = $('#pDogum').value;
  if (ad.length < 2 || soyad.length < 2) return fail('Ad ve soyadınızı girin.');
  if (!validPhone(tel)) return fail('Geçerli bir cep telefonu girin (05xx xxx xx xx).');
  if (by && (+by < 1920 || +by > 2025)) return fail('Doğum yılı geçersiz.');
  const { error } = await sb.from('profiles').update({
    first_name: ad, last_name: soyad, phone: normPhone(tel),
    birth_year: by ? +by : null, neighborhood: $('#pMahalle').value || null,
  }).eq('id', session.user.id);
  if (error) return fail(errMsg(error));
  toast('Bilgileriniz kaydedildi.');
  initAccount();
});

async function loadRegs() {
  const { data, error } = await sb.from('registrations')
    .select('id,status,created_at,note,workshops(title,place,schedule,start_date)')
    .order('created_at', { ascending: false });
  const box = $('#regList');
  if (error) { box.innerHTML = `<div class="empty">Kayıtlar yüklenemedi: ${esc(errMsg(error))}</div>`; return; }
  if (!data.length) { box.innerHTML = '<div class="empty">Henüz bir kaydınız yok.<br><br><a class="btn" href="index.html#atolyeler">Atölyelere Göz At</a></div>'; return; }
  box.innerHTML = data.map((r) => `
    <div class="reg-item">
      <div>
        <h4>${esc(r.workshops?.title || 'Atölye')}</h4>
        <div class="meta">${esc(r.workshops?.place || '')} · ${esc(r.workshops?.schedule || '')}</div>
        ${r.workshops?.start_date ? `<div class="meta">Başlangıç: ${fmtDate(r.workshops.start_date)}</div>` : ''}
        <div style="margin-top:8px"><span class="status ${r.status}">${STATUS[r.status]}</span></div>
      </div>
      ${r.status !== 'iptal' ? `<button class="btn sm danger" data-cancel="${r.id}">İptal Et</button>` : ''}
    </div>`).join('');
}
$('#regList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-cancel]'); if (!b) return;
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Emin misiniz?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'İptal Et'; }, 4000); return; }
  b.disabled = true;
  const { error } = await sb.rpc('cancel_registration', { p_id: Number(b.dataset.cancel) });
  if (error) { toast(errMsg(error), 'err'); b.disabled = false; return; }
  toast('Kaydınız iptal edildi.');
  loadRegs();
});
if (session) loadRegs();
