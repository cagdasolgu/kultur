// Yönetim paneli: Değerlendirme Anketleri
// Dönem bitince kayıtlılara SMS ile giden anketin (Y1.01.F37) sonuçları; görüş/öneri/şikâyetlere SMS ile dönüş.
// Birim personeli yalnız kendi biriminin anketlerini görür (RLS).
import { sb, $, esc, errMsg, toast, fmtDate, fmtDateTime } from './lib.js?v=100';

const TYPE = { gorus: ['Görüş', 'vis-int'], oneri: ['Öneri', 'kayitli'], sikayet: ['Şikâyet', 'iptal'], tesekkur: ['Teşekkür', 'yedek'] };
const REPLY = { bekliyor: ['Dönüş bekliyor', 'iptal'], yanitlandi: ['SMS ile yanıtlandı', 'kayitli'], kapandi: ['Kapatıldı', 'vis-int'] };
const SMS = { bekliyor: 'SMS sırada', gonderildi: 'SMS gitti', hata: 'SMS gitmedi' };
const SCALE = { 5: 'Çok memnun', 4: 'Memnun', 3: 'Kararsız', 2: 'Memnun değil', 1: 'Hiç memnun değil' };
let list = [], sms = new Map(), replying = null;
const modal = $('#svReplyModal');
const avg = (a, k) => { const v = a.filter((x) => x[k]).map((x) => x[k]); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
const avgTxt = (n) => n == null ? '—' : n.toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const pct = (a, b) => b ? Math.round((a / b) * 100) + '%' : '—';
const maskPhone = (p) => p ? `${p.slice(0, 4)} *** ** ${p.slice(-2)}` : '';

export async function openSurveys() {
  $('#svBody').innerHTML = '<p class="muted" style="padding:20px">Yükleniyor…</p>';
  const [s, o] = await Promise.all([
    sb.from('surveys').select('*').order('created_at', { ascending: false }).limit(5000),
    sb.from('sms_outbox').select('id,status,error,survey_id,kind').not('survey_id', 'is', null),
  ]);
  if (s.error) { $('#svBody').innerHTML = `<p class="muted" style="padding:20px">${esc(errMsg(s.error))}</p>`; return; }
  list = s.data || []; sms = new Map();
  (o.data || []).forEach((m) => sms.set(`${m.survey_id}:${m.kind}`, m));
  fillEvents(); render(); surveyBadge(list);
}
/** Sekme rozeti: dönüş bekleyen görüş/şikâyet sayısı */
export async function surveyBadge(rows) {
  let n;
  if (rows) n = rows.filter((x) => x.reply_status === 'bekliyor').length;
  else { const { count } = await sb.from('surveys').select('id', { count: 'exact', head: true }).eq('reply_status', 'bekliyor'); n = count || 0; }
  const b = $('#svBadge'); if (b) { b.textContent = n; b.style.display = n ? '' : 'none'; }
}

function fillEvents() {
  const cur = $('#svEv').value, seen = new Map();
  list.forEach((x) => seen.has(x.event_title) || seen.set(x.event_title, x.event_date));
  $('#svEv').innerHTML = '<option value="">Tüm etkinlikler</option>' + [...seen].map(([t, d]) => `<option value="${esc(t)}">${esc(t)}${d ? ' · ' + fmtDate(d) : ''}</option>`).join('');
  $('#svEv').value = [...seen.keys()].includes(cur) ? cur : '';
}
function filtered() {
  const ev = $('#svEv').value, days = +$('#svPeriod').value, f = $('#svFilter').value, q = $('#svSearch').value.trim().toLocaleLowerCase('tr');
  const since = days ? Date.now() - days * 864e5 : 0;
  return list.filter((x) => (!ev || x.event_title === ev) && new Date(x.created_at).getTime() >= since
    && (f !== 'bekliyor' || x.reply_status === 'bekliyor') && (f !== 'yorum' || x.comment) && (f !== 'sikayet' || x.comment_type === 'sikayet')
    && (!q || `${x.event_title} ${x.comment || ''} ${x.person_name || ''} ${x.neighborhood || ''}`.toLocaleLowerCase('tr').includes(q)));
}

function render() {
  const rows = filtered(), ans = rows.filter((x) => x.answered_at);
  const sent = rows.filter((x) => sms.get(`${x.id}:anket`)?.status === 'gonderildi').length;
  $('#svStats').innerHTML = [
    [rows.length, 'Anket', `${sent} SMS gitti`], [ans.length, 'Yanıtlanan', `yanıt oranı ${pct(ans.length, rows.length)}`],
    [avgTxt(avg(ans, 'q_event')), 'Etkinlik', '5 üzerinden'], [avgTxt(avg(ans, 'q_venue')), 'Mekân', '5 üzerinden'],
    [avgTxt(avg(ans, 'q_staff')), 'Çalışanlar', '5 üzerinden'], [rows.filter((x) => x.reply_status === 'bekliyor').length, 'Dönüş bekleyen', 'görüş / şikâyet'],
  ].map(([n, l, s]) => `<div class="stat"><b>${n}</b><span>${l}</span><small>${s}</small></div>`).join('');

  // Etkinlik bazında özet
  const by = new Map();
  rows.forEach((x) => { const k = x.event_title; if (!by.has(k)) by.set(k, []); by.get(k).push(x); });
  const evRows = [...by].map(([t, a]) => {
    const an = a.filter((x) => x.answered_at), wait = a.filter((x) => sms.get(`${x.id}:anket`)?.status === 'bekliyor').length;
    return `<tr><td><b>${esc(t)}</b><br><span class="muted">${a[0].event_date ? fmtDate(a[0].event_date) : ''}${a[0].source === 'bilet' ? ' · bilet sitesi' : ''}</span></td>
      <td>${a.length}${wait ? `<br><span class="muted">${wait} SMS sırada</span>` : ''}</td><td>${an.length} <span class="muted">(${pct(an.length, a.length)})</span></td>
      <td>${avgTxt(avg(an, 'q_event'))}</td><td>${avgTxt(avg(an, 'q_venue'))}</td><td>${avgTxt(avg(an, 'q_staff'))}</td>
      <td>${an.filter((x) => x.comment).length}</td></tr>`;
  }).join('');

  const comments = rows.filter((x) => x.comment).sort((a, b) => (a.reply_status === 'bekliyor' ? -1 : 0) - (b.reply_status === 'bekliyor' ? -1 : 0) || new Date(b.answered_at) - new Date(a.answered_at));
  $('#svBody').innerHTML = `
    <h3 class="sv-h">Etkinliklere göre</h3>
    <div class="table-wrap"><table>
      <thead><tr><th>Etkinlik</th><th>Anket</th><th>Yanıt</th><th>Etkinlik</th><th>Mekân</th><th>Çalışanlar</th><th>Yorum</th></tr></thead>
      <tbody>${evRows || '<tr><td colspan="7" class="muted" style="text-align:center;padding:24px">Henüz anket yok. Dönemi biten etkinliklerde kayıtlılara anket SMS’i kendiliğinden gider.</td></tr>'}</tbody>
    </table></div>
    <h3 class="sv-h">Görüş, öneri ve şikâyetler <span class="muted">(${comments.length})</span></h3>
    <div class="sv-list">${comments.map(card).join('') || '<p class="muted">Bu seçimde yorum yok.</p>'}</div>`;
}
function card(x) {
  const t = TYPE[x.comment_type] || TYPE.gorus, rs = REPLY[x.reply_status], rep = sms.get(`${x.id}:yanit`);
  return `<article class="sv-card${x.reply_status === 'bekliyor' ? ' wait' : ''}">
    <header><span class="status ${t[1]}">${t[0]}</span>${rs ? ` <span class="status ${rs[1]}">${rs[0]}</span>` : ''}
      <span class="muted">${fmtDateTime(x.answered_at)}</span></header>
    <p class="sv-ev"><b>${esc(x.event_title)}</b></p>
    <blockquote>${esc(x.comment)}</blockquote>
    <p class="muted sv-meta">${esc(x.person_name || '')}${x.phone ? ' · ' + maskPhone(x.phone) : ''}${x.neighborhood ? ' · ' + esc(x.neighborhood) : ''}
      · Etkinlik: ${SCALE[x.q_event] || '—'} · Mekân: ${SCALE[x.q_venue] || '—'} · Çalışanlar: ${SCALE[x.q_staff] || '—'}</p>
    ${x.reply_text ? `<p class="sv-reply"><b>Yanıtımız${x.replied_at ? ' (' + fmtDateTime(x.replied_at) + ')' : ''}:</b> ${esc(x.reply_text)}${rep ? ` <span class="muted">· ${SMS[rep.status] || ''}${rep.status !== 'gonderildi' && rep.error ? ' (' + esc(rep.error) + ')' : ''}</span>` : ''}</p>` : ''}
    <div class="sv-act">
      ${x.phone ? `<button class="btn sm" data-rep="${x.id}">${x.reply_text ? 'Yeniden yanıtla' : 'SMS ile yanıtla'}</button>` : ''}
      ${x.reply_status === 'bekliyor' ? `<button class="btn sm ghost" data-done="${x.id}" title="Telefonla dönüldüyse ya da dönüş gerekmiyorsa">Dönüş gerekmiyor</button>` : ''}
    </div></article>`;
}
['#svEv', '#svPeriod', '#svFilter'].forEach((s) => $(s).addEventListener('change', render));
$('#svSearch').addEventListener('input', render);
$('#svBody').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.rep) openReply(list.find((x) => x.id === +b.dataset.rep));
  if (b.dataset.done) {
    const { error } = await sb.from('surveys').update({ reply_status: 'kapandi' }).eq('id', +b.dataset.done);
    if (error) return toast(errMsg(error), 'err');
    toast('Kapatıldı.'); openSurveys();
  }
});

/* --- SMS ile yanıt --- */
function smsCount(t) {
  const uni = /[^\x00-\x7F]/.test(t), n = t.length;
  const per = uni ? (n > 70 ? 67 : 70) : (n > 160 ? 153 : 160);
  return { n, parts: Math.max(1, Math.ceil(n / per)), uni };
}
function openReply(x) {
  replying = x;
  $('#svrWho').innerHTML = `<b>${esc(x.person_name || '')}</b> · ${maskPhone(x.phone)}<br><span class="muted">${esc(x.event_title)}</span><blockquote>${esc(x.comment)}</blockquote>`;
  $('#svrText').value = x.reply_text || 'Nilüfer Belediyesi: ';
  $('#svrErr').classList.remove('show');
  count(); modal.classList.add('open');
  setTimeout(() => { const t = $('#svrText'); t.focus(); t.setSelectionRange(t.value.length, t.value.length); }, 50);
}
function count() {
  const c = smsCount($('#svrText').value);
  $('#svrCount').textContent = `${c.n} / 480 karakter · ${c.parts} SMS${c.uni ? ' (Türkçe karakter var: SMS başına 70 karakter)' : ''}`;
}
$('#svrText').addEventListener('input', count);
modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('[data-close]')) modal.classList.remove('open'); });
$('#svrForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const t = $('#svrText').value.trim(), err = $('#svrErr');
  if (t.length < 25) { err.textContent = 'Yanıt metnini yazın.'; err.classList.add('show'); return; }
  const btn = $('#svrSend'); btn.disabled = true;
  const { error } = await sb.rpc('survey_reply', { p_id: replying.id, p_text: t });
  if (error) { btn.disabled = false; err.textContent = errMsg(error); err.classList.add('show'); return; }
  const { data } = await sb.functions.invoke('sms-kuyruk', { body: {} });   // yanıt SMS'i hemen gitsin
  btn.disabled = false; modal.classList.remove('open');
  toast(data?.sent ? 'Yanıt SMS ile gönderildi.' : 'Yanıt kaydedildi; SMS sıraya alındı' + (data?.error ? ` (${data.error})` : '') + '.');
  openSurveys();
});

/* --- CSV (Excel) --- */
$('#svCsv').addEventListener('click', () => {
  const rows = filtered();
  const head = ['Etkinlik', 'Etkinlik tarihi', 'Kaynak', 'Ad soyad', 'Telefon', 'Anket SMS', 'Yanıt tarihi', 'Mahalle', 'Etkinlik (1-5)', 'Mekân (1-5)', 'Çalışanlar (1-5)', 'Tür', 'Görüş / öneri / şikâyet', 'Dönüş istedi', 'Dönüş durumu', 'Yanıtımız'];
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = rows.map((x) => [x.event_title, x.event_date || '', x.source === 'bilet' ? 'Bilet sitesi' : 'Site', x.person_name, x.phone,
    SMS[sms.get(`${x.id}:anket`)?.status] || '', x.answered_at ? fmtDateTime(x.answered_at) : '', x.neighborhood, x.q_event, x.q_venue, x.q_staff,
    TYPE[x.comment_type]?.[0] || '', x.comment, x.wants_reply ? 'Evet' : '', REPLY[x.reply_status]?.[0] || '', x.reply_text].map(q).join(';'));
  const blob = new Blob(['﻿' + [head.map(q).join(';'), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `degerlendirme-anketleri-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
});
