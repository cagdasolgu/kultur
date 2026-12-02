import { sb, esc, $, errMsg, toast, mountChrome, initAccount, STATUS, cssUrl, safeHref, eligibility, requirementParts, isChildEvent, profileComplete, ageOn } from './lib.js?v=12';

mountChrome('etkinlik');

const PIN = '<svg class="i" viewBox="0 0 24 24"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/></svg>';
const CAL = '<svg class="i" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>';
const ARROW = '<span class="arrow"><svg class="i" viewBox="0 0 24 24"><path d="M5 12h14M12 5l7 7-7 7"/></svg></span>';
const STAR = '<svg class="i" viewBox="0 0 24 24"><path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/></svg>';

let events = [], categories = [], departments = [], offices = [], venues = [], venueImages = [];
let externals = [];        // nilufersanatatolye.com atölyeleri (köprü, kayıt kaynak sitede)
let mine = new Map();      // workshop_id -> [{dependent_id, status}]
let penalties = new Map(); // dependent_id ('' = kendisi) -> {points, ban_until}
let rules = { absence_limit: 3, free_cancel_hours: 24, ban1_points: 2, ban1_days: 30 };
let sessCache = new Map();
let children = [];
let account = { session: null, profile: null };
let current = null;

const shade = (hex) => {           // kategori rengine göre degrade
  const n = parseInt(hex.slice(1), 16), d = (v) => Math.max(0, v - 40);
  return `linear-gradient(135deg,${hex},rgb(${d(n >> 16)},${d((n >> 8) & 255)},${d(n & 255)}))`;
};
const catOf = (id) => categories.find((c) => c.id === id);
const EXT_SOURCE = 'Nilüfer Sanat Atölyeleri';
const EXT_LINK = '<svg class="i" viewBox="0 0 24 24"><path d="M14 3h7v7M10 14 21 3M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/></svg>';
const nameKey = (s) => (s || '').toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9çğıöşü ]/g, ' ').split(/\s+/).filter((t) => t.length > 1).sort().join(' ');
const venueIdsOf = (x) => x.venue_names.map((n) => venues.find((v) => nameKey(v.name) === nameKey(n))?.id).filter(Boolean);
const tl = (n) => Number(n).toLocaleString('tr-TR') + '₺';
const extCount = (pred) => externals.filter(pred).length;

/* ---------- Banner slider ---------- */
function renderHero(banners) {
  if (!banners.length) return;
  const hero = $('#hero');
  hero.querySelector('.hero-fallback').style.display = 'none';
  hero.insertAdjacentHTML('beforeend', banners.map((b, i) => {
    const tag = b.link_url ? 'a' : 'div';
    return `<${tag} class="slide ${i ? '' : 'on'}" ${b.link_url ? `href="${esc(safeHref(b.link_url))}"` : ''}
      style="background-image:${cssUrl(b.image_url)}" role="img" aria-label="${esc(b.title || 'Banner')}">
      ${b.title ? `<span class="slide-title">${esc(b.title)}</span>` : ''}</${tag}>`;
  }).join(''));
  const dots = $('#heroDots');
  if (banners.length < 2) return;
  dots.innerHTML = banners.map((_, i) => `<button class="${i ? '' : 'on'}" data-i="${i}" aria-label="Banner ${i + 1}"></button>`).join('');
  let idx = 0;
  const go = (n) => {
    idx = (n + banners.length) % banners.length;
    hero.querySelectorAll('.slide').forEach((s, i) => s.classList.toggle('on', i === idx));
    dots.querySelectorAll('button').forEach((d, i) => d.classList.toggle('on', i === idx));
  };
  let timer = setInterval(() => go(idx + 1), 6000);
  dots.addEventListener('click', (e) => { if (e.target.dataset.i) { go(+e.target.dataset.i); clearInterval(timer); timer = setInterval(() => go(idx + 1), 6000); } });
}

/* ---------- Kategori kartları ---------- */
function renderCatCards() {
  const withEvents = categories.filter((c) => events.some((e) => e.category_id === c.id) || externals.some((x) => x.category_id === c.id));
  $('#catCards').innerHTML = withEvents.map((c) => {
    const n = events.filter((e) => e.category_id === c.id).length + extCount((x) => x.category_id === c.id);
    const bg = c.image_url ? `background-image:${cssUrl(c.image_url)}` : `background:${shade(c.color)}`;
    return `<a href="#etkinlikler" class="qcard" data-cat="${c.id}">
      <div class="qimg" style="${bg}">${c.image_url ? '' : STAR}</div>
      <div class="qfoot"><span>${esc(c.name)} <span class="qcount">(${n})</span></span>${ARROW}</div></a>`;
  }).join('');
}

/* ---------- Tesisler ---------- */
function renderFacilities() {
  if (!venues.length) return;
  $('#tesisler').style.display = '';
  $('#facilityTrack').innerHTML = venues.map((v) => {
    const img = venueImages.find((i) => i.venue_id === v.id);
    const n = events.filter((e) => e.venue_id === v.id).length + extCount((x) => x._venues.includes(v.id));
    return `<a class="fcard" href="tesis.html?id=${v.id}">
      <div class="fimg" style="background-image:${cssUrl(img?.image_url)}">${img ? '' : STAR}</div>
      <div class="ffoot"><div><h3>${esc(v.name)}</h3>
        <div class="meta">${PIN}${esc(v.address || 'Nilüfer')}</div>
        <div class="meta" style="color:var(--primary);font-weight:600">${n ? n + ' etkinlik' : 'Şu an açık etkinlik yok'}</div></div>${ARROW}</div></a>`;
  }).join('');
  const track = $('#facilityTrack');
  const step = () => track.querySelector('.fcard')?.getBoundingClientRect().width + 14 || 300;
  $('#fPrev').onclick = () => track.scrollBy({ left: -step(), behavior: 'smooth' });
  $('#fNext').onclick = () => track.scrollBy({ left: step(), behavior: 'smooth' });
}

/* ---------- Filtreler ---------- */
function fillFilters() {
  $('#fCat').innerHTML = '<option value="">Tüm kategoriler</option>' + categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  const usedDepts = departments.filter((d) => events.some((e) => e.department_id === d.id) || externals.some((x) => x.department_id === d.id));
  $('#fDept').innerHTML = '<option value="">Tüm müdürlükler</option>' + usedDepts.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('');
  const usedVenues = venues.filter((v) => events.some((e) => e.venue_id === v.id) || externals.some((x) => x._venues.includes(v.id)));
  $('#fSrc').style.display = externals.length ? '' : 'none';
  $('#fVenue').innerHTML = '<option value="">Tüm tesisler</option>' + usedVenues.map((v) => `<option value="${v.id}">${esc(v.name)}</option>`).join('');
  $('#fVenue').style.display = usedVenues.length ? '' : 'none';
}
function fillOffices() {
  const dep = +$('#fDept').value;
  const list = offices.filter((o) => o.department_id === dep && events.some((e) => e.office_id === o.id));
  $('#fOffice').innerHTML = '<option value="">Tüm bürolar</option>' + list.map((o) => `<option value="${o.id}">${esc(o.name)}</option>`).join('');
  $('#fOffice').disabled = !dep || !list.length;
}
$('#fDept').addEventListener('change', () => { fillOffices(); render(); });
['#fCat', '#fOffice', '#fVenue', '#fSrc'].forEach((s) => $(s).addEventListener('change', render));
$('#fQ').addEventListener('input', render);
$('#fClear').addEventListener('click', () => { $('#fQ').value = ''; $('#fCat').value = ''; $('#fDept').value = ''; $('#fVenue').value = ''; $('#fSrc').value = ''; fillOffices(); render(); });
$('#catCards').addEventListener('click', (e) => {
  const c = e.target.closest('[data-cat]'); if (!c) return;
  $('#fCat').value = c.dataset.cat; render();
});

/* ---------- Etkinlik kartı ---------- */
function card(w) {
  const left = w.capacity - w.taken, full = left <= 0;
  const pct = Math.min(100, Math.round((w.taken / w.capacity) * 100));
  const c = catOf(w.category_id) || { color: '#0092a8' };
  const my = mine.get(w.id) || [];
  const reqs = requirementParts(w);
  const bg = w.image_url ? `background-image:${cssUrl(w.image_url)}` : c.image_url ? `background-image:${cssUrl(c.image_url)}` : `background:${shade(c.color)}`;
  const open = !!w.next_session;
  const btn = open ? `<button class="btn" data-reg="${w.id}">${full ? 'Yedek Listeye Yazıl' : 'Kayıt Ol'}</button>`
    : `<button class="btn" disabled>${w.session_count ? 'Kayıt dönemi bitti' : 'Tarihler yakında'}</button>`;
  const sessLine = w.session_count
    ? `${w.session_count > 1 ? `<b>${w.session_count} seanslı kurs</b>` : '<b>Tek seans</b>'}${w.next_session ? ` · ${w.session_count > 1 && w.first_session !== w.next_session ? 'sonraki: ' : ''}${fmtWhen(w.next_session)}` : ''}`
    : 'Seans tarihleri henüz açıklanmadı';
  return `<article class="wcard">
    <div class="wimg" style="${bg};background-size:cover;background-position:center">${!w.image_url && !c.image_url ? STAR : ''}
      <span class="badge ${full ? 'full' : ''}">${full ? 'Kontenjan doldu' : 'Ücretsiz'}</span>${isChildEvent(w) ? '<span class="badge kid">Çocuk etkinliği</span>' : ''}</div>
    <div class="dept">${esc(w.department_name)}${w.office_name ? ' · ' + esc(w.office_name) : ''}</div>
    <h3>${esc(w.title)}</h3>
    ${w.term_label ? `<span class="term-chip">${esc(w.term_label)}</span>` : ''}
    <div class="meta">${PIN}${esc(w.place)}</div>
    <div class="meta">${CAL}${esc(w.schedule)}</div>
    <div class="meta" style="color:var(--text)"><span>${sessLine}</span></div>
    ${w.description ? `<p class="muted" style="margin-top:6px;font-size:12px">${esc(w.description)}</p>` : ''}
    ${reqs.length ? `<div class="reqs">${reqs.map((r) => `<span class="req">${esc(r)}</span>`).join('')}</div>` : ''}
    <div class="seats"><b style="width:${pct}%"></b></div>
    <div class="seat-txt">${full ? 'Yedek listeye kaydolabilirsiniz' : left + ' kişilik yer kaldı'}</div>
    ${my.length ? `<div class="my-regs">✓ Hesabınızdan ${my.length} kayıt (${my.map((r) => STATUS[r.status].toLocaleLowerCase('tr')).join(', ')})</div>` : ''}
    ${btn}
  </article>`;
}

/* ---------- Dış kaynak (köprü) kartı ---------- */
function extCard(x) {
  const c = catOf(x.category_id) || { color: '#0092a8' };
  const open = x.open_count > 0;
  const fee = x.min_fee == null ? '' : x.min_fee === x.max_fee ? `Aylık ${tl(x.min_fee)}` : `Aylık ${tl(x.min_fee)}–${tl(x.max_fee)}`;
  const bg = x.image_url ? `background-image:${cssUrl(x.image_url)}` : `background:${shade(c.color)}`;
  const openSess = x.groups.filter((g) => !g.full).flatMap((g) => g.sessions.map((s) => s.label)).filter(Boolean);
  const href = esc(safeHref(x.url));
  return `<article class="wcard ext">
    <div class="wimg" style="${bg};background-size:cover;background-position:center">${x.image_url ? '' : STAR}
      <span class="badge ${open ? 'paid' : 'full'}">${open ? (fee || 'Ücretli') : 'Tüm gruplar dolu'}</span></div>
    <div class="dept">${EXT_SOURCE}</div>
    <h3>${esc(x.title)}</h3>
    ${x.venue_names.length ? `<div class="meta">${PIN}<span>${esc(x.venue_names.join(', '))}</span></div>` : ''}
    <div class="meta">${CAL}<span>${x.groups.length ? `${x.groups.length} grup · ${open ? `<b style="color:var(--text)">${x.open_count} grup kayda açık</b>` : 'kontenjanlar dolu'}` : 'Gruplar yakında açıklanacak'}</span></div>
    ${openSess.length ? `<div class="reqs">${openSess.slice(0, 3).map((l) => `<span class="req">${esc(l)}</span>`).join('')}${openSess.length > 3 ? `<span class="req">+${openSess.length - 3} seans</span>` : ''}</div>` : ''}
    ${x.summary ? `<p class="muted" style="margin-top:6px;font-size:12px">${esc(x.summary)}</p>` : ''}
    <div class="ext-note">Kayıt ve ödeme nilufersanatatolye.com üzerinden yapılır.</div>
    <a class="btn ${open ? '' : 'ghost'}" href="${href}" target="_blank" rel="noopener">${open ? 'Detay ve Kayıt' : 'Detayları Gör'} ${EXT_LINK}</a>
  </article>`;
}

function render() {
  const q = $('#fQ').value.toLocaleLowerCase('tr').trim();
  const cat = +$('#fCat').value, dep = +$('#fDept').value, off = +$('#fOffice').value, ven = +$('#fVenue').value, src = $('#fSrc').value;
  const ext = src === 'nb' || off ? [] : externals.filter((x) =>
    (!cat || x.category_id === cat) && (!dep || x.department_id === dep) && (!ven || x._venues.includes(ven)) &&
    (!q || x._search.includes(q)));
  const list = src === 'ext' ? [] : events.filter((e) =>
    (!cat || e.category_id === cat) && (!dep || e.department_id === dep) && (!off || e.office_id === off) && (!ven || e.venue_id === ven) &&
    (!q || `${e.title} ${e.term_label || ''} ${e.place} ${e.description || ''} ${e.department_name} ${e.office_name || ''}`.toLocaleLowerCase('tr').includes(q)));
  const section = (id, name, color, desc, items, xs) => {
    if (!items.length && !xs.length) return '';
    return `<div class="cat-section" id="kategori-${id}">
      <h3 class="cat-title"><i style="background:${esc(color)}"></i>${esc(name)} <small>${items.length + xs.length} etkinlik</small></h3>
      ${desc ? `<p class="muted" style="margin:-8px 0 14px">${esc(desc)}</p>` : ''}
      <div class="grid">${items.map(card).join('')}${xs.map(extCard).join('')}</div></div>`;
  };
  const html = categories.map((c) => section(c.id, c.name, c.color, c.description,
    list.filter((e) => e.category_id === c.id), ext.filter((x) => x.category_id === c.id))).join('')
    + section('diger', EXT_SOURCE, '#0092a8', '', [], ext.filter((x) => !catOf(x.category_id)));
  $('#catSections').innerHTML = html || '<div class="empty" style="margin-top:20px">Aradığınız kriterlere uygun etkinlik bulunamadı.</div>';
}

async function load() {
  const [ev, cats, deps, offs, bans, acc, rl, vens, vimgs, exts] = await Promise.all([
    sb.rpc('get_workshops'),
    sb.from('categories').select('*').eq('is_active', true).order('sort').order('name'),
    sb.from('departments').select('*').order('sort').order('name'),
    sb.from('offices').select('*').order('sort').order('name'),
    sb.from('banners').select('*').eq('is_active', true).order('sort').order('id'),
    initAccount(),
    sb.from('rules').select('*').maybeSingle(),
    sb.from('venues').select('id,name,address,sort').eq('is_active', true).order('sort').order('name'),
    sb.from('venue_images').select('venue_id,image_url,sort').order('sort').order('id'),
    sb.from('external_events').select('id,title,url,image_url,summary,category_id,department_id,groups,venue_names,min_fee,max_fee,open_count')
      .is('removed_at', null).eq('is_visible', true).order('title'),
  ]);
  venues = vens.data || []; venueImages = vimgs.data || [];
  externals = (exts.data || []).map((x) => ({ ...x,      // tablo yoksa ya da hata varsa sessizce atlanır
    _venues: venueIdsOf(x),
    _search: `${x.title} ${x.summary || ''} ${x.venue_names.join(' ')} ${x.groups.map((g) => g.teacher).join(' ')} ${EXT_SOURCE}`.toLocaleLowerCase('tr'),
  }));
  externals.sort((a, b) => (b.open_count > 0) - (a.open_count > 0) || a.title.localeCompare(b.title, 'tr'));
  if (rl.data) rules = rl.data;
  document.querySelectorAll('.rule-abs').forEach((x) => (x.textContent = rules.absence_limit));
  document.querySelectorAll('.rule-free').forEach((x) => (x.textContent = rules.free_cancel_hours));
  account = acc;
  const err = ev.error || cats.error;
  if (err) { $('#catSections').innerHTML = `<div class="empty">Etkinlikler yüklenemedi: ${esc(errMsg(err))}</div>`; return false; }
  events = ev.data || []; categories = cats.data || []; departments = deps.data || []; offices = offs.data || [];
  if (account.session) {
    const [{ data: regs }, { data: kids }, { data: pens }] = await Promise.all([
      sb.from('registrations').select('workshop_id,dependent_id,status').neq('status', 'iptal'),
      sb.from('dependents').select('*').order('birth_date', { ascending: false }),
      sb.rpc('my_penalties'),
    ]);
    mine = groupRegs(regs); children = kids || [];
    penalties = new Map((pens || []).map((x) => [String(x.dependent_id ?? ''), x]));
  }
  return bans.data || [];
}

async function refresh() {         // kayıt sonrası sadece listeyi tazele
  const [{ data }, { data: regs }] = await Promise.all([
    sb.rpc('get_workshops'),
    sb.from('registrations').select('workshop_id,dependent_id,status').neq('status', 'iptal'),
  ]);
  events = data || events; mine = groupRegs(regs);
  render();
}

function groupRegs(regs) {
  const m = new Map();
  (regs || []).forEach((r) => { if (!m.has(r.workshop_id)) m.set(r.workshop_id, []); m.get(r.workshop_id).push(r); });
  return m;
}

const fmtWhen = (iso) => new Date(iso).toLocaleString('tr-TR', { day: 'numeric', month: 'long', weekday: 'short', hour: '2-digit', minute: '2-digit' });
const fmtDay = (iso) => new Date(iso).toLocaleDateString('tr-TR', { day: '2-digit', month: 'long', year: 'numeric', weekday: 'long' });
const fmtHM = (iso) => new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });

/* ---------- Kayıt akışı ---------- */
const ov = $('#overlay');
function openModal(w) {
  current = w;
  const p = account.profile;
  const taken = mine.get(w.id) || [];
  const people = [
    { id: '', name: `${p.first_name} ${p.last_name}`, tag: 'Kendim', ...p },
    ...children.map((c) => ({ ...c, id: String(c.id), name: `${c.first_name} ${c.last_name}`, tag: `Çocuğum · ${ageOn(c.birth_date)} yaş` })),
  ].map((x) => {
    const reg = taken.find((r) => String(r.dependent_id ?? '') === x.id);
    const ban = penalties.get(x.id)?.ban_until;
    const why = reg ? null : eligibility(w, x) || (ban ? `Uyarı puanları nedeniyle ${new Date(ban).toLocaleDateString('tr-TR')} tarihine kadar yeni kayıt yapamaz.` : null);
    return { ...x, why, reg };
  });
  $('#mSub').textContent = `${w.title}${w.term_label ? ' — ' + w.term_label : ''} · ${w.place} · ${w.schedule}`;
  const ok = people.filter((x) => !x.why && !x.reg);
  $('#mPeople').innerHTML = people.map((x) => `
    <label class="person ${x.why ? 'off' : ''} ${x.reg ? 'off done' : ''}">
      <input type="radio" name="who" value="${esc(x.id)}" ${x.why || x.reg ? 'disabled' : ''} ${ok.length === 1 && ok[0] === x ? 'checked' : ''}>
      <span><b>${esc(x.name)}</b> <span class="muted">(${esc(x.tag)})</span>
      <small>${x.reg ? (x.reg.status === 'yedek' ? '✓ Zaten yedek listede' : '✓ Zaten kayıtlı') : x.why ? '✕ ' + esc(x.why) : 'Şartları karşılıyor'}</small></span>
    </label>`).join('') +
    (isChildEvent(w) && !children.length ? '<div class="info">Bu bir çocuk etkinliği. Çocuğunuzu kaydetmek için önce <a href="hesabim.html#cocuklarim" style="font-weight:600;color:var(--primary)">Hesabım → Çocuklarım</a> bölümünden ekleyin.</div>' : '');
  $('#mContact').innerHTML = `İletişim: <b>${esc(p.phone)}</b> · ${esc(account.session.user.email)}`;
  $('#mWait').style.display = w.taken >= w.capacity ? '' : 'none';
  $('#confirmBtn').disabled = !ok.length;
  // Seanslar ve onay metni
  const multi = w.session_count > 1;
  $('#mConsent').checked = false;
  $('#mConsentText').innerHTML = multi
    ? `Yukarıdaki <b>${w.session_count} seansın</b> tarihlerini gördüm. <b>${rules.absence_limit} seansa katılmazsam</b> kaydın iptal edileceğini ve yerin yedek listeye verileceğini kabul ediyorum.`
    : `Etkinlik tarihini gördüm. Katılamayacaksam <b>en geç ${rules.free_cancel_hours} saat önce</b> iptal edeceğim; habersiz gelmezsem <b>uyarı puanı</b> alacağımı ve puanım biriktiğinde bir süre yeni kayıt yapamayacağımı biliyorum.`;
  $('#mSessions').innerHTML = '<span class="muted">Yükleniyor…</span>';
  loadSessions(w.id).then((list) => {
    if (current !== w) return;
    const now = new Date();
    $('#mSessions').innerHTML = list.map((x, i) => `<div class="sess ${new Date(x.starts_at) < now ? 'past' : ''}"><span>${i + 1}.</span><b>${fmtDay(x.starts_at)}</b><span>${fmtHM(x.starts_at)}–${fmtHM(x.ends_at)}</span></div>`).join('')
      || '<span class="muted">Seans bulunamadı.</span>';
  });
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
  const w = events.find((x) => x.id === Number(b.dataset.reg));
  if (!account.session) {
    sessionStorage.setItem('pendingWorkshop', String(w.id));
    location.href = 'giris.html?next=' + encodeURIComponent('index.html#etkinlikler');
    return;
  }
  const p = account.profile;
  if (!profileComplete(p)) {
    toast('Kayıt olmadan önce profil bilgilerinizi (doğum tarihi, cinsiyet, eğitim durumu) tamamlayın.', 'err');
    setTimeout(() => (location.href = 'hesabim.html'), 1200);
    return;
  }
  openModal(w);
});

async function loadSessions(wid) {
  if (!sessCache.has(wid)) {
    const { data } = await sb.from('sessions').select('starts_at,ends_at').eq('workshop_id', wid).order('starts_at');
    sessCache.set(wid, data || []);
  }
  return sessCache.get(wid);
}

$('#confirmBtn').addEventListener('click', async () => {
  const btn = $('#confirmBtn');
  if (!$('#mConsent').checked) { const m = $('#mErr'); m.textContent = 'Kayıt için seans tarihlerini ve devam kurallarını onaylamanız gerekir.'; m.classList.add('show'); return; }
  const sel = document.querySelector('input[name=who]:checked');
  if (!sel) { const m = $('#mErr'); m.textContent = 'Lütfen kaydedilecek kişiyi seçin.'; m.classList.add('show'); return; }
  const depId = sel.value ? +sel.value : null;
  const who = sel.closest('.person').querySelector('b').textContent;
  btn.disabled = true; btn.textContent = 'Kaydediliyor…';
  const { data: st, error } = await sb.rpc('register', { p_workshop_id: current.id, p_note: $('#note').value.trim() || null, p_dependent_id: depId, p_accept: true });
  btn.disabled = false; btn.textContent = 'Kaydı Tamamla';
  if (error) { const m = $('#mErr'); m.textContent = errMsg(error); m.classList.add('show'); return; }
  $('#okTitle').textContent = st === 'yedek' ? 'Yedek listeye alındınız' : 'Kaydınız alındı!';
  $('#okText').textContent = st === 'yedek'
    ? `${who}, “${current.title}${current.term_label ? ' — ' + current.term_label : ''}” için yedek listeye alındı. Yer açılırsa otomatik olarak asıl listeye geçecek.`
    : `${who}, “${current.title}${current.term_label ? ' — ' + current.term_label : ''}” etkinliğine kaydedildi. İlk gün kimlik belgesiyle gelmeyi unutmayın.`;
  $('#formView').style.display = 'none';
  $('#successView').style.display = '';
  refresh();
});

/* ---------- Başlat ---------- */
const banners = await load();
if (banners !== false) {
  renderHero(banners); renderCatCards(); renderFacilities(); fillFilters(); fillOffices();
  const qv = new URLSearchParams(location.search).get('tesis');
  if (qv && venues.some((v) => v.id === +qv)) $('#fVenue').value = qv;
  render();
  if (qv) $('#etkinlikler').scrollIntoView();
  const pending = sessionStorage.getItem('pendingWorkshop');
  if (pending && account.session) {
    sessionStorage.removeItem('pendingWorkshop');
    document.querySelector(`[data-reg="${+pending}"]`)?.click();
  }
}
