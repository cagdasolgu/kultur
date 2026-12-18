import { sb, $, esc, errMsg, toast, mountChrome, phoneLogin } from './lib.js?v=101';

mountChrome();
const token = new URLSearchParams(location.search).get('t') || '';
const fail = (m) => { const e = $('#nErr'); e.textContent = m; e.classList.add('show'); };
const done = (html) => { $('#loading').style.display = 'none'; $('#setForm').style.display = 'none'; const d = $('#doneMsg'); d.innerHTML = html; d.style.display = ''; };
let needConfirm = false;

async function start() {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) return done('Bağlantı eksik ya da hatalı. SMS’teki bağlantıyı eksiksiz açın veya <a href="giris.html">girişteki “Şifremi unuttum”</a> ile yeni bağlantı isteyin.');
  const { data, error } = await sb.functions.invoke('uyelik', { body: { action: 'preview', token } });
  if (error || data?.error) return done(esc(data?.error || errMsg(error)) + ' <a href="giris.html">Giriş sayfası</a>');
  needConfirm = !!data.confirm;
  if (needConfirm) {
    $('#setTitle').textContent = 'Üyeliğinizi onaylayın';
    $('#confirmBox').style.display = ''; $('#plainSub').style.display = 'none';
    $('#acceptWrap').style.display = ''; $('#wrongInfo').style.display = '';
    $('#setBtn').textContent = 'Onayla ve Şifreyi Kaydet';
    const rows = [['Ad soyad', data.name], ['Cep telefonu', data.phone + ' (giriş numaranız)'], ['T.C. kimlik no', data.tc], data.birth_year && ['Doğum yılı', data.birth_year]].filter(Boolean);
    $('#whoCard').innerHTML = `<dl class="who">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`
      + (data.children?.length ? `<p style="margin:10px 0 4px"><b>Hesabınıza eklenen çocuklar</b></p><ul class="who-kids">${data.children.map((c) => `<li>${esc(c.name)} <span class="muted">(${esc(c.birth_year)})</span></li>`).join('')}</ul>` : '');
  }
  $('#loading').style.display = 'none'; $('#setForm').style.display = '';
}
start();

$('#setForm').addEventListener('submit', async (e) => {
  e.preventDefault(); $('#nErr').classList.remove('show');
  const password = $('#nPass').value;
  if (password.length < 8) return fail('Şifre en az 8 karakter olmalıdır.');
  if (password !== $('#nPass2').value) return fail('Şifreler eşleşmiyor.');
  if (needConfirm && !$('#accept').checked) return fail('Devam etmek için bilgilerinizi ve KVKK metnini onaylayın.');
  const btn = $('#setBtn'), label = btn.textContent; btn.disabled = true; btn.textContent = 'Kaydediliyor…';
  const { data, error } = await sb.functions.invoke('uyelik', { body: { action: 'set_password', token, password, accept: needConfirm ? $('#accept').checked : undefined } });
  btn.disabled = false; btn.textContent = label;
  if (error || data?.error) return fail(data?.error || errMsg(error));
  history.replaceState(null, '', 'sifre.html');   // bağlantı adres çubuğunda kalmasın
  const { error: le } = await sb.auth.signInWithPassword({ email: phoneLogin(data.login), password });
  if (le) return done(`Şifreniz kaydedildi. <a href="giris.html">Giriş sayfasından</a> cep telefonunuz (${esc(data.login)}) ve şifrenizle girin.`);
  toast(needConfirm ? 'Üyeliğiniz onaylandı, giriş yapıldı.' : 'Şifreniz kaydedildi, giriş yapıldı.');
  setTimeout(() => (location.href = 'hesabim.html'), 800);
});
