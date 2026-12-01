import { sb, esc, $, errMsg, toast, mountChrome, initAccount, STATUS } from './lib.js';

mountChrome('atolye');

const ICONS = {
  sanat: '<path d="M12 2a10 10 0 0 0 0 20c.9 0 1.7-.8 1.7-1.7 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.8-1.7 1.7-1.7h2A5.6 5.6 0 0 0 22 11c0-5-4.5-9-10-9z"/>',
  dijital: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
  dil: '<path d="m5 8 6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6"/>',
  el: '<path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-5.9-2.4L3 16.3a2 2 0 0 1 3-2.6L8 16"/>',
  egitim: '<path d="M22 10 12 5 2 10l10 5 10-5z"/><path d="M6 12v5c3 2 9 2 12 0v-5"/>',
};
const GRADS = { sanat: '#f59e0b,#ef4444', dijital: '#0092a8,#2563eb', dil: '#10b981,#0f766e', el: '#a855f7,#ec4899', egitim: '#0092a8,#0f766e' };

let workshops = [];
let mine = new Map();      // workshop_id -> status
let account = { session: null, profile: null };
let filter = 'all';
let current = null;

function card(w) {
  const left = w.capacity - w.taken;
  const full = left <= 0;
  const pct = Math.min(100, Math.round((w.taken / w.capacity) * 100));
  const my = mine.get(w.id);
  const img = w.image_url
    ? `<div class="wimg" style="background:#eee url('${encodeURI(w.image_url).replace(/'/g, '%27')}') center/cover">`
    : `<div class="wimg" style="background:linear-gradient(135deg,${GRADS[w.category] || GRADS.egitim})"><svg class="i" viewBox="0 0 24 24">${ICONS[w.category] || ICONS.egitim}</svg>`;
  const btn = my
    ? `<button class="btn mine" disabled>✓ ${esc(STATUS[my])}</button>`
    : `<button class="btn" data-reg="${w.id}">${full ? 'Yedek Listeye Yazıl' : 'Kayıt Ol'}</button>`;
  return `<article class="wcard">
    ${img}<span class="badge ${full ? 'full' : ''}">${full ? 'Kontenjan doldu' : 'Ücretsiz'}</span></div>
    <h3>${esc(w.title)}</h3>
    <div class="meta"><svg class="i" viewBox="0 0 24 24"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/></svg>${esc(w.place)}</div>
    <div class="meta"><svg class="i" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>${esc(w.schedule)}</div>
    ${w.description ? `<p class="muted" style="margin-top:6px;font-size:12px">${esc(w.description)}</p>` : ''}
    <div class="seats"><b style="width:${pct}%"></b></div>
    <div class="seat-txt">${full ? 'Yedek listeye kaydolabilirsiniz' : left + ' kişilik yer kaldı'}</div>
    ${btn}
  </article>`;
}

function render() {
  const ws = workshops.filter((w) => w.kind === 'atolye' && (filter === 'all' || w.category === filter));
  const tr = workshops.filter((w) => w.kind === 'egitim');
  $('#workshopGrid').innerHTML = ws.length ? ws.map(card).join('') : '<div class="empty" style="grid-column:1/-1">Bu kategoride şu an açık atölye yok.</div>';
  $('#trainingGrid').innerHTML = tr.length ? tr.map(card).join('') : '<div class="empty" style="grid-column:1/-1">Şu an açık eğitim yok.</div>';
}

async function load() {
  const [{ data, error }, acc] = await Promise.all([sb.rpc('get_workshops'), initAccount()]);
  account = acc;
  if (error) {
    $('#workshopGrid').innerHTML = `<div class="empty" style="grid-column:1/-1">Atölyeler yüklenemedi: ${esc(errMsg(error))}</div>`;
    $('#trainingGrid').innerHTML = '';
    return;
  }
  workshops = data || [];
  if (account.session) {
    const { data: regs } = await sb.from('registrations').select('workshop_id,status').neq('status', 'iptal');
    mine = new Map((regs || []).map((r) => [r.workshop_id, r.status]));
  }
  render();
}

function setFilter(f) {
  filter = f;
  document.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.f === f));
  render();
}
$('#chips').addEventListener('click', (e) => e.target.dataset.f && setFilter(e.target.dataset.f));
document.querySelectorAll('.qcard').forEach((q) => q.addEventListener('click', () => setFilter(q.dataset.cat)));

/* ---------- Kayıt akışı ---------- */
const ov = $('#overlay');
function openModal(w) {
  current = w;
  const p = account.profile;
  $('#mSub').textContent = `${w.title} · ${w.place} · ${w.schedule}`;
  $('#mWho').innerHTML = `Kayıt <b>${esc(p.first_name)} ${esc(p.last_name)}</b> adına, <b>${esc(p.phone)}</b> numarasıyla yapılacak. <a href="hesabim.html" style="color:var(--primary);font-weight:600">Bilgileri düzenle</a>`;
  $('#mWait').style.display = w.taken >= w.capacity ? '' : 'none';
  $('#note').value = '';
  $('#mErr').classList.remove('show');
  $('#formView').style.display = '';
  $('#successView').style.display = 'none';
  ov.classList.add('open');
  document.body.style.overflow = 'hidden';
}
function closeModal() { ov.classList.remove('open'); document.body.style.overflow = ''; }
ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-close]')) closeModal(); });
document.addEventListener('keydown', (e) => e.key === 'Escape' && closeModal());

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-reg]');
  if (!b) return;
  const w = workshops.find((x) => x.id === Number(b.dataset.reg));
  if (!account.session) {
    sessionStorage.setItem('pendingWorkshop', String(w.id));
    location.href = 'giris.html?next=' + encodeURIComponent('index.html#atolyeler');
    return;
  }
  const p = account.profile;
  if (!p || !p.first_name || !/^05\d{9}$/.test(p.phone || '')) {
    toast('Kayıt olmadan önce profil bilgilerinizi tamamlayın.', 'err');
    setTimeout(() => (location.href = 'hesabim.html'), 1200);
    return;
  }
  openModal(w);
});

$('#confirmBtn').addEventListener('click', async () => {
  const btn = $('#confirmBtn');
  btn.disabled = true; btn.textContent = 'Kaydediliyor…';
  const { data: st, error } = await sb.rpc('register', { p_workshop_id: current.id, p_note: $('#note').value.trim() || null });
  btn.disabled = false; btn.textContent = 'Kaydı Tamamla';
  if (error) { const m = $('#mErr'); m.textContent = errMsg(error); m.classList.add('show'); return; }
  $('#okTitle').textContent = st === 'yedek' ? 'Yedek listeye alındınız' : 'Kaydınız alındı!';
  $('#okText').textContent = st === 'yedek'
    ? `“${current.title}” için yedek listedesiniz. Yer açılırsa otomatik olarak asıl listeye alınacaksınız.`
    : `“${current.title}” kaydınız tamamlandı. İlk derse kimliğinizle birlikte gelmeyi unutmayın.`;
  $('#formView').style.display = 'none';
  $('#successView').style.display = '';
  await load();
});

await load();

// Girişten dönen kullanıcı için bekleyen kaydı aç
const pending = sessionStorage.getItem('pendingWorkshop');
if (pending && account.session) {
  sessionStorage.removeItem('pendingWorkshop');
  const w = workshops.find((x) => x.id === Number(pending));
  if (w && !mine.has(w.id)) document.querySelector(`[data-reg="${w.id}"]`)?.click();
}
