// Kütüphane çalışma alanı — sandalye rezervasyonu, yedek liste ve QR ile giriş onayı
import { sb, esc, $, errMsg, toast, mountChrome, initAccount } from './lib.js?v=103';
import { planHtml } from './calisma-plan.js?v=103';

mountChrome('calisma');
const TZ = 'Europe/Istanbul';
const pad = (n) => String(n).padStart(2, '0');
const dKey = (d) => new Date(d).toLocaleDateString('sv-SE', { timeZone: TZ });
const at = (day, min) => new Date(`${day}T${pad(Math.floor(min / 60))}:${pad(min % 60)}:00+03:00`);   // Türkiye: sabit UTC+3
const hm = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
const toMin = (t) => { const [h, m] = String(t).split(':'); return +h * 60 + +m; };
const isoDow = (day) => ((new Date(`${day}T12:00:00+03:00`).getUTCDay() + 6) % 7) + 1;
const nowMin = () => { const [h, m] = new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: TZ }).split(':'); return +h * 60 + +m; };
const fTime = (d) => new Date(d).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
const fDay = (d) => new Date(d).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long', timeZone: TZ });
const durTxt = (m) => (m >= 60 ? `${Math.floor(m / 60)} sa${m % 60 ? ` ${m % 60} dk` : ''}` : `${m} dk`);
const ST = { aktif: ['Giriş bekleniyor', 'yedek'], giris: ['Giriş yapıldı', 'kayitli'], bitti: ['Tamamlandı', 'kayitli'], iptal: ['İptal edildi', 'iptal'], gelmedi: ['Gelinmedi', 'iptal'], birakti: ['Erken bırakıldı', 'iptal'] };

let acc = { session: null };
let rooms = [], room = null, set = null, hours = [], tables = [], busy = [];
let day = dKey(Date.now()), startM = null, endM = null;

/* ---------- QR ile giriş onayı (calisma.html#giris-<jeton>) ---------- */
async function checkin(token) {
  const box = $('#ciBox');
  box.style.display = '';
  box.className = 'sp-ci';
  if (!acc.session) {
    box.innerHTML = `<b>Giriş onayı</b><p>Masanızdaki rezervasyonu onaylamak için önce oturum açın.</p>
      <a class="btn" href="giris.html?next=${encodeURIComponent(`calisma.html#giris-${token}`)}">Giriş yap</a>`;
    return;
  }
  box.innerHTML = '<p>Onaylanıyor…</p>';
  const { data, error } = await sb.rpc('study_checkin', { p_token: token });
  const r = data?.[0];
  if (error || !r) { box.className = 'sp-ci bad'; box.innerHTML = `<b>Onaylanamadı</b><p>${esc(errMsg(error) || 'Bilinmeyen hata')}</p>`; return; }
  box.className = `sp-ci ${r.ok ? 'ok' : 'bad'}`;
  box.innerHTML = `<b>${r.ok ? '✓ Hoş geldiniz' : 'Onaylanamadı'}</b><p>${esc(r.message)}</p>${r.room_name ? `<small>${esc(r.room_name)}${r.ends_at ? ` · bitiş ${fTime(r.ends_at)}` : ''}</small>` : ''}`;
  history.replaceState(null, '', 'calisma.html');
}

/* ---------- Yükleme ---------- */
async function load() {
  acc = await initAccount();
  const tok = (location.hash.match(/^#giris-([a-f0-9]{8,64})$/) || [])[1];
  if (tok) checkin(tok);
  const { data, error } = await sb.from('rooms').select('id,name,venue_id,venues(id,name,kind,sort)').eq('study_open', true);
  if (error) { $('#spPlan').innerHTML = `<div class="empty">Yüklenemedi: ${esc(errMsg(error))}</div>`; return; }
  rooms = (data || []).sort((a, b) => (a.venues?.sort ?? 0) - (b.venues?.sort ?? 0) || a.venues.name.localeCompare(b.venues.name, 'tr') || a.name.localeCompare(b.name, 'tr'));
  if (!rooms.length) {
    $('#spPlan').innerHTML = '<div class="empty">Şu an rezervasyona açık çalışma alanı yok.</div>';
    $('#spRoom').innerHTML = '<option>—</option>'; return;
  }
  $('#spRoom').innerHTML = rooms.map((r) => `<option value="${r.id}">${esc(r.venues.name)} — ${esc(r.name)}</option>`).join('');
  const want = +new URLSearchParams(location.search).get('oda') || +localStorage.getItem('spRoom') || 0;
  room = rooms.find((r) => r.id === want) || rooms[0];
  $('#spRoom').value = room.id;
  await loadRoom();
  loadMine();
}

async function loadRoom() {
  try { localStorage.setItem('spRoom', room.id); } catch { /* yok say */ }
  const [s, h, t] = await Promise.all([
    sb.from('study_settings').select('*').eq('room_id', room.id).maybeSingle(),
    sb.from('study_hours').select('*').eq('room_id', room.id).order('weekday'),
    sb.from('study_tables').select('id,room_id,label,shape,seats,x,y,w,h,is_active').eq('room_id', room.id).eq('is_active', true).order('label'),
  ]);
  set = s.data; hours = h.data || []; tables = t.data || [];
  renderRules();
  renderDays();
  if (!days().includes(day)) day = days()[0] || dKey(Date.now());
  renderDays();
  pickDefaultTimes();
  await refresh(true);
}

/* ---------- Gün ve saat seçimi ---------- */
function days() {
  const out = [], n = set?.days_ahead ?? 3;
  for (let i = 0; i <= n; i++) {
    const d = dKey(Date.now() + i * 864e5);
    const h = hours.find((x) => x.weekday === isoDow(d));
    const lastEnd = isSlot() ? Math.max(...slotList().map((x) => toMin(x.end))) : toMin(h?.closes || '00:00') - (set?.min_booking_min || 30);
    if (h?.is_open && (i > 0 || nowMin() < (isSlot() ? lastEnd - 15 : lastEnd))) out.push(d);
  }
  return out;
}
function renderDays() {
  const ds = days();
  $('#spDays').innerHTML = ds.length ? ds.map((d, i) => {
    const dt = new Date(`${d}T12:00:00+03:00`);
    return `<button type="button" class="sp-day${d === day ? ' on' : ''}" data-day="${d}"><small>${i === 0 && d === dKey(Date.now()) ? 'Bugün' : dt.toLocaleDateString('tr-TR', { weekday: 'short', timeZone: TZ })}</small><b>${dt.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', timeZone: TZ })}</b></button>`;
  }).join('') : '<span class="muted">Açık gün yok</span>';
}
const dayHours = () => hours.find((x) => x.weekday === isoDow(day));
function startOptions() {
  const h = dayHours(); if (!h?.is_open) return [];
  const open = toMin(h.opens), close = toMin(h.closes), min = set.min_booking_min;
  let from = open;
  if (day === dKey(Date.now())) from = Math.max(open, Math.floor(nowMin() / 15) * 15);
  const out = [];
  for (let m = from; m + min <= close; m += 15) out.push(m);
  return out;
}
function endOptions() {
  const h = dayHours(); if (!h?.is_open || startM == null) return [];
  const close = toMin(h.closes), out = [];
  for (let m = startM + set.min_booking_min; m <= Math.min(close, startM + set.max_booking_min); m += 15) out.push(m);
  return out;
}
const isSlot = () => set?.booking_mode === 'dilim';
const slotList = () => (set?.slots || []).slice().sort((a, b) => toMin(a.start) - toMin(b.start));
const slotPast = (x) => day === dKey(Date.now()) && toMin(x.end) - 15 <= nowMin();
function pickSlot() {
  const list = slotList();
  const cur = list.find((x) => toMin(x.start) === startM && toMin(x.end) === endM && !slotPast(x)) || list.find((x) => !slotPast(x));
  startM = cur ? toMin(cur.start) : null; endM = cur ? toMin(cur.end) : null;
  $('#spSlots').innerHTML = list.map((x) => {
    const on = cur && x === cur, past = slotPast(x);
    return `<button type="button" class="sp-day sp-slot${on ? ' on' : ''}" data-slot="${toMin(x.start)}|${toMin(x.end)}" ${past ? 'disabled' : ''}><small>${esc(x.label)}</small><b>${x.start}–${x.end}</b></button>`;
  }).join('');
}
function pickDefaultTimes() {
  document.querySelectorAll('.sp-free').forEach((el) => { el.style.display = isSlot() ? 'none' : ''; });
  $('#spSlotFld').style.display = isSlot() ? '' : 'none';
  if (isSlot()) return pickSlot();
  const so = startOptions();
  startM = so.includes(startM) ? startM : so[0] ?? null;
  const eo = endOptions();
  const want = startM != null ? startM + Math.min(120, set.max_booking_min) : null;
  endM = eo.includes(endM) ? endM : eo.includes(want) ? want : eo.at(-1) ?? null;
  $('#spStart').innerHTML = so.map((m) => `<option value="${m}" ${m === startM ? 'selected' : ''}>${hm(m)}${day === dKey(Date.now()) && m <= nowMin() ? ' (şimdi)' : ''}</option>`).join('') || '<option>—</option>';
  $('#spEnd').innerHTML = eo.map((m) => `<option value="${m}" ${m === endM ? 'selected' : ''}>${hm(m)} · ${durTxt(m - startM)}</option>`).join('') || '<option>—</option>';
}

/* ---------- Plan ---------- */
let dayBusy = [], dayKeyLoaded = '';
/** Günün tüm dolu aralıklarını bir kez çeker; saat değişince plan yerelden, anında güncellenir */
async function refresh(force = false) {
  const key = `${room?.id}|${day}`;
  if (room && (force || key !== dayKeyLoaded)) {
    const s = at(day, 0), e = new Date(s.getTime() + 864e5);
    const { data } = await sb.rpc('study_busy', { p_room: room.id, p_from: s.toISOString(), p_to: e.toISOString() });
    dayBusy = (data || []).map((b) => ({ t: b.table_id, n: b.seat_no, s: Date.parse(b.starts_at), e: Date.parse(b.ends_at), mine: b.mine }));
    dayKeyLoaded = key;
    $('#spTl').innerHTML = '';   // doluluk çubuğu yeni veriyle yeniden çizilsin
  }
  draw();
}
const busyIn = (s, e) => dayBusy.filter((b) => b.s < e && b.e > s);
const totalSeats = () => tables.reduce((n, t) => n + t.seats, 0);
/** Günün açık saatleri boyunca 15 dakikalık doluluk çubuğu ve kaydırmalı saat seçici */
function renderTimeline() {
  const box = $('#spTl');
  const h = dayHours();
  if (!box) return;
  if (isSlot() || !h?.is_open || startM == null || !tables.length) { box.innerHTML = ''; return; }
  const so = startOptions(); if (!so.length) { box.innerHTML = ''; return; }
  // Çubuk yalnız alanın açık olduğu saatleri gösterir; bugün için geçmiş saatler atlanır
  const isToday = day === dKey(Date.now());
  const open = Math.max(toMin(h.opens), isToday ? Math.floor(nowMin() / 60) * 60 : 0), close = toMin(h.closes), total = totalSeats(), span = close - open;
  const segs = [];
  for (let m = open; m < close; m += 15) {
    const s = at(day, m).getTime(), taken = new Set(busyIn(s, s + 15 * 60e3).map((b) => `${b.t}|${b.n}`)).size;
    const free = total - taken, r = total ? free / total : 0;
    const past = day === dKey(Date.now()) && m + 15 <= nowMin();
    segs.push(`<i class="${past ? 'past' : r === 0 ? 'full' : r < 0.25 ? 'low' : r < 0.6 ? 'mid' : 'ok'}" style="left:${((m - open) / span) * 100}%;width:${(15 / span) * 100}%" title="${hm(m)} · ${free} boş"></i>`);
  }
  const ticks = [];
  for (let m = Math.ceil(open / 60) * 60; m <= close; m += 60) ticks.push(`<span style="left:${((m - open) / span) * 100}%">${String(m / 60).padStart(2, '0')}</span>`);
  box.innerHTML = `<div class="sp-tl-head"><b>Saat seçin</b><span class="muted">Çubuğu kaydırın; sandalyeler seçtiğiniz saate göre anında güncellenir.</span></div>
    <div class="sp-tl-track"><div class="sp-tl-bars">${segs.join('')}</div>
      <div class="sp-tl-sel" id="spTlSel"></div>
      <div class="sp-tl-hit" id="spTlRange" tabindex="0" role="slider" aria-label="Başlangıç saati" aria-valuemin="${so[0]}" aria-valuemax="${so.at(-1)}" aria-valuenow="${startM}" aria-valuetext="${hm(startM)}"></div>
    </div>
    <div class="sp-tl-ticks">${ticks.join('')}</div>
    <div class="sp-tl-legend"><span><i class="ok"></i>Bol yer</span><span><i class="mid"></i>Yarı dolu</span><span><i class="low"></i>Az yer</span><span><i class="full"></i>Dolu</span></div>`;
  box.dataset.open = open; box.dataset.span = span; box.dataset.min = so[0]; box.dataset.max = so.at(-1);
  placeSel();
}
function placeSel() {
  const box = $('#spTl'), sel = $('#spTlSel'); if (!sel) return;
  const open = +box.dataset.open, span = +box.dataset.span;
  sel.style.left = `${((startM - open) / span) * 100}%`; sel.style.width = `${((endM - startM) / span) * 100}%`;
  sel.innerHTML = `<b>${hm(startM)}–${hm(endM)}</b>`;
  const r = $('#spTlRange'); if (r) { r.setAttribute('aria-valuenow', startM); r.setAttribute('aria-valuetext', `${hm(startM)}–${hm(endM)}`); }
}
function draw() {
  const msg = $('#spMsg');
  msg.style.display = 'none';
  if (!set?.is_open) { msg.textContent = 'Bu çalışma alanında rezervasyon şu an kapalı.'; msg.style.display = ''; }
  if (startM == null || endM == null) {
    $('#spPlan').innerHTML = '<div class="empty">Bu gün için uygun saat kalmadı. Başka bir gün seçin.</div>'; $('#spFree').textContent = ''; $('#spWait').innerHTML = ''; $('#spTl').innerHTML = ''; return;
  }
  const s = at(day, startM), e = at(day, endM);
  busy = busyIn(s.getTime(), e.getTime());
  const state = (t, no) => { const b = busy.find((x) => x.t === t.id && x.n === no); return b ? (b.mine ? 'mine' : 'busy') : set.is_open ? 'free' : 'off'; };
  if (!tables.length) { $('#spPlan').innerHTML = '<div class="empty">Bu alanın kat planı henüz hazırlanmadı.</div>'; $('#spFree').textContent = ''; $('#spTl').innerHTML = ''; return; }
  if (!$('#spTlRange')) renderTimeline(); else placeSel();
  $('#spPlan').innerHTML = planHtml(tables, set.plan_w, set.plan_h, state);
  const total = totalSeats(), taken = new Set(busy.map((b) => `${b.t}|${b.n}`)).size, free = total - taken;
  $('#spFree').innerHTML = `${fDay(s)}, ${hm(startM)}–${hm(endM)}: <span class="${free ? 'ok' : 'no'}">${free} boş sandalye</span> <span class="muted">/ ${total}</span>`;
  $('#spWait').innerHTML = !free && set.is_open
    ? `<div class="sp-waitbox"><div><b>Seçtiğiniz saatlerde boş yer yok.</b><p>Yedek listeye yazılın; bir yer boşalınca size otomatik verilir ve SMS ile haber verilir.</p></div><button class="btn" id="spJoin">Yedek listeye yazıl</button></div>` : '';
}

/* ---------- Rezervasyonlarım ---------- */
async function loadMine() {
  if (!acc.session) return;
  const [b, w, st] = await Promise.all([
    sb.from('study_bookings').select('id,room_id,table_id,seat_no,starts_at,ends_at,status,from_waitlist,study_tables(label),rooms(name,venues(name))')
      .gte('ends_at', new Date(Date.now() - 864e5).toISOString()).order('starts_at').limit(20),
    sb.from('study_waitlist').select('id,room_id,starts_at,ends_at,status,rooms(name,venues(name))').eq('status', 'bekliyor').gte('ends_at', new Date().toISOString()).order('starts_at'),
    room ? sb.rpc('study_my_status', { p_room: room.id }) : { data: [] },
  ]);
  const q = st.data?.[0];
  $('#spQuota').innerHTML = q ? `
    ${q.banned_until ? `<div class="info warn" style="margin-bottom:10px">Gelmediğiniz rezervasyonlar nedeniyle ${fDay(q.banned_until)} ${fTime(q.banned_until)} tarihine kadar yeni rezervasyon yapamazsınız.</div>` : ''}
    <div class="sp-quota"><span>Bu hafta kullanılan</span><b>${durTxt(q.week_used_min)} / ${q.week_limit_h} sa</b></div>
    <div class="sp-qbar"><i style="width:${Math.min(100, (q.week_used_min / (q.week_limit_h * 60)) * 100)}%"></i></div>
    ${q.noshows ? `<p class="muted" style="font-size:12px;margin:6px 0 0">Son dönemde ${q.noshows} rezervasyonunuza gelinmedi.</p>` : ''}` : '';
  const now = Date.now();
  const list = (b.data || []).filter((x) => ['aktif', 'giris'].includes(x.status) || Date.parse(x.ends_at) > now - 864e5);
  const rows = list.map((x) => {
    const live = ['aktif', 'giris'].includes(x.status) && Date.parse(x.ends_at) > now;
    const started = Date.parse(x.starts_at) <= now;
    return `<div class="sp-mine">
      <div><b>${esc(x.rooms?.venues?.name || '')} · ${esc(x.rooms?.name || '')}</b>
        <span>${fDay(x.starts_at)}, ${fTime(x.starts_at)}–${fTime(x.ends_at)}</span>
        <span>${esc(x.study_tables?.label || '')} masası, ${x.seat_no} nolu sandalye${x.from_waitlist ? ' · yedek listeden' : ''}</span>
        <span class="status ${ST[x.status][1]}">${ST[x.status][0]}</span>
        ${x.status === 'aktif' ? `<small class="muted">Geldiğinizde masadaki QR kodu okutun (başlangıçtan sonra ${set?.checkin_min ?? 15} dk içinde).</small>` : ''}</div>
      ${live ? `<button class="btn sm ghost" data-cancel="${x.id}">${started && x.status === 'giris' ? 'Yeri bırak' : 'İptal et'}</button>` : ''}
    </div>`;
  }).join('');
  const waits = (w.data || []).map((x) => `<div class="sp-mine"><div><b>Yedek liste · ${esc(x.rooms?.venues?.name || '')} · ${esc(x.rooms?.name || '')}</b>
      <span>${fDay(x.starts_at)}, ${fTime(x.starts_at)}–${fTime(x.ends_at)}</span><span class="status yedek">Sırada</span></div>
      <button class="btn sm ghost" data-wcancel="${x.id}">Çık</button></div>`).join('');
  $('#spMine').innerHTML = rows + waits || '<p class="muted">Yaklaşan rezervasyonunuz yok.</p>';
}

function renderRules() {
  if (!set) { $('#spRules').innerHTML = ''; return; }
  const wk = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
  const hrs = hours.map((h) => `${wk[h.weekday - 1]} ${h.is_open ? `${h.opens.slice(0, 5)}–${h.closes.slice(0, 5)}` : 'kapalı'}`).join(' · ');
  $('#spRules').innerHTML = `
    ${set.info ? `<li>${esc(set.info)}</li>` : ''}
    <li>${isSlot() ? 'Açık günler' : 'Açık saatler'}: ${isSlot() ? hours.map((h) => `${wk[h.weekday - 1]}${h.is_open ? '' : ' kapalı'}`).filter((x) => !x.endsWith('kapalı')).join(', ') : hrs}</li>
    ${isSlot() ? `<li>Rezervasyon zaman dilimleriyle yapılır: ${slotList().map((x) => `${esc(x.label)} ${x.start}–${x.end}`).join(' · ')}.</li><li>Haftada toplam en fazla <b>${set.week_hours} saat</b>.</li>`
      : `<li>Tek rezervasyon en fazla <b>${durTxt(set.max_booking_min)}</b>, haftada toplam en fazla <b>${set.week_hours} saat</b>.</li>`}
    <li>En fazla <b>${set.days_ahead} gün</b> sonrası için yer ayırtılabilir. Aynı anda tek yeriniz olabilir.</li>
    <li>Başlangıçtan sonra <b>${set.checkin_min} dakika</b> içinde masadaki QR kod okutulmazsa yer boşalır.</li>
    <li>${set.noshow_window_days} gün içinde ${set.noshow_limit} kez gelinmeyen rezervasyon, ${set.ban_days} gün rezervasyon yasağı getirir.</li>
    <li>Erken çıkarsanız “Yeri bırak” ile sandalyeyi başkalarına açın; kalan süre kotanıza sayılmaz.</li>`;
}

/* ---------- Olaylar ---------- */
const modal = $('#spModal');
modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('[data-close]')) modal.classList.remove('open'); });
const needLogin = () => { location.href = `giris.html?next=${encodeURIComponent('calisma.html')}`; };

$('#spRoom').addEventListener('change', async (e) => { room = rooms.find((r) => r.id === +e.target.value); $('#spTl').innerHTML = ''; await loadRoom(); loadMine(); });
$('#spDays').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-day]'); if (!b) return;
  day = b.dataset.day; renderDays(); pickDefaultTimes(); $('#spTl').innerHTML = ''; refresh();
});
$('#spSlots').addEventListener('click', (e) => {
  const b = e.target.closest('[data-slot]'); if (!b || b.disabled) return;
  [startM, endM] = b.dataset.slot.split('|').map(Number); pickSlot(); draw();
});
$('#spStart').addEventListener('change', (e) => { startM = +e.target.value; pickDefaultTimes(); syncRange(); draw(); });
$('#spEnd').addEventListener('change', (e) => { endM = +e.target.value; draw(); });
const syncRange = () => placeSel();
// Kaydırmalı saat: çubukta sürükle / dokun ya da ok tuşları; başlangıç değişir, süre korunur; plan anında yerelden çizilir
function setStart(m) {
  const box = $('#spTl'), min = +box.dataset.min, max = +box.dataset.max;
  m = Math.max(min, Math.min(max, Math.round(m / 15) * 15));
  if (m === startM) return;
  const dur = (endM ?? startM + 60) - startM;
  startM = m;
  const close = toMin(dayHours().closes);
  endM = Math.min(close, startM + Math.max(set.min_booking_min, Math.min(dur, set.max_booking_min)));
  if (endM - startM < set.min_booking_min) endM = startM + set.min_booking_min;
  pickDefaultTimes(); draw();
}
let tlDrag = null;
const tlMin = (e) => { const box = $('#spTl'), r = $('#spTlRange').getBoundingClientRect(); const dur = endM - startM;
  return +box.dataset.open + ((e.clientX - r.left) / r.width) * +box.dataset.span - (tlDrag?.grab ?? dur / 2); };
$('#spTl').addEventListener('pointerdown', (e) => {
  if (e.target.id !== 'spTlRange') return;
  const box = $('#spTl'), r = e.target.getBoundingClientRect(), at0 = +box.dataset.open + ((e.clientX - r.left) / r.width) * +box.dataset.span;
  tlDrag = { grab: at0 >= startM && at0 <= endM ? at0 - startM : (endM - startM) / 2 };
  e.target.setPointerCapture(e.pointerId); setStart(tlMin(e));
});
$('#spTl').addEventListener('pointermove', (e) => { if (tlDrag) setStart(tlMin(e)); });
$('#spTl').addEventListener('pointerup', () => { tlDrag = null; });
$('#spTl').addEventListener('pointercancel', () => { tlDrag = null; });
$('#spTl').addEventListener('keydown', (e) => {
  if (e.target.id !== 'spTlRange') return;
  const d = { ArrowRight: 15, ArrowUp: 15, ArrowLeft: -15, ArrowDown: -15, PageUp: 60, PageDown: -60 }[e.key];
  if (d) { e.preventDefault(); setStart(startM + d); }
});

$('#spPlan').addEventListener('click', (e) => {
  const s = e.target.closest('button.sp-seat'); if (!s || s.disabled) return;
  if (s.classList.contains('mine')) { toast('Bu sandalye bu saatlerde zaten sizin.'); return; }
  if (!acc.session) return needLogin();
  const [tid, no] = s.dataset.seat.split('|').map(Number), t = tables.find((x) => x.id === tid);
  $('#spmTitle').textContent = 'Yer ayırt';
  $('#spmSub').textContent = `${room.venues.name} · ${room.name}`;
  $('#spmBody').innerHTML = `<div class="sp-confirm">
      <div><small>Masa</small><b>${esc(t.label)}</b></div><div><small>Sandalye</small><b>${no}</b></div>
      <div><small>Gün</small><b>${fDay(at(day, startM))}</b></div><div><small>Saat</small><b>${hm(startM)}–${hm(endM)} (${durTxt(endM - startM)})</b></div></div>
    <p class="muted" style="font-size:13px">Geldiğinizde masadaki QR kodu okutmayı unutmayın. Başlangıçtan sonra ${set.checkin_min} dakika içinde okutulmazsa yer boşalır ve “gelmedi” sayılır.</p>
    <div class="actions"><button class="btn lg ghost" type="button" data-close>Vazgeç</button><button class="btn lg" id="spOk" data-seat="${tid}|${no}">Yeri ayırt</button></div>`;
  modal.classList.add('open');
});
$('#spmBody').addEventListener('click', async (e) => {
  const b = e.target.closest('#spOk'); if (!b) return;
  const [tid, no] = b.dataset.seat.split('|').map(Number);
  b.disabled = true;
  const { error } = await sb.rpc('study_book', { p_table: tid, p_seat: no, p_start: at(day, startM).toISOString(), p_end: at(day, endM).toISOString() });
  b.disabled = false;
  if (error) { toast(errMsg(error), 'err'); refresh(true); return; }
  modal.classList.remove('open');
  toast('Yeriniz ayrıldı.');
  refresh(true); loadMine();
});
$('#spWait').addEventListener('click', async (e) => {
  if (!e.target.closest('#spJoin')) return;
  if (!acc.session) return needLogin();
  const { error } = await sb.rpc('study_wait_join', { p_room: room.id, p_start: at(day, startM).toISOString(), p_end: at(day, endM).toISOString() });
  if (error) return toast(errMsg(error), 'err');
  toast('Yedek listeye yazıldınız. Yer açılınca SMS ile haber verilecek.');
  refresh(true); loadMine();
});
$('#spMine').addEventListener('click', async (e) => {
  const c = e.target.closest('[data-cancel]'), w = e.target.closest('[data-wcancel]');
  if (c) {
    if (c.dataset.sure !== '1') { c.dataset.sure = '1'; c.textContent = 'Emin misiniz?'; setTimeout(() => { if (c.isConnected) { c.dataset.sure = ''; c.textContent = 'İptal et'; } }, 3000); return; }
    const { data, error } = await sb.rpc('study_cancel', { p_id: +c.dataset.cancel });
    if (error) return toast(errMsg(error), 'err');
    toast(data === 'birakti' ? 'Yeriniz bırakıldı. Teşekkürler!' : 'Rezervasyon iptal edildi.');
    refresh(true); loadMine();
  }
  if (w) {
    const { error } = await sb.rpc('study_wait_cancel', { p_id: +w.dataset.wcancel });
    if (error) return toast(errMsg(error), 'err');
    toast('Yedek listeden çıktınız.'); loadMine();
  }
});
window.addEventListener('hashchange', () => { const t = (location.hash.match(/^#giris-([a-f0-9]{8,64})$/) || [])[1]; if (t) checkin(t); });

load();
