// Çalışma alanı yönetimi — kütüphane personeli
import { sb, esc, $, errMsg, toast, mountChrome, initAccount, qrDataUrl } from './lib.js?v=101';
import { planHtml, freeSpot, MARGIN } from './calisma-plan.js?v=101';

mountChrome('calisma');
const TZ = 'Europe/Istanbul';
const dKey = (d) => new Date(d).toLocaleDateString('sv-SE', { timeZone: TZ });
const fTime = (d) => new Date(d).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
const fDT = (d) => new Date(d).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: TZ });
const ST = { aktif: ['Giriş bekleniyor', 'yedek'], giris: ['Geldi', 'kayitli'], bitti: ['Tamamlandı', 'kayitli'], iptal: ['İptal', 'iptal'], gelmedi: ['Gelmedi', 'iptal'], birakti: ['Erken bıraktı', 'iptal'] };
const WD = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
const snap = (v) => Math.round(v / 10) * 10;

let acc = null, rooms = [], venues = [], room = null, set = null, hours = [], tables = [];
let view = 'day', day = dKey(Date.now()), selT = null;

async function init() {
  acc = await initAccount();
  const { data: ok } = acc.session ? await sb.rpc('is_study_staff') : { data: false };
  if (!ok) { $('#denied').style.display = ''; return; }
  $('#app').style.display = '';
  if (acc.isAdmin || acc.isStaff) $('#toPanel').style.display = '';
  if (acc.isAdmin) $('#smStaffBtn').style.display = '';
  await loadRooms();
}

async function loadRooms(keep) {
  const [r, v] = await Promise.all([sb.rpc('study_my_rooms'), sb.rpc('study_my_venues')]);
  rooms = r.data || []; venues = v.data || [];
  $('#smRoom').innerHTML = rooms.length
    ? rooms.map((x) => `<option value="${x.room_id}">${esc(x.venue_name)} — ${esc(x.room_name)}${x.study_open ? '' : ' (kapalı)'}</option>`).join('')
    : '<option value="">Henüz çalışma odası yok</option>';
  const want = keep || +localStorage.getItem('smRoom') || 0;
  room = rooms.find((x) => x.room_id === want) || rooms[0] || null;
  if (room) $('#smRoom').value = room.room_id;
  await loadRoom();
}

async function loadRoom() {
  $('#smOpenWrap').style.display = room ? '' : 'none';
  if (!room) { set = null; tables = []; render(); return; }
  try { localStorage.setItem('smRoom', room.room_id); } catch { /* yok say */ }
  $('#smOpen').checked = room.study_open;
  $('#smPublic').href = `calisma.html?oda=${room.room_id}`;
  const [s, h, t] = await Promise.all([
    sb.from('study_settings').select('*').eq('room_id', room.room_id).maybeSingle(),
    sb.from('study_hours').select('*').eq('room_id', room.room_id).order('weekday'),
    sb.from('study_tables').select('id,room_id,label,shape,seats,x,y,w,h,is_active').eq('room_id', room.room_id).order('label'),
  ]);
  set = s.data; hours = h.data || []; tables = t.data || [];
  if (set) await fitTables();
  render();
}

/** Plan dışında kalan masaları boş bir yere taşır (gerekirse planı uzatır) ve kaydeder */
async function fitTables() {
  const out = tables.filter((t) => t.x < 0 || t.y < 0 || t.x + t.w > set.plan_w || t.y + t.h > set.plan_h);
  if (!out.length) return 0;
  const inside = tables.filter((t) => !out.includes(t));
  for (const t of out) {
    t.w = Math.min(t.w, set.plan_w - 2 * MARGIN); t.h = Math.min(t.h, 1200);
    let p = freeSpot(inside, set.plan_w, set.plan_h, t.w, t.h);
    if (!p) {
      const nh = Math.min(3000, set.plan_h + t.h + 2 * MARGIN);
      await sb.from('study_settings').update({ plan_h: nh }).eq('room_id', room.room_id);
      set.plan_h = nh;
      p = freeSpot(inside, set.plan_w, set.plan_h, t.w, t.h) || { x: MARGIN, y: Math.max(MARGIN, set.plan_h - t.h - MARGIN) };
    }
    Object.assign(t, p);
    await sb.from('study_tables').update({ x: t.x, y: t.y, w: t.w }).eq('id', t.id);
    inside.push(t);
  }
  toast(`${out.length} masa plan dışında kalmıştı; boş yerlere taşındı.`);
  return out.length;
}
const nextLabel = () => { let n = tables.length + 1; const used = new Set(tables.map((t) => t.label)); while (used.has(`M${n}`)) n++; return `M${n}`; };

function render() {
  document.querySelectorAll('#smView button').forEach((b) => b.classList.toggle('on', b.dataset.v === view));
  const body = $('#smBody');
  if (view === 'staff') return renderStaff(body);
  if (view === 'bans') return renderBans(body);
  if (!room) { body.innerHTML = '<div class="empty">Önce “+ Çalışma alanı ekle” ile bir tesise (kütüphane, Pancar Deposu…) çalışma odası ekleyin.</div>'; return; }
  if (!set) { body.innerHTML = '<div class="empty">Bu oda rezervasyona kapalı. Yukarıdan “Rezervasyona açık” işaretleyin.</div>'; return; }
  if (view === 'day') return renderDay(body);
  if (view === 'plan') return renderPlan(body);
  if (view === 'rules') return renderRules(body);
  if (view === 'wait') return renderWait(body);
}

/* ---------- Rezervasyonlar ---------- */
async function renderDay(body) {
  body.innerHTML = '<p class="muted">Yükleniyor…</p>';
  const from = new Date(`${day}T00:00:00+03:00`), to = new Date(from.getTime() + 864e5);
  const { data, error } = await sb.rpc('study_staff_bookings', { p_room: room.room_id, p_from: from.toISOString(), p_to: to.toISOString() });
  if (error) { body.innerHTML = `<p class="err">${esc(errMsg(error))}</p>`; return; }
  const list = data || [], now = Date.now();
  const live = list.filter((b) => ['aktif', 'giris'].includes(b.status) && Date.parse(b.starts_at) <= now && Date.parse(b.ends_at) > now);
  const total = tables.filter((t) => t.is_active).reduce((n, t) => n + t.seats, 0);
  const cnt = (s) => list.filter((b) => b.status === s).length;
  const state = (t, no) => { const b = live.find((x) => x.table_id === t.id && x.seat_no === no); return b ? (b.status === 'giris' ? 'mine' : 'wait') : 'free'; };
  body.innerHTML = `
    <div class="sp-tools"><input type="date" id="smDay" value="${day}"><button class="btn sm ghost" id="smToday">Bugün</button>
      <span class="muted" style="font-size:13px">${list.length} rezervasyon · ${cnt('giris') + cnt('bitti')} geldi · ${cnt('gelmedi')} gelmedi · ${cnt('iptal') + cnt('birakti')} iptal/bıraktı</span></div>
    ${day === dKey(now) ? `<div class="sp-head"><b>Şu an: ${live.length} / ${total} sandalye dolu</b><span class="sp-legend"><span><i class="sp-dot mine"></i>Geldi</span><span><i class="sp-dot wait"></i>Giriş bekleniyor</span><span><i class="sp-dot free"></i>Boş</span></span></div>
      ${tables.length ? `<div class="sp-now">${planHtml(tables.filter((t) => t.is_active), set.plan_w, set.plan_h, state)}</div>` : ''}` : ''}
    <div class="table-wrap" style="margin-top:14px"><table class="sp-tbl">
      <thead><tr><th>Saat</th><th>Yer</th><th>Kişi</th><th>Durum</th><th></th></tr></thead>
      <tbody>${list.map((b) => `<tr>
        <td><b>${fTime(b.starts_at)}–${fTime(b.ends_at)}</b></td>
        <td>${esc(b.table_label)} · ${b.seat_no}${b.from_waitlist ? ' <small class="muted">(yedekten)</small>' : ''}</td>
        <td>${esc(b.full_name)}${b.phone ? `<br><a href="tel:${esc(b.phone)}" class="muted">${esc(b.phone)}</a>` : ''}</td>
        <td><span class="status ${ST[b.status][1]}">${ST[b.status][0]}</span>${b.checked_in_at ? `<br><small class="muted">${fTime(b.checked_in_at)}</small>` : ''}</td>
        <td style="white-space:nowrap">${b.status === 'aktif' && Date.parse(b.ends_at) > now ? `<button class="btn sm" data-ci="${b.id}">Geldi</button> ` : ''}${['aktif', 'giris'].includes(b.status) && Date.parse(b.ends_at) > now ? `<button class="btn sm ghost" data-bc="${b.id}">${Date.parse(b.starts_at) <= now ? 'Bitir' : 'İptal'}</button>` : ''}</td></tr>`).join('')
      || '<tr><td colspan="5" class="empty">Bu gün için rezervasyon yok.</td></tr>'}</tbody></table></div>`;
}

/* ---------- Kat planı düzenleyici ---------- */
function renderPlan(body) {
  const t = tables.find((x) => x.id === selT);
  const total = tables.filter((x) => x.is_active).reduce((n, x) => n + x.seats, 0);
  body.innerHTML = `
    <div class="sp-tools"><button class="btn sm" id="smAddT">+ Masa ekle</button><button class="btn sm ghost" id="smQr">QR kodlarını yazdır</button>
      <span class="muted" style="font-size:13px">${tables.length} masa · ${total} sandalye. Masaları sürükleyerek yerleştirin; düzenlemek için masaya tıklayın.</span></div>
    <div class="sp-edit">
      <div id="smPlan">${planHtml(tables, set.plan_w, set.plan_h, undefined, { editable: true, selected: selT })}</div>
      <div class="panel sp-tform">${t ? `
        <h3>${esc(t.label)} masası</h3>
        <label>Masa adı<input id="tfLabel" maxlength="30" value="${esc(t.label)}"></label>
        <div class="row"><label>Sandalye<input id="tfSeats" type="number" min="1" max="16" value="${t.seats}"></label>
          <label>Biçim<select id="tfShape"><option value="rect" ${t.shape === 'rect' ? 'selected' : ''}>Dikdörtgen</option><option value="round" ${t.shape === 'round' ? 'selected' : ''}>Yuvarlak</option></select></label></div>
        <div class="row"><label>Genişlik<input id="tfW" type="number" min="40" max="1200" step="10" value="${t.w}"></label><label>Derinlik<input id="tfH" type="number" min="40" max="1200" step="10" value="${t.h}"></label></div>
        <label class="sp-check"><input type="checkbox" id="tfActive" ${t.is_active ? 'checked' : ''}> Kullanımda (işaret kaldırılırsa rezervasyona kapanır)</label>
        <div class="actions"><button class="btn sm danger" id="tfDel">Sil</button><button class="btn sm ghost" id="tfRot">Döndür</button><button class="btn sm" id="tfSave">Kaydet</button></div>`
      : '<p class="muted">Düzenlemek için plandaki bir masaya tıklayın.</p>'}
        <hr><h4>Oda ölçüsü</h4>
        <div class="row"><label>En<input id="pfW" type="number" min="300" max="3000" step="50" value="${set.plan_w}"></label><label>Boy<input id="pfH" type="number" min="200" max="3000" step="50" value="${set.plan_h}"></label></div>
        <button class="btn sm ghost" id="pfSave">Ölçüyü kaydet</button>
      </div>
    </div>`;
  bindDrag();
}

function bindDrag() {
  const plan = $('#smPlan .sp-plan'); if (!plan) return;
  let drag = null;
  plan.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.sp-table'); if (!el) return;
    const t = tables.find((x) => x.id === +el.dataset.t); const r = plan.getBoundingClientRect();
    drag = { el, t, r, sx: e.clientX, sy: e.clientY, x0: t.x, y0: t.y, moved: false };
    el.setPointerCapture(e.pointerId);
  });
  plan.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = ((e.clientX - drag.sx) / drag.r.width) * set.plan_w, dy = ((e.clientY - drag.sy) / drag.r.height) * set.plan_h;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    if (!drag.moved) return;
    drag.t.x = Math.max(0, Math.min(set.plan_w - drag.t.w, snap(drag.x0 + dx)));
    drag.t.y = Math.max(0, Math.min(set.plan_h - drag.t.h, snap(drag.y0 + dy)));
    const px = ((drag.t.x - drag.x0) / set.plan_w) * drag.r.width, py = ((drag.t.y - drag.y0) / set.plan_h) * drag.r.height;
    plan.querySelectorAll(`[data-t="${drag.t.id}"],[data-seat^="${drag.t.id}|"]`).forEach((el) => { el.style.transform = `translate(${px}px,${py}px)`; });
  });
  const end = async () => {
    if (!drag) return;
    const d = drag; drag = null;
    if (!d.moved) { selT = d.t.id; renderPlan($('#smBody')); return; }
    const { error } = await sb.from('study_tables').update({ x: d.t.x, y: d.t.y }).eq('id', d.t.id);
    if (error) toast(errMsg(error), 'err');
    renderPlan($('#smBody'));
  };
  plan.addEventListener('pointerup', end);
  plan.addEventListener('pointercancel', end);
}

async function printQr() {
  const { data, error } = await sb.rpc('study_table_tokens', { p_room: room.room_id });
  if (error) return toast(errMsg(error), 'err');
  const base = new URL('calisma.html', location.href).href;
  const cards = await Promise.all((data || []).map(async (t) => `<div class="c"><img src="${await qrDataUrl(`${base}#giris-${t.token}`, 360)}" alt=""><b>${esc(t.label)}</b><span>${esc(room.room_name)} · ${esc(room.venue_name)}</span><small>Rezervasyonunuzu onaylamak için telefonunuzla okutun</small></div>`));
  const w = window.open('', '_blank');
  if (!w) return toast('Açılır pencere engellendi.', 'err');
  w.document.write(`<!DOCTYPE html><html lang="tr"><head><meta charset="UTF-8"><title>QR kodları — ${esc(room.room_name)}</title><style>
    body{font-family:"Ubuntu Sans",Arial,sans-serif;margin:20px}.g{display:grid;grid-template-columns:repeat(2,1fr);gap:16px}
    .c{border:2px solid #0092a8;border-radius:16px;padding:18px;text-align:center;break-inside:avoid;display:flex;flex-direction:column;align-items:center;gap:6px}
    .c img{width:62%}.c b{font-size:34px;color:#0092a8}.c span{font-size:14px;color:#334155}.c small{font-size:12px;color:#64748b}
    @media print{body{margin:0}}</style></head><body><div class="g">${cards.join('')}</div><script>setTimeout(()=>print(),400)<\/script></body></html>`);
  w.document.close();
}

/* ---------- Kurallar ---------- */
function renderRules(body) {
  const s = set;
  const n = (id, v, min, max, lbl, hint = '') => `<label>${lbl}<input id="${id}" type="number" min="${min}" max="${max}" value="${v}">${hint ? `<small class="muted">${hint}</small>` : ''}</label>`;
  body.innerHTML = `<div class="sp-rules-grid">
    <div class="panel"><h3>Rezervasyon biçimi</h3>
      <div class="sp-modes">
        <label class="sp-mode"><input type="radio" name="rfMode" value="serbest" ${s.booking_mode !== 'dilim' ? 'checked' : ''}><b>Serbest saat</b><small>Kişi başlangıç ve bitiş saatini kendisi seçer (15 dakikalık adımlarla, aşağıdaki en kısa / en uzun süre sınırlarıyla).</small></label>
        <label class="sp-mode"><input type="radio" name="rfMode" value="dilim" ${s.booking_mode === 'dilim' ? 'checked' : ''}><b>Sabit zaman dilimleri</b><small>Kişi yalnız sizin tanımladığınız dilimlerden birini seçer (ör. sabah / öğleden sonra / akşam).</small></label>
      </div>
      <div id="rfSlots" style="${s.booking_mode === 'dilim' ? '' : 'display:none'}">
        <table class="sp-hours"><thead><tr><th>Dilim adı</th><th>Başlangıç</th><th>Bitiş</th><th></th></tr></thead><tbody>
        ${(s.slots || []).map((x) => slotRow(x)).join('')}</tbody></table>
        <button class="btn sm ghost" type="button" id="rfSlotAdd">+ Dilim ekle</button>
      </div>
      <h3 style="margin-top:18px">Kota ve kurallar</h3>
      <div class="row">${n('rfMax', s.max_booking_min / 60, 0.5, 12, 'Tek rezervasyon en fazla (saat)')}${n('rfMin', s.min_booking_min, 15, 240, 'En kısa süre (dakika)')}</div>
      <div class="row">${n('rfWeek', s.week_hours, 1, 80, 'Haftalık toplam (saat)', 'Kişi başı, Pazartesi–Pazar')}${n('rfAhead', s.days_ahead, 0, 30, 'Kaç gün sonrasına', '0 = yalnız bugün')}</div>
      <div class="row">${n('rfCi', s.checkin_min, 5, 90, 'QR okutma süresi (dakika)', 'Başlangıçtan sonra; okutulmazsa yer boşalır')}</div>
      <h4>Gelmeyenlere ceza</h4>
      <div class="row">${n('rfNs', s.noshow_limit, 1, 20, 'Gelmeme sayısı')}${n('rfNsW', s.noshow_window_days, 1, 365, 'Kaç gün içinde')}${n('rfBan', s.ban_days, 1, 90, 'Yasak süresi (gün)')}</div>
      <label>Kullanıcılara not<textarea id="rfInfo" maxlength="1000" rows="3" placeholder="ör. Çalışma salonunda sessizlik kuralına uyunuz.">${esc(s.info || '')}</textarea></label>
      <div class="actions"><button class="btn" id="rfSave">Kaydet</button></div>
    </div>
    <div class="panel"><h3>Açık saatler</h3>
      <table class="sp-hours"><tbody>${hours.map((h) => `<tr data-wd="${h.weekday}"><td><label class="sp-check"><input type="checkbox" data-f="is_open" ${h.is_open ? 'checked' : ''}> ${WD[h.weekday - 1]}</label></td>
        <td><input type="time" step="900" data-f="opens" value="${h.opens.slice(0, 5)}"></td><td><input type="time" step="900" data-f="closes" value="${h.closes.slice(0, 5)}"></td></tr>`).join('')}</tbody></table>
      <div class="actions"><button class="btn" id="hfSave">Saatleri kaydet</button></div>
    </div></div>`;
}

function slotRow(x) {
  return `<tr><td><input data-s="label" maxlength="30" value="${esc(x.label || '')}" placeholder="ör. Sabah"></td>
    <td><input type="time" step="900" data-s="start" value="${esc(x.start)}"></td><td><input type="time" step="900" data-s="end" value="${esc(x.end)}"></td>
    <td><button class="btn sm ghost" type="button" data-slotdel aria-label="Dilimi sil">×</button></td></tr>`;
}

/* ---------- Yedek liste ---------- */
async function renderWait(body) {
  const { data, error } = await sb.rpc('study_staff_waitlist', { p_room: room.room_id });
  if (error) { body.innerHTML = `<p class="err">${esc(errMsg(error))}</p>`; return; }
  body.innerHTML = `<p class="muted" style="font-size:13px">Bir yer boşaldığında sıradaki kişiye uygun boş sandalye otomatik verilir ve SMS gönderilir.</p>
    <div class="table-wrap"><table class="sp-tbl"><thead><tr><th>Sıra</th><th>İstenen saat</th><th>Kişi</th><th>Yazıldığı an</th></tr></thead><tbody>
    ${(data || []).map((w, i) => `<tr><td>${i + 1}</td><td><b>${fDT(w.starts_at)}–${fTime(w.ends_at)}</b></td><td>${esc(w.full_name)}${w.phone ? `<br><small class="muted">${esc(w.phone)}</small>` : ''}</td><td>${fDT(w.created_at)}</td></tr>`).join('')
    || '<tr><td colspan="4" class="empty">Yedek listede bekleyen yok.</td></tr>'}</tbody></table></div>`;
}

/* ---------- Cezalar ---------- */
async function renderBans(body) {
  const { data, error } = await sb.rpc('study_ban_list');
  if (error) { body.innerHTML = `<p class="err">${esc(errMsg(error))}</p>`; return; }
  const now = Date.now();
  body.innerHTML = `<div class="panel" style="margin-bottom:14px"><h3>Elle yasak ekle</h3>
      <div class="sp-tools"><input id="bnLogin" placeholder="Cep telefonu ya da e-posta" style="max-width:240px"><input id="bnDays" type="number" min="1" max="365" value="7" style="width:90px" title="Gün"><input id="bnReason" placeholder="Gerekçe" maxlength="300" style="flex:1;min-width:180px"><button class="btn sm" id="bnAdd">Yasakla</button></div>
      <small class="muted">Gelmeme sınırını aşanlar otomatik yasaklanır. Yasaklanan kişinin gelecekteki rezervasyonları iptal edilir.</small></div>
    <div class="table-wrap"><table class="sp-tbl"><thead><tr><th>Kişi</th><th>Bitiş</th><th>Gerekçe</th><th></th></tr></thead><tbody>
    ${(data || []).map((b) => { const act = Date.parse(b.until) > now; return `<tr${act ? '' : ' class="muted"'}><td>${esc(b.full_name)}${b.phone ? `<br><small class="muted">${esc(b.phone)}</small>` : ''}</td>
      <td>${fDT(b.until)}${act ? '' : '<br><small>bitti</small>'}</td><td>${esc(b.reason)}${b.auto ? ' <small class="muted">(otomatik)</small>' : ''}</td>
      <td>${act ? `<button class="btn sm ghost" data-lift="${b.id}">Kaldır</button>` : ''}</td></tr>`; }).join('')
    || '<tr><td colspan="4" class="empty">Yasaklı kişi yok.</td></tr>'}</tbody></table></div>`;
}

/* ---------- Yetkiler (genel yönetici) ---------- */
async function renderStaff(body) {
  const [{ data, error }, v] = await Promise.all([sb.rpc('study_staff_list'), sb.from('venues').select('id,name').eq('is_active', true).order('name')]);
  if (error) { body.innerHTML = `<p class="err">${esc(errMsg(error))}</p>`; return; }
  body.innerHTML = `<div class="panel" style="margin-bottom:14px"><h3>Personel ekle</h3>
      <div class="sp-tools"><input id="stLogin" placeholder="Cep telefonu ya da e-posta" style="max-width:240px"><select id="stVenue"><option value="">Tüm tesisler</option>${(v.data || []).map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select><button class="btn sm" id="stAdd">Yetki ver</button></div>
      <small class="muted">Personel yalnız yetkili olduğu tesisin çalışma odalarını, planını, kurallarını ve rezervasyonlarını yönetir. Kişinin önce siteye üye olması gerekir.</small></div>
    <div class="table-wrap"><table class="sp-tbl"><thead><tr><th>Kişi</th><th>Tesis</th><th></th></tr></thead><tbody>
    ${(data || []).map((s) => `<tr><td>${esc(s.full_name)}<br><small class="muted">${esc(s.login)}</small></td><td>${esc(s.venue_name || 'Tüm tesisler')}</td><td><button class="btn sm ghost" data-sdel="${s.id}">Kaldır</button></td></tr>`).join('')
    || '<tr><td colspan="3" class="empty">Henüz personel yetkisi verilmedi.</td></tr>'}</tbody></table></div>`;
}

/* ---------- Olaylar ---------- */
const modal = $('#smModal');
modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('[data-close]')) modal.classList.remove('open'); });

$('#smRoom').addEventListener('change', (e) => { room = rooms.find((x) => x.room_id === +e.target.value) || null; selT = null; loadRoom(); });
$('#smView').addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; view = b.dataset.v; render(); });
$('#smOpen').addEventListener('change', async (e) => {
  const { error } = await sb.rpc('study_set_open', { p_room: room.room_id, p_open: e.target.checked });
  if (error) { e.target.checked = !e.target.checked; return toast(errMsg(error), 'err'); }
  toast(e.target.checked ? 'Oda rezervasyona açıldı.' : 'Oda rezervasyona kapatıldı.');
  loadRooms(room.room_id);
});
$('#smAddRoom').addEventListener('click', async () => {
  if (!venues.length) return toast('Yetkili olduğunuz tesis yok.', 'err');
  $('#smmTitle').textContent = 'Çalışma alanı ekle'; $('#smmSub').textContent = 'Kütüphane, Pancar Deposu ya da herhangi bir tesis olabilir. Oda eklenince rezervasyona açılır; ardından kat planını hazırlayın.';
  $('#smmBody').innerHTML = `<form id="raForm"><label>Tesis<select id="raVenue">${venues.map((v) => `<option value="${v.venue_id}" ${room?.venue_id === v.venue_id ? 'selected' : ''}>${esc(v.venue_name)}</option>`).join('')}</select></label>
    <label>Oda<select id="raExist"></select></label>
    <label id="raNameWrap">Yeni oda adı<input id="raName" maxlength="120" placeholder="ör. Çalışma Salonu, 1. Kat Okuma Salonu"></label>
    <div class="actions"><button class="btn ghost" type="button" data-close>Vazgeç</button><button class="btn" type="submit">Ekle</button></div></form>`;
  modal.classList.add('open');
  await fillExisting();
});
async function fillExisting() {
  const { data } = await sb.rpc('study_venue_rooms', { p_venue: +$('#raVenue').value });
  $('#raExist').innerHTML = `<option value="">+ Yeni oda oluştur</option>${(data || []).map((r) => `<option value="${r.room_id}">${esc(r.room_name)} (mevcut oda)</option>`).join('')}`;
  $('#raNameWrap').style.display = '';
}
$('#smmBody').addEventListener('change', (e) => {
  if (e.target.id === 'raVenue') fillExisting();
  if (e.target.id === 'raExist') $('#raNameWrap').style.display = e.target.value ? 'none' : '';
});
$('#smmBody').addEventListener('submit', async (e) => {
  if (e.target.id !== 'raForm') return;
  e.preventDefault();
  const exist = +$('#raExist').value;
  let rid = exist;
  if (exist) {
    const { error } = await sb.rpc('study_set_open', { p_room: exist, p_open: true });
    if (error) return toast(errMsg(error), 'err');
  } else {
    const { data, error } = await sb.rpc('study_add_room', { p_venue: +$('#raVenue').value, p_name: $('#raName').value });
    if (error) return toast(errMsg(error), 'err');
    rid = data;
  }
  modal.classList.remove('open'); toast('Çalışma alanı eklendi.'); view = 'plan';
  await loadRooms(rid);
});

$('#smBody').addEventListener('change', (e) => {
  if (e.target.id === 'smDay') { day = e.target.value || dKey(Date.now()); render(); }
  if (e.target.name === 'rfMode') $('#rfSlots').style.display = e.target.value === 'dilim' ? '' : 'none';
});
$('#smBody').addEventListener('click', async (e) => {
  const id = e.target.id, b = e.target.closest('button');
  if (id === 'smToday') { day = dKey(Date.now()); return render(); }
  if (b?.dataset.ci) {
    const { error } = await sb.rpc('study_staff_checkin', { p_id: +b.dataset.ci });
    if (error) return toast(errMsg(error), 'err');
    toast('Giriş onaylandı.'); return render();
  }
  if (b?.dataset.bc) {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Emin misiniz?'; return; }
    const { error } = await sb.rpc('study_cancel', { p_id: +b.dataset.bc });
    if (error) return toast(errMsg(error), 'err');
    toast('Rezervasyon sonlandırıldı.'); return render();
  }
  if (id === 'smAddT') {
    const w = 160, h = 80;
    let p = freeSpot(tables, set.plan_w, set.plan_h, w, h);
    if (!p) {   // yer yoksa planı aşağı doğru uzat
      const nh = Math.min(3000, set.plan_h + h + 2 * MARGIN);
      const { error: e1 } = await sb.from('study_settings').update({ plan_h: nh }).eq('room_id', room.room_id);
      if (e1) return toast(errMsg(e1), 'err');
      set.plan_h = nh; p = freeSpot(tables, set.plan_w, set.plan_h, w, h) || { x: MARGIN, y: nh - h - MARGIN };
    }
    const { data, error } = await sb.from('study_tables').insert({ room_id: room.room_id, label: nextLabel(), seats: 4, x: p.x, y: p.y, w, h }).select('id,room_id,label,shape,seats,x,y,w,h,is_active').single();
    if (error) return toast(errMsg(error), 'err');
    tables.push(data); selT = data.id; return renderPlan($('#smBody'));
  }
  if (id === 'smQr') return printQr();
  if (id === 'tfSave' || id === 'tfRot') {
    const t = tables.find((x) => x.id === selT);
    const patch = { label: $('#tfLabel').value.trim() || t.label, seats: Math.min(16, Math.max(1, +$('#tfSeats').value || 1)), shape: $('#tfShape').value,
      w: Math.min(1200, Math.max(40, snap(+$('#tfW').value || 160))), h: Math.min(1200, Math.max(40, snap(+$('#tfH').value || 80))), is_active: $('#tfActive').checked };
    if (id === 'tfRot') [patch.w, patch.h] = [patch.h, patch.w];
    const { error } = await sb.from('study_tables').update(patch).eq('id', t.id);
    if (error) return toast(errMsg(error), 'err');
    Object.assign(t, patch); toast('Masa kaydedildi.'); return renderPlan($('#smBody'));
  }
  if (id === 'tfDel') {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Silinsin mi?'; return; }
    const { error } = await sb.from('study_tables').delete().eq('id', selT);
    if (error) return toast(errMsg(error), 'err');
    tables = tables.filter((x) => x.id !== selT); selT = null; toast('Masa silindi.'); return renderPlan($('#smBody'));
  }
  if (id === 'pfSave') {
    const patch = { plan_w: Math.min(3000, Math.max(300, +$('#pfW').value || 1000)), plan_h: Math.min(3000, Math.max(200, +$('#pfH').value || 600)) };
    const { error } = await sb.from('study_settings').update(patch).eq('room_id', room.room_id);
    if (error) return toast(errMsg(error), 'err');
    Object.assign(set, patch); toast('Oda ölçüsü kaydedildi.'); await fitTables(); return renderPlan($('#smBody'));
  }
  if (id === 'rfSave') {
    const mode = document.querySelector('[name=rfMode]:checked')?.value || 'serbest';
    const slots = [...document.querySelectorAll('#rfSlots tbody tr')].map((tr) => ({ label: tr.querySelector('[data-s=label]').value.trim(), start: tr.querySelector('[data-s=start]').value, end: tr.querySelector('[data-s=end]').value }))
      .filter((x) => x.start && x.end);
    if (mode === 'dilim') {
      if (!slots.length) return toast('En az bir zaman dilimi tanımlayın.', 'err');
      const bad = slots.find((x) => x.end <= x.start);
      if (bad) return toast(`${bad.label || bad.start}: bitiş başlangıçtan sonra olmalı.`, 'err');
    }
    const patch = { booking_mode: mode, ...(slots.length ? { slots: slots.map((x, i) => ({ ...x, label: x.label || `Dilim ${i + 1}` })) } : {}),
      max_booking_min: Math.round((+$('#rfMax').value || 4) * 60 / 15) * 15, min_booking_min: +$('#rfMin').value || 30, week_hours: +$('#rfWeek').value || 15,
      days_ahead: +$('#rfAhead').value || 0, checkin_min: +$('#rfCi').value || 15, noshow_limit: +$('#rfNs').value || 3, noshow_window_days: +$('#rfNsW').value || 30,
      ban_days: +$('#rfBan').value || 7, info: $('#rfInfo').value.trim() || null, updated_at: new Date().toISOString() };
    const { error } = await sb.from('study_settings').update(patch).eq('room_id', room.room_id);
    if (error) return toast(errMsg(error), 'err');
    Object.assign(set, patch); return toast('Kurallar kaydedildi.');
  }
  if (id === 'rfSlotAdd') {
    const tb = $('#rfSlots tbody'); const last = [...tb.querySelectorAll('[data-s=end]')].at(-1)?.value || '09:00';
    tb.insertAdjacentHTML('beforeend', slotRow({ label: '', start: last, end: last < '20:00' ? `${String(Math.min(23, +last.slice(0, 2) + 4)).padStart(2, '0')}:${last.slice(3)}` : '23:00' }));
    return;
  }
  if (b?.dataset.slotdel != null) { b.closest('tr').remove(); return; }
  if (id === 'hfSave') {
    const rows = [...document.querySelectorAll('.sp-hours tr')].map((tr) => ({ weekday: +tr.dataset.wd, is_open: tr.querySelector('[data-f=is_open]').checked,
      opens: tr.querySelector('[data-f=opens]').value, closes: tr.querySelector('[data-f=closes]').value }));
    for (const r of rows) {
      if (r.closes <= r.opens) return toast(`${WD[r.weekday - 1]}: kapanış açılıştan sonra olmalı.`, 'err');
      const { error } = await sb.from('study_hours').update({ is_open: r.is_open, opens: r.opens, closes: r.closes }).eq('room_id', room.room_id).eq('weekday', r.weekday);
      if (error) return toast(errMsg(error), 'err');
    }
    hours = rows.map((r) => ({ ...r, room_id: room.room_id, opens: r.opens + ':00', closes: r.closes + ':00' }));
    return toast('Açık saatler kaydedildi.');
  }
  if (id === 'bnAdd') {
    const { error } = await sb.rpc('study_ban_add', { p_login: $('#bnLogin').value, p_days: +$('#bnDays').value, p_reason: $('#bnReason').value });
    if (error) return toast(errMsg(error), 'err');
    toast('Yasak eklendi.'); return render();
  }
  if (b?.dataset.lift) {
    const { error } = await sb.rpc('study_ban_lift', { p_id: +b.dataset.lift });
    if (error) return toast(errMsg(error), 'err');
    toast('Yasak kaldırıldı.'); return render();
  }
  if (id === 'stAdd') {
    const { error } = await sb.rpc('study_staff_add', { p_login: $('#stLogin').value, p_venue: $('#stVenue').value ? +$('#stVenue').value : null });
    if (error) return toast(errMsg(error), 'err');
    toast('Yetki verildi.'); return render();
  }
  if (b?.dataset.sdel) {
    const { error } = await sb.rpc('study_staff_remove', { p_id: +b.dataset.sdel });
    if (error) return toast(errMsg(error), 'err');
    toast('Yetki kaldırıldı.'); return render();
  }
});

init();
