import { sb, $, esc, errMsg, toast, mountChrome, initAccount, NEIGHBORHOODS, normPhone, validPhone, phoneLogin, validTc, GENDERS, EDUCATION, options, ageOn } from './lib.js?v=101';

mountChrome();
initAccount();

const params = new URLSearchParams(location.search);
const next = params.get('next') || 'index.html';
const safeNext = /^[a-z0-9_-]+\.html(#[\w-]*)?$/i.test(next) ? next : 'index.html';

$('#sCinsiyet').innerHTML = options(GENDERS);
$('#sEgitim').innerHTML = options(EDUCATION);
$('#sDogum').max = new Date().toISOString().slice(0, 10);
$('#sMahalle').innerHTML = '<option value="">Seçiniz</option>' + NEIGHBORHOODS.map((n) => `<option>${esc(n)}</option>`).join('');

const forms = ['loginForm', 'signupForm', 'forgotForm', 'newPassForm'];
function show(id) {
  forms.forEach((f) => ($('#' + f).style.display = f === id ? '' : 'none'));
  $('#doneMsg').style.display = 'none';
  $('#tabs').style.display = id === 'loginForm' || id === 'signupForm' ? '' : 'none';
  document.querySelectorAll('#tabs button').forEach((b) =>
    b.classList.toggle('on', (b.dataset.t === 'login' && id === 'loginForm') || (b.dataset.t === 'signup' && id === 'signupForm')));
}
$('#tabs').addEventListener('click', (e) => { const t = e.target.dataset.t; if (t) show(t === 'login' ? 'loginForm' : 'signupForm'); });
$('#forgotBtn').addEventListener('click', () => { $('#fEmail').value = $('#lEmail').value; show('forgotForm'); });
document.querySelector('[data-back]').addEventListener('click', () => show('loginForm'));
if (params.get('tab') === 'signup') show('signupForm');

const fail = (id, msg) => { const e = $('#' + id); e.textContent = msg; e.classList.add('show'); };
const clear = (id) => $('#' + id).classList.remove('show');
const busy = (form, on, label) => { const b = form.querySelector('button[type=submit]'); b.disabled = on; if (label) b.textContent = label; };
const done = (html) => { forms.forEach((f) => ($('#' + f).style.display = 'none')); $('#tabs').style.display = 'none'; const d = $('#doneMsg'); d.innerHTML = html; d.style.display = ''; };

// Şifre sıfırlama bağlantısından gelindiyse
sb.auth.onAuthStateChange((event) => { if (event === 'PASSWORD_RECOVERY') show('newPassForm'); });

/* GİRİŞ */
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault(); clear('lErr');
  const id = $('#lEmail').value.trim(), password = $('#lPass').value;
  if (!id || !password) return fail('lErr', 'E-posta (ya da cep telefonu) ve şifrenizi girin.');
  const byPhone = !id.includes('@');
  if (byPhone && !validPhone(id)) return fail('lErr', 'Geçerli bir e-posta ya da cep telefonu girin (05xx xxx xx xx).');
  busy(e.target, true, 'Giriş yapılıyor…');
  const { error } = await sb.auth.signInWithPassword({ email: byPhone ? phoneLogin(id) : id, password });
  busy(e.target, false, 'Giriş Yap');
  if (error) return fail('lErr', byPhone && /invalid/i.test(error.message || '')
    ? 'Telefon numarası veya şifre hatalı. Telefonla giriş, üyeliği birim personelince açılanlar içindir; siteden kendiniz üye olduysanız e-postanızla girin.'
    : errMsg(error));
  location.href = safeNext;
});

/* ÜYE OL */
$('#signupForm').addEventListener('submit', async (e) => {
  e.preventDefault(); clear('sErr');
  const v = (id) => $('#' + id).value.trim();
  if (v('sAd').length < 2 || v('sSoyad').length < 2) return fail('sErr', 'Ad ve soyadınızı girin.');
  if (!validTc(v('sTc'))) return fail('sErr', 'Geçerli bir T.C. kimlik numarası girin.');
  if (!validPhone(v('sTel'))) return fail('sErr', 'Geçerli bir cep telefonu girin (05xx xxx xx xx).');
  const bd = v('sDogum');
  if (!bd) return fail('sErr', 'Doğum tarihinizi girin.');
  const age = ageOn(bd);
  if (age < 0 || age > 110) return fail('sErr', 'Doğum tarihi geçersiz.');
  if (age < 18) return fail('sErr', 'Üyelik yalnızca 18 yaş ve üzeri içindir. Çocukların, ebeveynlerinin hesabından kaydedilmesi gerekir.');
  if (!v('sCinsiyet')) return fail('sErr', 'Cinsiyet seçin.');
  if (!v('sEgitim')) return fail('sErr', 'Eğitim durumunuzu seçin.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v('sEmail'))) return fail('sErr', 'Geçerli bir e-posta girin.');
  if ($('#sPass').value.length < 8) return fail('sErr', 'Şifre en az 8 karakter olmalıdır.');
  if ($('#sPass').value !== $('#sPass2').value) return fail('sErr', 'Şifreler eşleşmiyor.');
  if (!$('#sKvkk').checked) return fail('sErr', 'Devam etmek için KVKK metnini onaylayın.');

  busy(e.target, true, 'Hesap oluşturuluyor…');
  const redirect = new URL(safeNext, location.href).href;
  const { data, error } = await sb.auth.signUp({
    email: v('sEmail'),
    password: $('#sPass').value,
    options: {
      emailRedirectTo: redirect,
      data: { first_name: v('sAd'), last_name: v('sSoyad'), phone: normPhone(v('sTel')), birth_date: bd, gender: v('sCinsiyet'), education: v('sEgitim'), neighborhood: v('sMahalle'), tc_no: v('sTc').replace(/\D/g, ''), kvkk: 'true' },
    },
  });
  busy(e.target, false, 'Üye Ol');
  if (error) return fail('sErr', errMsg(error));
  if (data.session) { toast('Hesabınız oluşturuldu.'); location.href = safeNext; return; }
  done(`<b>Neredeyse bitti!</b><br><b>${esc(v('sEmail'))}</b> adresine bir doğrulama bağlantısı gönderdik. Bağlantıya tıkladıktan sonra giriş yapabilirsiniz. Gelen kutunuzda göremezseniz gereksiz (spam) klasörünü kontrol edin.`);
});

/* ŞİFREMİ UNUTTUM */
$('#forgotForm').addEventListener('submit', async (e) => {
  e.preventDefault(); clear('fErr');
  const email = $('#fEmail').value.trim();
  if (!email) return fail('fErr', 'E-posta adresinizi ya da cep telefonunuzu girin.');
  if (!email.includes('@')) {
    if (!validPhone(email)) return fail('fErr', 'Geçerli bir cep telefonu girin (05xx xxx xx xx).');
    busy(e.target, true, 'Gönderiliyor…');
    const { data, error } = await sb.functions.invoke('uyelik', { body: { action: 'forgot', phone: normPhone(email) } });
    busy(e.target, false, 'Bağlantı Gönder');
    if (error || data?.error) return fail('fErr', data?.error || errMsg(error));
    return done('Bu numarayla birim personelince açılmış bir üyelik varsa şifre yenileme bağlantısı SMS ile gönderildi. Siteden e-postanızla üye olduysanız e-posta adresinizi yazın.');
  }
  busy(e.target, true, 'Gönderiliyor…');
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: new URL('giris.html', location.href).href });
  busy(e.target, false, 'Bağlantı Gönder');
  if (error) return fail('fErr', errMsg(error));
  done(`Bu e-posta ile kayıtlı bir hesap varsa şifre yenileme bağlantısı gönderildi.`);
});

/* YENİ ŞİFRE */
$('#newPassForm').addEventListener('submit', async (e) => {
  e.preventDefault(); clear('nErr');
  const password = $('#nPass').value;
  if (password.length < 8) return fail('nErr', 'Şifre en az 8 karakter olmalıdır.');
  busy(e.target, true, 'Kaydediliyor…');
  const { error } = await sb.auth.updateUser({ password });
  busy(e.target, false, 'Şifreyi Kaydet');
  if (error) return fail('nErr', errMsg(error));
  toast('Şifreniz güncellendi.');
  setTimeout(() => (location.href = 'index.html'), 1000);
});
