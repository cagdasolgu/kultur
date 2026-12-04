import { sb, $, esc, errMsg, toast, mountChrome, phoneLogin } from './lib.js?v=67';

mountChrome();
const token = new URLSearchParams(location.search).get('t') || '';
const fail = (m) => { const e = $('#nErr'); e.textContent = m; e.classList.add('show'); };
const done = (html) => { $('#setForm').style.display = 'none'; const d = $('#doneMsg'); d.innerHTML = html; d.style.display = ''; };
if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) done('Bağlantı eksik ya da hatalı. SMS’teki bağlantıyı eksiksiz açın veya <a href="giris.html">girişteki “Şifremi unuttum”</a> ile yeni bağlantı isteyin.');

$('#setForm').addEventListener('submit', async (e) => {
  e.preventDefault(); $('#nErr').classList.remove('show');
  const password = $('#nPass').value;
  if (password.length < 8) return fail('Şifre en az 8 karakter olmalıdır.');
  if (password !== $('#nPass2').value) return fail('Şifreler eşleşmiyor.');
  const btn = e.target.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Kaydediliyor…';
  const { data, error } = await sb.functions.invoke('uyelik', { body: { action: 'set_password', token, password } });
  btn.disabled = false; btn.textContent = 'Şifreyi Kaydet';
  if (error || data?.error) return fail(data?.error || errMsg(error));
  history.replaceState(null, '', 'sifre.html');   // bağlantı adres çubuğunda kalmasın
  const { error: le } = await sb.auth.signInWithPassword({ email: phoneLogin(data.login), password });
  if (le) return done(`Şifreniz kaydedildi. <a href="giris.html">Giriş sayfasından</a> cep telefonunuz (${esc(data.login)}) ve şifrenizle girin.`);
  toast('Şifreniz kaydedildi, giriş yapıldı.');
  setTimeout(() => (location.href = 'hesabim.html'), 700);
});
