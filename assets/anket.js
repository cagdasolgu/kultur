import { sb, $, esc, errMsg, mountChrome, NEIGHBORHOODS } from './lib.js?v=103';

mountChrome();
const token = new URLSearchParams(location.search).get('k') || '';
const SCALE = [[5, 'Çok memnunum'], [4, 'Memnunum'], [3, 'Ne memnunum ne memnun değilim'], [2, 'Memnun değilim'], [1, 'Hiç memnun değilim']];
const done = (html) => { $('#loading').style.display = 'none'; $('#svForm').style.display = 'none'; const d = $('#svDone'); d.innerHTML = html; d.style.display = ''; };
const fail = (m) => { const e = $('#svErr'); e.textContent = m; e.classList.add('show'); };

document.querySelectorAll('.sv-q').forEach((fs) => {
  fs.insertAdjacentHTML('beforeend', `<div class="sv-scale">${SCALE.map(([v, t]) =>
    `<label><input type="radio" name="q_${fs.dataset.q}" value="${v}"><span>${t}</span></label>`).join('')}</div>`);
});
$('#svHood').innerHTML = '<option value="">Seçin</option>' + NEIGHBORHOODS.map((n) => `<option>${esc(n)}</option>`).join('');
$('#svComment').addEventListener('input', () => ($('#svReplyWrap').style.display = $('#svComment').value.trim() ? '' : 'none'));

async function start() {
  if (!/^[A-Za-z0-9]{8,20}$/.test(token)) return done('Anket bağlantısı eksik ya da hatalı. SMS’teki bağlantıyı eksiksiz açın.');
  const { data, error } = await sb.rpc('survey_get', { p_token: token });
  if (error || data?.error) return done(esc(data?.error || errMsg(error)));
  if (data.answered) return done('<b>Bu anketi daha önce yanıtladınız.</b> Değerlendirmeniz için teşekkür ederiz.');
  if (data.expired) return done('Bu anketin süresi doldu. İlginiz için teşekkür ederiz.');
  $('#svEvent').textContent = data.event_title;
  $('#svDate').textContent = data.event_date ? new Date(data.event_date + 'T00:00:00').toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  if (NEIGHBORHOODS.includes(data.neighborhood)) $('#svHood').value = data.neighborhood;
  $('#loading').style.display = 'none'; $('#svForm').style.display = '';
}
start();

$('#svForm').addEventListener('submit', async (e) => {
  e.preventDefault(); $('#svErr').classList.remove('show');
  const val = (q) => +(document.querySelector(`input[name="q_${q}"]:checked`)?.value || 0);
  const hood = $('#svHood').value, comment = $('#svComment').value.trim();
  if (!hood) return fail('İkamet ettiğiniz mahalleyi seçin.');
  if (!val('event') || !val('venue') || !val('staff')) return fail('Lütfen üç değerlendirme sorusunu da yanıtlayın.');
  const btn = $('#svBtn'); btn.disabled = true; btn.textContent = 'Gönderiliyor…';
  const { error } = await sb.rpc('survey_submit', {
    p_token: token, p_neighborhood: hood, p_event: val('event'), p_venue: val('venue'), p_staff: val('staff'),
    p_comment: comment || null, p_type: document.querySelector('input[name="svType"]:checked')?.value || 'gorus',
    p_wants_reply: !!comment && $('#svReply').checked,
  });
  btn.disabled = false; btn.textContent = 'Gönder';
  if (error) return fail(errMsg(error));
  done(`<b>Teşekkür ederiz!</b> Değerlendirmeniz bize ulaştı.${comment && $('#svReply').checked ? ' Yazdıklarınız ilgili birime iletildi; size SMS ile dönüş yapılacak.' : ''}`);
});
