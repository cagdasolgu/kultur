// Sanatçı başvurusu: tanıtım ve program formu, bağlantılar, belgeler, başvuru takibi
import { sb, esc, $, errMsg, toast, mountChrome, initAccount } from './lib.js?v=101';

mountChrome('sanatci');
const TZ = 'Europe/Istanbul';
const STATUS = {
  alindi: ['Başvuru alındı', 'yedek'], inceleniyor: ['İnceleniyor', 'yedek'], ek_bilgi: ['Ek bilgi istendi', 'warn'],
  havuzda: ['Sanatçı havuzunda', 'kayitli'], secildi: ['Etkinlik için seçildi', 'kayitli'], reddedildi: ['Olumsuz', 'iptal'],
  geri_cekildi: ['Geri çekildi', 'iptal'], yanit: ['Ek bilgi gönderildi', 'yedek'],
};
const AUD = ['Çocuk', 'Genç', 'Yetişkin', 'Tüm yaşlar'], SPACES = ['Kapalı salon', 'Açık hava'];
const MAX_FILE = 15 * 1024 * 1024, FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];
let acc = { session: null, profile: null }, st = null;

async function load() {
  const [s, a] = await Promise.all([sb.from('artist_settings').select('*').eq('id', 1).maybeSingle(), initAccount()]);
  if (s.error || !s.data) { $('#formBox').innerHTML = `<div class="empty">Yüklenemedi: ${esc(errMsg(s.error))}</div>`; return; }
  st = s.data; acc = a;
  $('#saInfo').textContent = st.info || '';
  $('#saClosed').style.display = st.is_open ? 'none' : '';
  renderForm(); loadMine();
}

const checks = (name, list) => `<div class="sa-checks">${list.map((t, i) => `<label class="sa-chip"><input type="checkbox" name="${name}" value="${esc(t)}" id="${name}${i}"><span>${esc(t)}</span></label>`).join('')}</div>`;
function renderForm() {
  if (!st.is_open) { $('#formBox').style.display = 'none'; return; }
  if (!acc.session) {
    $('#formBox').innerHTML = `<div class="sa-login"><h3>Başvuru için giriş yapın</h3>
      <p class="muted">Başvurunuzun durumunu takip edebilmeniz ve size dönüş yapabilmemiz için üye girişi gerekir.</p>
      <div class="actions"><a class="btn lg ghost" href="giris.html?tab=signup&next=sanatci.html">Üye Ol</a><a class="btn lg" href="giris.html?next=sanatci.html">Giriş Yap</a></div></div>`;
    return;
  }
  const p = acc.profile || {};
  $('#formBox').innerHTML = `<form id="aForm" novalidate>
    <h3 class="sa-h">Başvuru formu</h3>
    <h4 class="f-sec">Başvuran</h4>
    <div class="seg" id="aType"><button type="button" class="on" data-v="solo">Solo sanatçı</button><button type="button" data-v="grup">Grup / Topluluk</button><button type="button" data-v="kurum">Kurum / Dernek</button></div>
    <div class="row">
      <div><label for="fArtist">Sanatçı / sahne / grup adı *</label><input id="fArtist" maxlength="120"></div>
      <div id="memBox" style="display:none"><label for="fMembers">Kişi sayısı *</label><input id="fMembers" type="number" min="2" max="500" value="2"></div>
    </div>
    <div class="row">
      <div><label for="fName">Yetkili kişinin adı soyadı *</label><input id="fName" maxlength="100" value="${esc([p.first_name, p.last_name].filter(Boolean).join(' '))}"></div>
      <div><label for="fPhone">Telefon *</label><input id="fPhone" inputmode="tel" placeholder="05xx xxx xx xx" value="${esc(p.phone || '')}"></div>
    </div>
    <div class="row">
      <div><label for="fMail">E-posta * <span class="muted" style="font-weight:400">(dönüşler bu adrese yapılır)</span></label><input id="fMail" type="email" value="${esc(acc.session.user.email || '')}"></div>
      <div><label for="fCity">Şehir</label><input id="fCity" maxlength="60" placeholder="Örn. Bursa"></div>
    </div>

    <h4 class="f-sec">Sanat alanı ve tanıtım</h4>
    <div class="row">
      <div><label for="fDisc">Sanat alanı *</label><select id="fDisc"><option value="">Seçiniz</option>${st.disciplines.map((d) => `<option>${esc(d)}</option>`).join('')}</select></div>
      <div id="otherBox" style="display:none"><label for="fOther">Alan (diğer) *</label><input id="fOther" maxlength="80"></div>
    </div>
    <label for="fBio">Kendinizi tanıtın *</label>
    <textarea id="fBio" rows="4" maxlength="3000" placeholder="Sanatsal geçmişiniz, eğitiminiz, daha önce yer aldığınız etkinlikler, ödüller…"></textarea>
    <div class="sa-count" data-for="fBio"></div>
    <label>Bağlantılar <span class="muted" style="font-weight:400">(video, sosyal medya, web sitesi · en fazla 6)</span></label>
    <div id="links"><input class="sa-link" type="url" placeholder="https://www.youtube.com/…"><input class="sa-link" type="url" placeholder="https://www.instagram.com/…"></div>
    <button type="button" class="linkbtn" id="addLink" style="margin-top:6px">+ Bağlantı ekle</button>

    <h4 class="f-sec">Önerdiğiniz etkinlik</h4>
    <label for="fProgram">Etkinlik / program önerisi *</label>
    <textarea id="fProgram" rows="4" maxlength="3000" placeholder="Önerdiğiniz gösteri, konser ya da etkinliğin içeriği, repertuvar, akış…"></textarea>
    <div class="sa-count" data-for="fProgram"></div>
    <div class="row">
      <div><label for="fDur">Süre (dakika) *</label><input id="fDur" type="number" min="5" max="600" placeholder="Örn. 60"></div>
      <div><label>Mekân</label>${checks('space', SPACES)}</div>
    </div>
    <label>İzleyici kitlesi</label>${checks('aud', AUD)}
    <label>Hangi etkinliklerde yer almak istersiniz?</label>${checks('occ', st.occasions)}
    <label for="fTech">Teknik ihtiyaçlar</label>
    <textarea id="fTech" rows="2" maxlength="2000" placeholder="Ses sistemi, mikrofon sayısı, sahne ölçüsü, ışık, elektrik vb. (teknik rider varsa belge olarak ekleyebilirsiniz)"></textarea>

    <h4 class="f-sec">Ücret beklentisi</h4>
    <div class="seg" id="aFee"><button type="button" data-v="ucretsiz">Ücretsiz katılabilirim</button><button type="button" data-v="ucretli">Ücretli</button><button type="button" data-v="gorusulur">Görüşülebilir</button></div>
    <div id="feeBox" style="display:none;max-width:260px"><label for="fFee">Tahmini ücret (₺)</label><input id="fFee" type="number" min="0" step="100"></div>

    <h4 class="f-sec">Belgeler</h4>
    <label for="fFiles">Portfolyo, teknik rider, fotoğraf <span class="muted" style="font-weight:400">(isteğe bağlı · en fazla 8 dosya · PDF, JPG, PNG · her biri en çok 15 MB)</span></label>
    <input id="fFiles" type="file" multiple accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png">

    <label class="check consent"><input type="checkbox" id="fAccept">
      <span><a href="${esc(st.kvkk_url || 'kvkk.html')}" target="_blank" rel="noopener">KVKK aydınlatma metnini</a> okudum, kabul ediyorum. Verdiğim bilgilerin doğru olduğunu ve paylaştığım içeriklerin kullanım hakkına sahip olduğumu beyan ederim.</span></label>
    <p class="err" id="fErr"></p>
    <div class="actions"><button class="btn lg" type="submit" id="fSend">Başvuruyu Gönder</button></div>
  </form>`;
  let type = 'solo', fee = null;
  $('#aType').addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; type = b.dataset.v;
    $('#aType').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); $('#memBox').style.display = type === 'solo' ? 'none' : ''; });
  $('#aFee').addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; fee = b.dataset.v;
    $('#aFee').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); $('#feeBox').style.display = fee === 'ucretli' ? '' : 'none'; });
  $('#fDisc').addEventListener('change', () => { $('#otherBox').style.display = $('#fDisc').value === 'Diğer' ? '' : 'none'; });
  $('#addLink').addEventListener('click', () => {
    const n = document.querySelectorAll('.sa-link').length; if (n >= 6) return;
    $('#links').insertAdjacentHTML('beforeend', '<input class="sa-link" type="url" placeholder="https://…">');
    if (n + 1 >= 6) $('#addLink').style.display = 'none';
  });
  const counter = () => document.querySelectorAll('.sa-count').forEach((c) => { const n = $('#' + c.dataset.for).value.trim().length; c.textContent = n < 30 ? `En az 30 karakter (${n})` : `${n} / 3000`; c.classList.toggle('ok', n >= 30); });
  $('#aForm').addEventListener('input', counter); counter();
  $('#aForm').addEventListener('submit', (e) => { e.preventDefault(); submit(type, fee); });
}

function checkFiles(files, max) {
  if (files.length > max) return `En fazla ${max} dosya yükleyebilirsiniz.`;
  for (const f of files) {
    if (!FILE_TYPES.includes(f.type)) return `“${f.name}” desteklenmeyen bir dosya türü (PDF, JPG, PNG).`;
    if (f.size > MAX_FILE) return `“${f.name}” 15 MB'tan büyük.`;
  }
  return '';
}
async function uploadFiles(list) {
  const out = [];
  for (const f of list) {
    const safe = f.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_').slice(-80);
    const path = `${acc.session.user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${safe}`;
    const { error } = await sb.storage.from('sanatci').upload(path, f, { contentType: f.type, upsert: false });
    if (error) throw error;
    out.push({ path, name: f.name, size: f.size });
  }
  return out;
}
const vals = (name) => [...document.querySelectorAll(`input[name=${name}]:checked`)].map((i) => i.value);

async function submit(type, fee) {
  const err = (m) => { const x = $('#fErr'); x.textContent = m; x.classList.toggle('show', !!m); if (m) x.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
  const v = (id) => $(id).value.trim();
  const phone = v('#fPhone').replace(/\D/g, '').replace(/^90/, '').replace(/^(?!0)/, '0');
  const links = [...document.querySelectorAll('.sa-link')].map((i) => i.value.trim()).filter(Boolean).map((u) => (/^https?:\/\//i.test(u) ? u : `https://${u}`));
  if (v('#fArtist').length < 2) return err('Sanatçı / grup adını yazın.');
  const members = type === 'solo' ? 1 : +v('#fMembers');
  if (type !== 'solo' && !(members >= 2)) return err('Grup için kişi sayısını yazın.');
  if (v('#fName').length < 3) return err('Yetkili kişinin adını soyadını yazın.');
  if (!/^05\d{9}$/.test(phone)) return err('Geçerli bir cep telefonu yazın (05xx xxx xx xx).');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v('#fMail'))) return err('Geçerli bir e-posta adresi yazın.');
  if (!v('#fDisc')) return err('Sanat alanını seçin.');
  if (v('#fDisc') === 'Diğer' && v('#fOther').length < 2) return err('Sanat alanını yazın.');
  if (v('#fBio').length < 30) return err('Tanıtım metni en az 30 karakter olmalı.');
  if (links.some((u) => !/^https?:\/\/[^\s]+\.[^\s]+$/.test(u))) return err('Bağlantılardan biri geçersiz görünüyor.');
  if (v('#fProgram').length < 30) return err('Etkinlik önerisi en az 30 karakter olmalı.');
  const dur = +v('#fDur'); if (!(dur >= 5 && dur <= 600)) return err('Etkinlik süresini dakika olarak yazın (5–600).');
  if (!fee) return err('Ücret beklentinizi seçin.');
  const files = [...$('#fFiles').files]; const fe = checkFiles(files, 8); if (fe) return err(fe);
  if (!$('#fAccept').checked) return err('Devam etmek için KVKK aydınlatma metnini onaylayın.');
  err('');
  const btn = $('#fSend'); btn.disabled = true; btn.textContent = files.length ? 'Belgeler yükleniyor…' : 'Gönderiliyor…';
  try {
    const uploaded = await uploadFiles(files);
    btn.textContent = 'Gönderiliyor…';
    const { data, error } = await sb.rpc('submit_artist_application', { p: {
      applicant_type: type, artist_name: v('#fArtist'), members, contact_name: v('#fName'), contact_phone: phone, contact_email: v('#fMail'), city: v('#fCity'),
      discipline: v('#fDisc'), discipline_other: v('#fDisc') === 'Diğer' ? v('#fOther') : '', bio: v('#fBio'), program: v('#fProgram'), duration_min: dur,
      audiences: vals('aud'), spaces: vals('space'), occasions: vals('occ'), tech_needs: v('#fTech'), fee_type: fee, fee_amount: fee === 'ucretli' ? v('#fFee') : '',
      links, files: uploaded, accept: true } });
    if (error) throw error;
    $('#formBox').innerHTML = `<div class="done-box"><div class="done-ic">✓</div>
      <h4>Başvurunuz alındı</h4><p>Başvuru numaranız: <b>${esc(data)}</b></p>
      <p class="muted">Başvurunuz incelendikten sonra <b>${esc(v('#fMail') || acc.session.user.email)}</b> adresine e-posta ile bilgi verilecektir. Durumu bu sayfadaki “Başvurularım” bölümünden ve Hesabım sayfasından izleyebilirsiniz.</p>
      <div class="actions" style="justify-content:center"><button class="btn lg ghost" id="newApp">Yeni başvuru yap</button></div></div>`;
    $('#newApp').addEventListener('click', renderForm);
    $('#formBox').scrollIntoView({ block: 'start', behavior: 'smooth' });
    loadMine();
  } catch (e) {
    btn.disabled = false; btn.textContent = 'Başvuruyu Gönder';
    err(errMsg(e));
  }
}

/* ---------- Başvurularım ---------- */
async function loadMine() {
  if (!acc.session) return;
  const { data } = await sb.rpc('my_artist_applications');
  const mine = data || [];
  $('#mineWrap').style.display = mine.length ? '' : 'none';
  $('#mineApps').innerHTML = mine.map((a) => {
    const [label, cls] = STATUS[a.status] || [a.status, ''];
    return `<article class="app-card">
      <div class="app-head"><div><span class="muted" style="font-size:12px">${esc(a.app_no)} · ${new Date(a.created_at).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: TZ })}</span>
        <h4>${esc(a.artist_name)}</h4><div class="muted" style="font-size:13px">${esc(a.discipline === 'Diğer' && a.discipline_other ? a.discipline_other : a.discipline)}</div></div>
        <span class="status ${cls}">${label}</span></div>
      ${a.status === 'secildi' && a.selected_for ? `<div class="info" style="margin-top:10px"><b>Seçildiğiniz etkinlik:</b> ${esc(a.selected_for)}</div>` : ''}
      ${a.status_note ? `<div class="info ${a.status === 'ek_bilgi' ? 'warn' : ''}" style="margin-top:10px"><b>Müdürlüğün açıklaması:</b> ${esc(a.status_note)}</div>` : ''}
      <ol class="hist">${a.history.map((h) => `<li><b>${(STATUS[h.status] || [h.status])[0]}</b> <span class="muted">${new Date(h.at).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short', timeZone: TZ })}</span>${h.note && h.status === 'yanit' ? `<div class="muted">${esc(h.note)}</div>` : ''}</li>`).join('')}</ol>
      ${a.status === 'ek_bilgi' ? `<form class="reply" data-reply="${a.id}">
        <label>Yanıtınız</label><textarea rows="2" maxlength="2000" placeholder="İstenen bilgiyi yazın"></textarea>
        <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png">
        <div style="display:flex;justify-content:flex-end;margin-top:8px"><button class="btn" type="submit">Ek bilgiyi gönder</button></div></form>` : ''}
      ${['alindi', 'inceleniyor', 'ek_bilgi', 'havuzda'].includes(a.status) ? `<div style="text-align:right;margin-top:8px"><button class="btn sm ghost" data-withdraw="${a.id}">Başvuruyu geri çek</button></div>` : ''}
    </article>`;
  }).join('');
}
$('#mineApps').addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-reply]'); if (!f) return;
  e.preventDefault();
  const files = [...f.querySelector('input[type=file]').files];
  const fe = checkFiles(files, 6); if (fe) return toast(fe, 'err');
  const btn = f.querySelector('button'); btn.disabled = true;
  try {
    const up = await uploadFiles(files);
    const { error } = await sb.rpc('reply_artist_application', { p_id: +f.dataset.reply, p_note: f.querySelector('textarea').value, p_files: up });
    if (error) throw error;
    toast('Ek bilginiz iletildi. Başvurunuz yeniden incelemeye alındı.'); loadMine();
  } catch (x) { toast(errMsg(x), 'err'); btn.disabled = false; }
});
$('#mineApps').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-withdraw]'); if (!b) return;
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Emin misiniz?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Başvuruyu geri çek'; }, 4000); return; }
  b.disabled = true;
  const { error } = await sb.rpc('withdraw_artist_application', { p_id: +b.dataset.withdraw });
  if (error) { toast(errMsg(error), 'err'); b.disabled = false; return; }
  toast('Başvurunuz geri çekildi.'); loadMine();
});

load();
