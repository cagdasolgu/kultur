// Teknik ekip programı: kendi görevlerim, ekip takvimi ve (sorumlu için) görev dağıtımı.
// Görevler Salon Takip Çizelgesi kayıtlarına ve Yıllık Etkinlik Planı etkinliklerine bağlanır.
import { sb, $, esc, errMsg, toast, mountChrome, initAccount, calButton } from './lib.js?v=101';

mountChrome();

const TZ = { timeZone: 'Europe/Istanbul' };
const ymd = (d) => new Date(d).toLocaleDateString('sv-SE', TZ);
const hm = (d) => new Date(d).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', ...TZ });
const dayLong = (day) => new Date(`${day}T12:00:00+03:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long', ...TZ });
const dayShort = (day) => new Date(`${day}T12:00:00+03:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', ...TZ });
const addDays = (day, n) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const monday = (day) => addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
const at = (day, t) => new Date(`${day}T${t}:00+03:00`).toISOString();
const hours = (a) => (Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 36e5;
const fmtH = (h) => `${Math.round(h * 10) / 10}`.replace('.', ',') + ' sa';
const TASKS = ['Ses', 'Işık', 'Sahne', 'Görüntü', 'Kurulum', 'Genel'];

let me = null, isLead = false, view = 'me', week = monday(ymd(Date.now()));
let team = [], events = [], asg = [];
const evKey = (e) => `${e.kind}:${e.id}`;
const asgKey = (a) => (a.alloc_id ? `alloc:${a.alloc_id}` : `plan:${a.plan_item_id}`);
const nameOf = (uid) => team.find((t) => t.user_id === uid)?.full_name || 'Teknik personel';
const evOf = (a) => events.find((e) => evKey(e) === asgKey(a));
const overlaps = (x, y) => Date.parse(x.starts_at) < Date.parse(y.ends_at) && Date.parse(x.ends_at) > Date.parse(y.starts_at);

/* ---------- veri ---------- */
async function load() {
  const from = view === 'me' ? ymd(Date.now()) : week;
  const to = view === 'me' ? addDays(from, 45) : addDays(week, 6);
  const [t, e, a] = await Promise.all([
    team.length ? { data: team } : sb.rpc('tech_team'),
    sb.rpc('tech_events', { p_from: from, p_to: to }),
    sb.from('tech_assignments').select('*').lt('starts_at', at(addDays(to, 1), '00:00')).gt('ends_at', at(from, '00:00')).order('starts_at').limit(3000),
  ]);
  const err = t.error || e.error || a.error;
  if (err) throw err;
  team = t.data || []; events = e.data || []; asg = a.data || [];
  return { from, to };
}

async function render() {
  $('#tkBody').innerHTML = '<p class="muted" style="padding:20px">Yükleniyor…</p>';
  document.querySelector('.tk-week').style.display = view === 'me' ? 'none' : '';
  $('#tkRange').textContent = `${dayShort(week)} – ${dayShort(addDays(week, 6))}`;
  let r;
  try { r = await load(); } catch (err) { $('#tkBody').innerHTML = `<p class="err">${esc(errMsg(err))}</p>`; return; }
  ({ me: renderMine, team: renderTeam, plan: renderPlan })[view](r);
}

/* ---------- etkinlik kartı (ortak) ---------- */
function evHead(e) {
  return `<div class="tk-ev-top"><span class="tk-type" style="--c:${esc(e.type_color || '#64748b')}">${esc(e.type_name || '')}</span>
      <span class="tk-time">${e.all_day ? 'Tüm gün' : `${hm(e.starts_at)}–${hm(e.ends_at)}`}</span></div>
    <div class="tk-title">${esc(e.title || '')}</div>
    ${e.org_name ? `<div class="tk-org">${esc(e.org_name)}</div>` : ''}
    ${e.place ? `<div class="tk-place">📍 ${esc(e.place)}</div>` : ''}`;
}
const byDay = (list, key = (x) => ymd(x.starts_at)) => list.reduce((m, x) => { (m[key(x)] ||= []).push(x); return m; }, {});

/* ---------- Programım ---------- */
function renderMine() {
  const mine = asg.filter((a) => a.user_id === me);
  const wk = mine.filter((a) => ymd(a.starts_at) >= week && ymd(a.starts_at) <= addDays(week, 6));
  const groups = byDay(mine);
  $('#tkBody').innerHTML = `
    <div class="tk-sum"><div><b>${mine.length}</b><span>görev (önümüzdeki 45 gün)</span></div><div><b>${wk.length}</b><span>bu hafta</span></div><div><b>${fmtH(wk.reduce((s, a) => s + hours(a), 0))}</b><span>bu hafta çalışma</span></div></div>
    ${Object.keys(groups).sort().map((d) => `<h3 class="tk-day">${esc(dayLong(d))}${d === ymd(Date.now()) ? ' <em>Bugün</em>' : ''}</h3>
      ${groups[d].map((a) => { const e = evOf(a) || { title: 'Etkinlik', type_name: '' }; return `<article class="tk-ev mine">
        <div class="tk-call"><b>${hm(a.starts_at)}–${hm(a.ends_at)}</b><span>çalışma saatiniz</span>${a.task ? `<span class="tk-task">${esc(a.task)}</span>` : ''}</div>
        ${evHead(e)}
        ${a.note ? `<div class="tk-note">${esc(a.note)}</div>` : ''}
        ${e.notes ? `<details class="tk-more"><summary>Etkinlik notları</summary><p>${esc(e.notes)}</p></details>` : ''}
        ${e.contact_phone ? `<div class="tk-contact">İletişim: ${esc(e.contact_name || '')} <a href="tel:${esc(e.contact_phone)}">${esc(e.contact_phone)}</a></div>` : ''}
        <div class="tk-with">${(() => { const o = asg.filter((x) => asgKey(x) === asgKey(a) && x.user_id !== me); return o.length ? `Birlikte: ${o.map((x) => esc(nameOf(x.user_id)) + (x.task ? ` (${esc(x.task)})` : '')).join(', ')}` : ''; })()}</div>
        <div class="tk-acts">${calButton({ title: `Teknik: ${e.title || ''}`, loc: e.place || '', desc: [a.task, a.note].filter(Boolean).join(' · '), slots: [a.starts_at], ends: [a.ends_at] })}</div>
      </article>`; }).join('')}`).join('') || '<div class="empty">Önümüzdeki 45 gün için size atanmış görev yok.</div>'}`;
}

/* ---------- Ekip takvimi: gün gün etkinlikler ve atananlar ---------- */
function teamDay(d, lead) {
  const list = events.filter((e) => ymd(e.starts_at) <= d && ymd(e.ends_at) >= d).sort((x, y) => Date.parse(x.starts_at) - Date.parse(y.starts_at));
  const working = new Set(asg.filter((a) => ymd(a.starts_at) === d).map((a) => a.user_id));
  const idle = team.filter((t) => t.is_active && !working.has(t.user_id));
  return `<section class="tk-dayblk${d === ymd(Date.now()) ? ' today' : ''}">
    <h3 class="tk-day">${esc(dayLong(d))}${d === ymd(Date.now()) ? ' <em>Bugün</em>' : ''}<span class="muted">${list.length ? `${list.length} etkinlik` : 'etkinlik yok'}</span></h3>
    ${list.map((e) => {
      const as = asg.filter((a) => asgKey(a) === evKey(e));
      const need = e.tech_needed === true && !as.length;
      return `<article class="tk-ev${need ? ' need' : ''}" data-ev="${evKey(e)}">
        ${evHead(e)}
        ${need ? '<div class="tk-need">Teknik isteniyor — henüz kimse atanmadı</div>' : e.tech_needed === false && !as.length ? '<div class="muted" style="font-size:12px">Teknik istenmiyor</div>' : ''}
        <div class="tk-chips">${as.map((a) => `<span class="tk-chip${a.user_id === me ? ' me' : ''}">${esc(nameOf(a.user_id))}${a.task ? ` · ${esc(a.task)}` : ''} <small>${hm(a.starts_at)}–${hm(a.ends_at)}</small>${lead ? `<button type="button" title="Görevi kaldır" data-del="${a.id}">×</button>` : ''}</span>`).join('')}</div>
        ${lead ? `<details class="tk-add"><summary>+ Teknik personel ata</summary>${assignForm(e)}</details>` : ''}
      </article>`;
    }).join('')}
    ${team.length ? `<div class="tk-idle">${idle.length ? `Boşta: ${idle.map((t) => esc(t.full_name)).join(', ')}` : 'Ekibin tamamı görevde.'}</div>` : ''}
  </section>`;
}
function renderTeam() {
  $('#tkBody').innerHTML = [0, 1, 2, 3, 4, 5, 6].map((i) => teamDay(addDays(week, i), false)).join('');
}

/* ---------- Görev dağıtımı (sorumlu) ---------- */
function assignForm(e) {
  const d = ymd(e.starts_at), s = e.all_day ? '09:00' : hm(e.starts_at), en = e.all_day ? '18:00' : hm(e.ends_at);
  const assigned = new Set(asg.filter((a) => asgKey(a) === evKey(e)).map((a) => a.user_id));
  const busy = (uid) => asg.some((a) => a.user_id === uid && asgKey(a) !== evKey(e) && overlaps(a, e));
  return `<form class="tk-form" data-form="${evKey(e)}" data-day="${d}">
    <label>Personel<select name="u" required><option value="">Seçin…</option>${team.filter((t) => t.is_active && !assigned.has(t.user_id)).map((t) =>
      `<option value="${t.user_id}">${esc(t.full_name)}${t.title ? ` · ${esc(t.title)}` : ''}${busy(t.user_id) ? ' — aynı saatte başka görevde' : ''}</option>`).join('')}</select></label>
    <label>Görev<input name="task" list="tkTasks" maxlength="60" placeholder="Ses, ışık…"></label>
    <label>Geliş<input name="s" type="time" value="${s}" required></label>
    <label>Ayrılış<input name="e" type="time" value="${en}" required></label>
    <label class="wide">Not<input name="note" maxlength="500" placeholder="Kurulum saati, ekipman…"></label>
    <button class="btn sm" type="submit">Ata</button>
  </form>`;
}
function renderPlan() {
  const open = events.filter((e) => e.tech_needed === true && !asg.some((a) => asgKey(a) === evKey(e)));
  const load_ = team.filter((t) => t.is_active).map((t) => { const l = asg.filter((a) => a.user_id === t.user_id); return { t, n: l.length, h: l.reduce((s, a) => s + hours(a), 0) }; });
  $('#tkBody').innerHTML = `
    <div class="tk-sum">
      <div class="${open.length ? 'alert' : ''}"><b>${open.length}</b><span>teknik isteyen, atanmamış etkinlik</span></div>
      <div><b>${asg.length}</b><span>görev bu hafta</span></div>
      <div><b>${fmtH(asg.reduce((s, a) => s + hours(a), 0))}</b><span>toplam çalışma</span></div>
    </div>
    <h3 class="tk-day">Ekip <span class="muted">bu haftaki görev ve çalışma saati</span></h3>
    <div class="tk-team">${load_.map(({ t, n, h }) => `<div class="tk-mem">
        <div class="tk-mem-h"><b>${esc(t.full_name)}</b>${t.is_lead ? ' <span class="status vis-int">Sorumlu</span>' : ''}<span class="tk-mem-n">${n} görev · ${fmtH(h)}</span></div>
        ${t.phone ? `<a class="tk-mem-p" href="tel:${esc(t.phone)}">${esc(t.phone)}</a>` : ''}
        <input data-title="${t.user_id}" value="${esc(t.title || '')}" maxlength="60" placeholder="Unvan, ör. Ses teknisyeni" aria-label="${esc(t.full_name)} unvanı">
      </div>`).join('') || '<p class="muted">Teknik ekipte kimse yok. Yönetim Paneli &gt; Personel ve Yetkiler’den “Teknik Ekip” yetkisi verin.</p>'}</div>
    <datalist id="tkTasks">${TASKS.map((t) => `<option value="${t}">`).join('')}</datalist>
    ${[0, 1, 2, 3, 4, 5, 6].map((i) => teamDay(addDays(week, i), true)).join('')}`;
}

/* ---------- olaylar ---------- */
$('#tkBody').addEventListener('submit', async (ev) => {
  const f = ev.target.closest('[data-form]'); if (!f) return; ev.preventDefault();
  const [kind, id] = f.dataset.form.split(':');
  const day = f.dataset.day;
  let s = at(day, f.s.value), en = at(day, f.e.value);
  if (Date.parse(en) <= Date.parse(s)) en = at(addDays(day, 1), f.e.value);   // gece yarısını geçen iş
  const row = { user_id: f.u.value, [kind === 'alloc' ? 'alloc_id' : 'plan_item_id']: +id, starts_at: s, ends_at: en, task: f.task.value.trim() || null, note: f.note.value.trim() || null };
  if (!row.user_id) return toast('Personeli seçin.', 'err');
  const clash = asg.find((a) => a.user_id === row.user_id && overlaps(a, row));
  if (clash && f.dataset.sure !== '1') {
    f.dataset.sure = '1'; f.querySelector('[type=submit]').textContent = 'Yine de ata';
    return toast(`${nameOf(row.user_id)} aynı saatte “${evOf(clash)?.title || 'başka bir görev'}” için atanmış. Yine de atamak için tekrar basın.`, 'err');
  }
  const { error } = await sb.from('tech_assignments').insert(row);
  if (error) return toast(error.code === '23505' ? 'Bu kişi bu etkinliğe zaten atanmış.' : errMsg(error), 'err');
  toast(`${nameOf(row.user_id)} atandı.`); render();
});
$('#tkBody').addEventListener('click', async (ev) => {
  const d = ev.target.closest('[data-del]'); if (!d) return;
  if (d.dataset.sure !== '1') { d.dataset.sure = '1'; d.textContent = 'Kaldır?'; setTimeout(() => { d.dataset.sure = ''; d.textContent = '×'; }, 3000); return; }
  const { error } = await sb.from('tech_assignments').delete().eq('id', +d.dataset.del);
  if (error) return toast(errMsg(error), 'err');
  toast('Görev kaldırıldı.'); render();
});
$('#tkBody').addEventListener('change', async (ev) => {
  const i = ev.target.closest('[data-title]'); if (!i) return;
  const { error } = await sb.from('tech_staff').update({ title: i.value.trim() || null }).eq('user_id', i.dataset.title);
  if (error) return toast(errMsg(error), 'err');
  const t = team.find((x) => x.user_id === i.dataset.title); if (t) t.title = i.value.trim() || null;
  toast('Unvan kaydedildi.');
});
$('#tkView').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-v]'); if (!b) return;
  view = b.dataset.v; document.querySelectorAll('#tkView button').forEach((x) => x.classList.toggle('on', x === b));
  history.replaceState(null, '', '#' + view); render();
});
$('#tkPrev').addEventListener('click', () => { week = addDays(week, -7); render(); });
$('#tkNext').addEventListener('click', () => { week = addDays(week, 7); render(); });
$('#tkToday').addEventListener('click', () => { week = monday(ymd(Date.now())); render(); });

/* ---------- başlat ---------- */
const { session, isAdmin, isStaff } = await initAccount();
if (isAdmin || isStaff) $('#toPanel').style.display = '';
if (!session) location.replace('giris.html?next=teknik.html');
else {
  const [{ data: t }, { data: l }] = await Promise.all([sb.rpc('is_tech'), sb.rpc('is_tech_lead')]);
  if (!t) $('#denied').style.display = '';
  else {
    me = session.user.id; isLead = !!l;
    $('#app').style.display = '';
    if (isLead) { $('#tkPlanBtn').style.display = ''; $('#tkSub').textContent = 'Atandığınız işler, ekibin çalışma takvimi ve görev dağıtımı.'; }
    const h = location.hash.slice(1);
    if (['me', 'team', 'plan'].includes(h) && (h !== 'plan' || isLead)) { view = h; document.querySelectorAll('#tkView button').forEach((x) => x.classList.toggle('on', x.dataset.v === h)); }
    render();
  }
}
