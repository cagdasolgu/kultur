// 23 Nisan Müzik Stüdyosu — boş saat takvimi ve randevu talebi
import { sb, esc, $, errMsg, toast, mountChrome, initAccount } from './lib.js?v=100';

mountChrome('studyo');
const TZ = 'Europe/Istanbul';
const DAY = 864e5;
const pad = (n) => String(n).padStart(2, '0');
const tl = (n) => (n == null ? '' : Number(n).toLocaleString('tr-TR') + '₺');
const dKey = (d) => new Date(d).toLocaleDateString('sv-SE', { timeZone: TZ });
const at = (day, min) => new Date(`${day}T${pad(Math.floor(min / 60))}:${pad(min % 60)}:00+03:00`);   // Türkiye: sabit UTC+3
const hm = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
const toMin = (t) => { const [h, m] = String(t).split(':'); return +h * 60 + +m; };
const isoDow = (day) => ((new Date(`${day}T12:00:00+03:00`).getUTCDay() + 6) % 7) + 1;
const fmtLong = (day) => new Date(`${day}T12:00:00+03:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long', timeZone: TZ });
const STATUS = {
  bekliyor: ['Onay bekliyor', 'yedek'], onaylandi: ['Onaylandı', 'kayitli'], reddedildi: ['Reddedildi', 'iptal'],
  iptal: ['İptal edildi', 'iptal'], geldi: ['Kullanıldı', 'kayitli'], gelmedi: ['Gelinmedi', 'iptal'],
};

let acc = { session: null, profile: null };
let st = null, services = [], hours = [], closures = [], busy = [];
let svc = null, month = null, selDay = null;

const today = () => dKey(Date.now());
const lastDay = () => dKey(Date.now() + st.max_days_ahead * DAY);

async function load() {
  const [s, sv, h, c, a] = await Promise.all([
    sb.from('studio_settings').select('*').eq('id', 1).maybeSingle(),
    sb.from('studio_services').select('*').eq('is_active', true).order('sort').order('id'),
    sb.from('studio_hours').select('*').order('weekday'),
    sb.from('studio_closures').select('*').gte('day', today()).order('day'),
    initAccount(),
  ]);
  const err = s.error || sv.error || h.error || c.error;
  if (err) { $('#svcList').innerHTML = `<div class="empty">Yüklenemedi: ${esc(errMsg(err))}</div>`; return; }
  st = s.data; services = sv.data || []; hours = h.data || []; closures = c.data || []; acc = a;
  $('#stTitle').textContent = st.title;
  $('#stInfo').textContent = st.info || '';
  document.title = `${st.title} Randevu | Nilüfer Belediyesi Kültür ve Sanat`;
  $('#stClosed').style.display = st.is_open ? 'none' : '';
  svc = services[0] || null;
  month = today().slice(0, 7);
  await loadBusy();
  renderServices();
  selDay = firstFreeDay() || today();
  renderCal(); renderSlots();
  loadMine();
}

async function loadBusy() {
  const { data } = await sb.rpc('studio_busy', { p_from: today(), p_to: lastDay() });
  busy = (data || []).map((b) => ({ room: b.room, s: Date.parse(b.starts_at), e: Date.parse(b.ends_at) }));
}

/* ---------- Boş saat hesabı ---------- */
function slotsOf(day) {
  if (!svc || !st) return [];
  const h = hours.find((x) => x.weekday === isoDow(day));
  if (!h || !h.is_open || day < today() || day > lastDay()) return [];
  const open = toMin(h.opens), close = toMin(h.closes), dur = svc.duration_min, step = st.slot_minutes;
  const room = st.shared_rooms ? 'studyo' : svc.kind;
  const minStart = Date.now() + st.lead_hours * 3600e3;
  const dayClosures = closures.filter((c) => c.day === day);
  const out = [];
  for (let m = open; m + dur <= close; m += step) {
    const s = at(day, m).getTime(), e = s + dur * 60e3;
    let state = 'free';
    if (s < minStart) state = 'past';
    else if (dayClosures.some((c) => !c.starts || (m < toMin(c.ends) && m + dur > toMin(c.starts)))) state = 'off';
    else if (busy.some((b) => b.room === room && b.s < e && b.e > s)) state = 'full';
    out.push({ m, s, e, state });
  }
  return out;
}
function dayState(day) {
  if (day < today() || day > lastDay()) return 'out';
  const h = hours.find((x) => x.weekday === isoDow(day));
  if (!h || !h.is_open || closures.some((c) => c.day === day && !c.starts)) return 'off';
  const sl = slotsOf(day);
  const free = sl.filter((x) => x.state === 'free').length;
  return free ? 'free' : sl.some((x) => x.state === 'full') ? 'full' : 'off';
}
function firstFreeDay() {
  for (let i = 0; i <= st.max_days_ahead; i++) { const d = dKey(Date.now() + i * DAY); if (dayState(d) === 'free') return d; }
  return null;
}

/* ---------- Görünüm ---------- */
function renderServices() {
  $('#svcList').innerHTML = services.length ? services.map((s) => `
    <button class="svc ${svc?.id === s.id ? 'on' : ''}" data-svc="${s.id}" aria-pressed="${svc?.id === s.id}">
      <b>${esc(s.name)}</b><span>${s.kind === 'kayit' ? 'Kayıt' : 'Prova'} · ${s.duration_min / 60 >= 1 ? `${s.duration_min / 60} saat` : `${s.duration_min} dk`}</span>
      ${s.price != null ? `<em>${tl(s.price)}</em>` : ''}
    </button>`).join('') : '<div class="empty">Şu an randevuya açık hizmet yok.</div>';
}

function renderCal() {
  const [y, mo] = month.split('-').map(Number);
  const first = `${month}-01`;
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const lead = isoDow(first) - 1;
  $('#calMonth').textContent = new Date(`${first}T12:00:00+03:00`).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric', timeZone: TZ });
  let html = '<span class="cal-blank"></span>'.repeat(lead);
  for (let d = 1; d <= days; d++) {
    const day = `${month}-${pad(d)}`, s = dayState(day);
    const free = s === 'free' ? slotsOf(day).filter((x) => x.state === 'free').length : 0;
    html += `<button class="cal-day ${s} ${day === selDay ? 'on' : ''} ${day === today() ? 'today' : ''}" data-day="${day}" ${s === 'out' ? 'disabled' : ''}
      aria-label="${fmtLong(day)}${free ? `, ${free} boş saat` : ''}"><b>${d}</b>${free ? `<small>${free} boş</small>` : s === 'full' ? '<small>dolu</small>' : ''}</button>`;
  }
  $('#calDays').innerHTML = html;
  $('#calPrev').disabled = month <= today().slice(0, 7);
  $('#calNext').disabled = month >= lastDay().slice(0, 7);
}

function renderSlots() {
  if (!selDay) return;
  $('#slotDay').textContent = `${fmtLong(selDay)} · ${svc ? svc.name : ''}`;
  const h = hours.find((x) => x.weekday === isoDow(selDay));
  const sl = slotsOf(selDay);
  const allDay = closures.find((c) => c.day === selDay && !c.starts);
  if (!sl.length) {
    $('#slots').innerHTML = `<div class="empty">${allDay ? `Stüdyo bu gün kapalı${allDay.reason ? ` (${esc(allDay.reason)})` : ''}.` : !h?.is_open ? 'Stüdyo bu gün kapalı.' : 'Bu gün için randevu alınamıyor.'}</div>`;
    return;
  }
  $('#slots').innerHTML = sl.map((x) => `<button class="slot ${x.state}" data-slot="${x.s}" ${x.state === 'free' && st.is_open ? '' : 'disabled'}>
      <b>${hm(x.m)}–${hm(x.m + svc.duration_min)}</b><small>${{ free: 'Boş', full: 'Dolu', past: 'Geçti', off: 'Kapalı' }[x.state]}</small></button>`).join('');
}

/* ---------- Etkileşim ---------- */
$('#svcList').addEventListener('click', (e) => {
  const b = e.target.closest('[data-svc]'); if (!b) return;
  svc = services.find((s) => s.id === +b.dataset.svc);
  renderServices(); renderCal(); renderSlots();
});
$('#calDays').addEventListener('click', (e) => {
  const b = e.target.closest('[data-day]'); if (!b || b.disabled) return;
  selDay = b.dataset.day; renderCal(); renderSlots();
  if (innerWidth < 900) $('#slots').scrollIntoView({ behavior: 'smooth', block: 'start' });
});
const shiftMonth = (n) => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  month = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
  renderCal();
};
$('#calPrev').addEventListener('click', () => shiftMonth(-1));
$('#calNext').addEventListener('click', () => shiftMonth(1));
$('#slots').addEventListener('click', (e) => { const b = e.target.closest('[data-slot]'); if (b && !b.disabled) openBook(+b.dataset.slot); });

/* ---------- Randevu formu ---------- */
const modal = $('#bookModal');
modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('[data-close]')) modal.classList.remove('open'); });
document.addEventListener('keydown', (e) => e.key === 'Escape' && modal.classList.remove('open'));

function openBook(startMs) {
  const start = new Date(startMs), end = new Date(startMs + svc.duration_min * 60e3);
  const time = `${start.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: TZ })}–${end.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: TZ })}`;
  $('#bSub').textContent = `${svc.name} · ${fmtLong(dKey(start))} · ${time}${svc.price != null ? ` · ${tl(svc.price)}` : ''}`;
  const p = acc.profile;
  if (!acc.session) {
    $('#bBody').innerHTML = `<p class="muted" style="margin-top:12px">Randevu talebi için giriş yapmanız gerekir. Hesabınız yoksa birkaç dakikada üye olabilirsiniz.</p>
      <div class="actions"><a class="btn lg ghost" href="giris.html?tab=signup&next=${encodeURIComponent('studyo.html')}">Üye Ol</a><a class="btn lg" href="giris.html?next=${encodeURIComponent('studyo.html')}">Giriş Yap</a></div>`;
  } else if (!(p?.first_name && p?.last_name && p?.phone && p?.birth_date)) {
    $('#bBody').innerHTML = `<p class="muted" style="margin-top:12px">Randevu için profilinizde ad, soyad, cep telefonu ve doğum tarihi dolu olmalı.</p>
      <div class="actions"><a class="btn lg" href="hesabim.html">Profilimi tamamla</a></div>`;
  } else {
    const link = (u, t) => u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${t}</a>` : t;
    $('#bBody').innerHTML = `<form id="bForm" novalidate>
      <div class="info" style="margin-top:12px">${esc(p.first_name)} ${esc(p.last_name)} · ${esc(p.phone)}<br><span class="muted" style="font-size:12px">İletişim bilgileriniz profilinizden alınır.</span></div>
      <label for="bPeople">Kullanacak kişi sayısı</label>
      <input id="bPeople" type="number" min="1" max="${st.max_people}" value="1" required>
      <label>Kullanılacak enstrümanlar</label>
      <div class="inst">${st.instruments.map((i, k) => `<label class="check" style="margin:0"><input type="checkbox" name="inst" value="${esc(i)}" id="inst${k}"> ${esc(i)}</label>`).join('')}</div>
      <label for="bNote">Not (isteğe bağlı)</label>
      <textarea id="bNote" maxlength="500" rows="2" placeholder="Grup adı, kayıt için ek ihtiyaçlar…"></textarea>
      <label class="check consent"><input type="checkbox" id="bAccept">
        <span>${link(st.terms_url, 'Stüdyo Kullanım Sözleşmesi')}’ni, ${link(st.kvkk_url, 'KVKK Açık Rıza Beyan Formu')}’nu ve ${link(st.taahhut_url, 'KVKK Taahhütnamesi')}’ni okudum, kabul ediyorum.</span></label>
      <p class="err" id="bErr"></p>
      <div class="actions"><button class="btn lg ghost" type="button" data-close>Vazgeç</button><button class="btn lg" type="submit" id="bSend">Randevu Talebi Gönder</button></div>
      <p class="muted" style="font-size:12px;margin-top:10px">Talebiniz stüdyo görevlisi tarafından onaylandığında randevunuz kesinleşir; durumunu “Stüdyo randevularım” bölümünden izleyebilirsiniz.</p>
    </form>`;
    $('#bForm').addEventListener('submit', (e) => { e.preventDefault(); sendBook(startMs); });
  }
  modal.classList.add('open');
}

async function sendBook(startMs) {
  const err = (m) => { $('#bErr').textContent = m; };
  const people = +$('#bPeople').value;
  if (!(people >= 1 && people <= st.max_people)) return err(`Kişi sayısı 1 ile ${st.max_people} arasında olmalı.`);
  if (!$('#bAccept').checked) return err('Devam etmek için sözleşme ve KVKK metinlerini onaylayın.');
  const btn = $('#bSend'); btn.disabled = true; btn.textContent = 'Gönderiliyor…';
  const { error } = await sb.rpc('book_studio', {
    p_service: svc.id, p_start: new Date(startMs).toISOString(), p_people: people,
    p_instruments: [...document.querySelectorAll('input[name=inst]:checked')].map((i) => i.value),
    p_note: $('#bNote').value, p_accept: true,
  });
  btn.disabled = false; btn.textContent = 'Randevu Talebi Gönder';
  if (error) { err(errMsg(error)); await loadBusy(); renderCal(); renderSlots(); return; }
  modal.classList.remove('open');
  toast('Randevu talebiniz alındı. Onaylandığında randevunuz kesinleşir.');
  await loadBusy(); renderCal(); renderSlots(); loadMine();
}

/* ---------- Randevularım ---------- */
async function loadMine() {
  if (!acc.session) return;
  const { data } = await sb.from('studio_bookings').select('id,service_name,starts_at,ends_at,people,price,status,admin_note')
    .eq('user_id', acc.session.user.id).gte('ends_at', new Date(Date.now() - 30 * DAY).toISOString()).order('starts_at', { ascending: false });
  const list = data || [];
  $('#mineBox').style.display = list.length ? '' : 'none';
  const t = (d) => new Date(d).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
  $('#mine').innerHTML = list.map((b) => {
    const [label, cls] = STATUS[b.status] || [b.status, ''];
    const can = ['bekliyor', 'onaylandi'].includes(b.status) && Date.parse(b.starts_at) > Date.now();
    return `<div class="mine-row">
      <div><b>${esc(b.service_name)}</b> <span class="status ${cls}">${label}</span>
        <div class="muted" style="font-size:12px">${fmtLong(dKey(b.starts_at))} · ${t(b.starts_at)}–${t(b.ends_at)} · ${b.people} kişi${b.price != null ? ` · ${tl(b.price)}` : ''}</div>
        ${b.admin_note ? `<div class="muted" style="font-size:12px">Not: ${esc(b.admin_note)}</div>` : ''}</div>
      ${can ? `<button class="btn sm ghost" data-cancel="${b.id}">İptal et</button>` : ''}</div>`;
  }).join('');
}
$('#mine').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-cancel]'); if (!b) return;
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Emin misiniz?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = 'İptal et'; }, 4000); return; }
  b.disabled = true;
  const { error } = await sb.rpc('cancel_studio_booking', { p_id: +b.dataset.cancel });
  if (error) return toast(errMsg(error), 'err');
  toast('Randevunuz iptal edildi.');
  await loadBusy(); renderCal(); renderSlots(); loadMine();
});

load();
