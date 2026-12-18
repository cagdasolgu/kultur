import { sb, $, esc, errMsg, toast, mountChrome, initAccount, fmtDate, todayISO } from './lib.js?v=103';

mountChrome();

let rows = [];

async function start() {
  $('#app').style.display = '';
  const { data, error } = await sb.rpc('checker_workshops');
  if (error) return toast(errMsg(error), 'err');
  $('#ev').innerHTML = '<option value="">— Etkinlik seçin —</option>' + data.map((w) =>
    `<option value="${w.id}">${esc(w.title)}${w.term_label ? ' — ' + esc(w.term_label) : ''} · ${esc(w.place)}${w.start_date ? ' · ' + fmtDate(w.start_date) : ''}${w.is_published ? '' : ' (yayında değil)'}</option>`).join('');
  const last = localStorage.getItem('yoklamaEvent');
  try { if (last && data.some((w) => String(w.id) === last)) $('#ev').value = last; } catch {}
  await loadSessions();
}

const evId = () => +$('#ev').value;
const sessId = () => +$('#sess').value;
$('#ev').addEventListener('change', async () => { try { localStorage.setItem('yoklamaEvent', $('#ev').value); } catch {} hideResult(); await loadSessions(); });
$('#sess').addEventListener('change', () => { hideResult(); loadList(); });

/* ---------- Seanslar ---------- */
async function loadSessions() {
  const sel = $('#sess');
  if (!evId()) { sel.innerHTML = '<option value="">— Önce etkinlik seçin —</option>'; sel.disabled = true; loadList(); return; }
  const { data, error } = await sb.from('sessions').select('id,starts_at,ends_at').eq('workshop_id', evId()).order('starts_at');
  if (error) return toast(errMsg(error), 'err');
  if (!data.length) { sel.innerHTML = '<option value="">Bu etkinliğin seansı yok</option>'; sel.disabled = true; loadList(); return; }
  const now = Date.now(), today = todayISO();
  const f = (x) => new Date(x.starts_at).toLocaleString('tr-TR', { day: '2-digit', month: 'long', weekday: 'short', hour: '2-digit', minute: '2-digit' });
  sel.innerHTML = data.map((x, i) => {
    const d = new Date(x.starts_at), isToday = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) === today;
    const future = d.getTime() - now > 12 * 3600e3;
    return `<option value="${x.id}" ${future ? 'disabled' : ''}>${i + 1}. seans · ${f(x)}${isToday ? ' (bugün)' : ''}${future ? ' — henüz değil' : ''}</option>`;
  }).join('');
  sel.disabled = false;
  // Varsayılan: bugünkü seans, yoksa en son başlamış seans
  const started = data.filter((x) => new Date(x.starts_at).getTime() - now <= 12 * 3600e3);
  const todays = data.find((x) => { const d = new Date(x.starts_at); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) === today; });
  sel.value = String((todays || started[started.length - 1] || data[0]).id);
  loadList();
}
$('#refresh').addEventListener('click', loadList);
$('#search').addEventListener('input', renderList);

/* ---------- Katılımcı listesi ---------- */
async function loadList() {
  if (!sessId()) { rows = []; $('#list').innerHTML = '<div class="empty">Etkinlik ve seans seçin.</div>'; $('#stats').innerHTML = ''; return; }
  const { data, error } = await sb.rpc('attendance_list', { p_session_id: sessId() });
  if (error) { $('#list').innerHTML = `<div class="empty">${esc(errMsg(error))}</div>`; return; }
  rows = data; renderList();
}
function renderList() {
  const q = $('#search').value.toLocaleLowerCase('tr').trim();
  const main = rows.filter((r) => r.status === 'kayitli'), wait = rows.filter((r) => r.status === 'yedek');
  const came = main.filter((r) => r.checked_at).length;
  $('#stats').innerHTML = `<span><b style="color:#166534">${came}</b> geldi</span><span><b>${main.length - came}</b> gelmedi</span><span class="muted">Asıl liste ${main.length}${wait.length ? ` · Yedek ${wait.length}` : ''}</span>`;
  const match = (r) => !q || `${r.participant} ${r.parent_name} ${r.phone}`.toLocaleLowerCase('tr').includes(q);
  const time = (t) => new Date(t).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  const row = (r) => `
    <div class="att-row ${r.checked_at ? 'in' : ''}">
      <div><b>${r.checked_at ? '✓ ' : ''}${esc(r.participant)}</b>
        <small>${r.is_child ? `Çocuk · Veli: ${esc(r.parent_name)} · ` : ''}${esc(r.phone)}${r.absences ? ` · <span style="color:#b42318">${r.absences} devamsızlık</span>` : ''}${r.checked_at ? ` · ${time(r.checked_at)} (${r.method === 'qr' ? 'QR' : r.method === 'kod' ? 'kod' : 'elle'})` : ''}</small></div>
      ${r.status === 'yedek' ? `<button class="btn sm ghost" data-admit="${r.registration_id}">Yedekten al</button>`
        : r.checked_at ? `<button class="btn sm ghost" data-undo="${r.registration_id}">Geri al</button>` : `<button class="btn sm" data-in="${r.registration_id}">Geldi</button>`}
    </div>`;
  const a = main.filter(match), b = wait.filter(match);
  $('#list').innerHTML = (a.length ? a.map(row).join('') : `<div class="empty">${main.length ? 'Aramaya uygun katılımcı yok.' : 'Asıl listede kayıtlı katılımcı yok.'}</div>`) +
    (b.length ? `<h3 style="font-size:14px;margin:18px 0 4px;color:var(--muted)">Yedek liste (sırayla) — gelmeyenlerin yerine kapıda alınabilir</h3>${b.map(row).join('')}` : '');
}
$('#list').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  b.disabled = true;
  if (b.dataset.in) {
    const { data, error } = await sb.rpc('check_in_registration', { p_registration_id: +b.dataset.in, p_session_id: sessId() });
    if (error) toast(errMsg(error), 'err'); else showResult(data);
  }
  if (b.dataset.admit) {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.disabled = false; b.textContent = 'Asıl listeye alınsın mı?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Yedekten al'; }, 4000); return; }
    const { data, error } = await sb.rpc('admit_waitlisted', { p_registration_id: +b.dataset.admit, p_session_id: sessId() });
    if (error) toast(errMsg(error), 'err'); else { showResult(data); toast('Yedekten asıl listeye alındı ve girişi yapıldı.'); }
  }
  if (b.dataset.undo) {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.disabled = false; b.textContent = 'Emin misiniz?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Geri al'; }, 4000); return; }
    const { error } = await sb.rpc('undo_check_in', { p_registration_id: +b.dataset.undo, p_session_id: sessId() });
    if (error) toast(errMsg(error), 'err'); else toast('Yoklama kaydı geri alındı.');
  }
  loadList();
});

/* ---------- Sonuç ekranı ---------- */
let audio;
function beep(ok) {
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = ok ? 880 : 220; o.type = ok ? 'sine' : 'square';
    g.gain.value = 0.15; o.connect(g); g.connect(audio.destination);
    o.start(); o.stop(audio.currentTime + (ok ? 0.15 : 0.4));
  } catch {}
  try { navigator.vibrate?.(ok ? 80 : [120, 60, 120]); } catch {}
}
const TITLES = {
  ok: ['ok', '✓ GİRİŞ ONAYLANDI'],
  already: ['warn', '! BU SEANS İÇİN ZATEN OKUTULDU'],
  wrong_event: ['bad', '✕ BAŞKA ETKİNLİĞİN BİLETİ'],
  not_registered: ['bad', '✕ ASIL LİSTEDE DEĞİL'],
  invalid: ['bad', '✕ GEÇERSİZ BİLET'],
};
let hideTimer;
function showResult(r) {
  const [cls, title] = TITLES[r.result] || ['bad', 'Bilinmeyen sonuç'];
  const box = $('#result');
  box.className = `result show ${cls}`;
  box.innerHTML = `<div class="big">${title}</div>
    ${r.name ? `<div class="name">${esc(r.name)}${r.child ? ' <span style="font-size:13px;font-weight:500">(çocuk)</span>' : ''}</div>` : ''}
    ${r.child && r.parent ? `<div>Veli: ${esc(r.parent)}</div>` : ''}
    ${r.result === 'already' && r.checked_at ? `<div>İlk okutma: ${new Date(r.checked_at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}</div>` : ''}
    ${r.message && r.result !== 'already' ? `<div style="margin-top:4px">${esc(r.message)}</div>` : ''}
    ${r.waitlisted ? `<button class="btn lg" style="margin-top:10px" data-admitnow="${r.registration_id}">Yedekten al ve giriş yap</button>` : ''}`;
  beep(r.result === 'ok');
  clearTimeout(hideTimer); hideTimer = setTimeout(hideResult, 8000);
}
function hideResult() { $('#result').className = 'result'; }
$('#result').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-admitnow]'); if (!b) return;
  b.disabled = true;
  const { data, error } = await sb.rpc('admit_waitlisted', { p_registration_id: +b.dataset.admitnow, p_session_id: sessId() });
  if (error) { toast(errMsg(error), 'err'); b.disabled = false; return; }
  showResult(data); loadList();
});

async function check(code, method) {
  if (!sessId()) { toast('Önce etkinliği ve seansı seçin.', 'err'); return; }
  const { data, error } = await sb.rpc('check_in', { p_session_id: sessId(), p_code: code, p_method: method });
  if (error) { toast(errMsg(error), 'err'); return; }
  showResult(data);
  loadList();
}
$('#codeForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const c = $('#code').value.replace(/[^a-z0-9]/gi, '').toUpperCase();
  if (c.length < 6) return toast('Bilet kodunu eksiksiz girin.', 'err');
  check(c, 'kod'); $('#code').value = '';
});

/* ---------- Kamera ile QR okuma ---------- */
let stream = null, raf = 0, detector = null, jsQR = null, facing = 'environment', lastCode = '', lastAt = 0, busy = false;
const video = $('#video'), canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });

async function startCam() {
  if (!sessId()) return toast('Önce etkinliği ve seansı seçin.', 'err');
  if (!navigator.mediaDevices?.getUserMedia) { $('#camMsg').textContent = 'Bu tarayıcı kamerayı desteklemiyor. Bilet kodunu elle girin.'; return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  } catch (err) {
    $('#camMsg').textContent = err.name === 'NotAllowedError'
      ? 'Kamera izni verilmedi. Tarayıcı adres çubuğundaki kamera simgesinden izin verin.'
      : 'Kamera açılamadı. Bilet kodunu elle girebilirsiniz.';
    return;
  }
  video.srcObject = stream; await video.play();
  $('#camOff').style.display = 'none'; $('#frame').style.display = '';
  $('#camStop').style.display = ''; $('#camSwitch').style.display = '';
  if ('BarcodeDetector' in window) {
    try { if ((await BarcodeDetector.getSupportedFormats()).includes('qr_code')) detector = new BarcodeDetector({ formats: ['qr_code'] }); } catch {}
  }
  if (!detector && !jsQR) {
    try { jsQR = (await import('https://esm.sh/jsqr@1.4.0')).default; }
    catch { toast('QR okuyucu yüklenemedi. Bilet kodunu elle girin.', 'err'); }
  }
  loop();
}
function stopCam() {
  cancelAnimationFrame(raf);
  stream?.getTracks().forEach((t) => t.stop()); stream = null;
  $('#camOff').style.display = ''; $('#frame').style.display = 'none';
  $('#camStop').style.display = 'none'; $('#camSwitch').style.display = 'none';
  $('#camMsg').textContent = 'QR okutmak için kamerayı başlatın.';
}
async function loop() {
  if (!stream) return;
  if (!busy && video.readyState >= 2) {
    busy = true;
    let text = null;
    try {
      if (detector) {
        const codes = await detector.detect(video);
        text = codes[0]?.rawValue || null;
      } else if (jsQR) {
        const w = 640, h = Math.round((video.videoHeight / video.videoWidth) * w) || 480;
        canvas.width = w; canvas.height = h;
        ctx.drawImage(video, 0, 0, w, h);
        const img = ctx.getImageData(0, 0, w, h);
        text = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' })?.data || null;
      }
    } catch {}
    if (text) {
      const code = text.replace(/[^a-z0-9]/gi, '').toUpperCase();
      const now = Date.now();
      if (code && (code !== lastCode || now - lastAt > 5000)) {   // aynı bileti 5 sn içinde tekrar sayma
        lastCode = code; lastAt = now;
        await check(code, 'qr');
        await new Promise((r) => setTimeout(r, 1200));
      }
    }
    busy = false;
  }
  raf = requestAnimationFrame(loop);
}
$('#camStart').addEventListener('click', startCam);
$('#camStop').addEventListener('click', stopCam);
$('#camSwitch').addEventListener('click', () => { facing = facing === 'environment' ? 'user' : 'environment'; stopCam(); startCam(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && stream) stopCam(); });

/* ---------- Başlat ---------- */
const { session, isChecker, isAdmin, isStaff } = await initAccount();
if (isAdmin || isStaff) $('#toPanel').style.display = '';
if (!session) location.replace('giris.html?next=yoklama.html');
else if (!isChecker) $('#denied').style.display = '';
else start();
