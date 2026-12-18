// Yönetim paneli: sanatçı başvuruları (değerlendirme, sanatçı havuzu, etkinlik için seçme, puan / etiket / iç not)
import { sb, $, esc, errMsg, toast } from './lib.js?v=101';

const TZ = { timeZone: 'Europe/Istanbul' };
const ST = {
  alindi: ['Yeni', 'yedek'], inceleniyor: ['İnceleniyor', 'yedek'], ek_bilgi: ['Ek bilgi istendi', 'warn'], havuzda: ['Sanatçı havuzunda', 'kayitli'],
  secildi: ['Seçildi', 'kayitli'], reddedildi: ['Olumsuz', 'iptal'], geri_cekildi: ['Geri çekildi', 'iptal'], yanit: ['Ek bilgi gönderildi', 'yedek'],
};
const ACTIVE = ['alindi', 'inceleniyor', 'ek_bilgi'];
const TYPE = { solo: 'Solo sanatçı', grup: 'Grup / topluluk', kurum: 'Kurum / dernek' };
const FEE = { ucretsiz: 'Ücretsiz katılabilir', ucretli: 'Ücretli', gorusulur: 'Görüşülebilir' };
const modal = $('#artistModal');
let apps = [], st = null, loaded = false;

const disc = (a) => (a.discipline === 'Diğer' && a.discipline_other ? a.discipline_other : a.discipline);
const day = (d) => new Date(d).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric', ...TZ });
const stars = (n, edit = false) => [1, 2, 3, 4, 5].map((i) => (edit ? `<button type="button" class="sa-star ${i <= (n || 0) ? 'on' : ''}" data-star="${i}" aria-label="${i} puan">★</button>` : `<i class="${i <= (n || 0) ? 'on' : ''}">★</i>`)).join('');
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };

export async function artistBadge() {
  const { count } = await sb.from('artist_applications').select('id', { count: 'exact', head: true }).eq('status', 'alindi');
  $('#saBadge').textContent = count || ''; $('#saBadge').style.display = count ? '' : 'none';
}
export async function openArtists() {
  if (!loaded) { await loadSettings(); loaded = true; }
  await loadApps();
}
async function loadApps() {
  const { data, error } = await sb.from('artist_applications').select('*').order('created_at', { ascending: false }).limit(1000);
  if (error) { $('#saList').innerHTML = `<p class="empty">${esc(errMsg(error))}</p>`; return; }
  apps = data || [];
  const discs = [...new Set(apps.map(disc))].sort((a, b) => a.localeCompare(b, 'tr'));
  const cur = $('#saDisc').value;
  $('#saDisc').innerHTML = '<option value="">Tüm alanlar</option>' + discs.map((d) => `<option ${d === cur ? 'selected' : ''}>${esc(d)}</option>`).join('');
  const n = apps.filter((a) => a.status === 'alindi').length;
  $('#saBadge').textContent = n || ''; $('#saBadge').style.display = n ? '' : 'none';
  render();
}
function filtered() {
  const f = $('#saStatus').value, d = $('#saDisc').value, o = $('#saOcc').value, q = $('#saQ').value.toLocaleLowerCase('tr').trim();
  return apps.filter((a) => (f === 'aktif' ? ACTIVE.includes(a.status) : !f || a.status === f) && (!d || disc(a) === d) && (!o || a.occasions.includes(o)) &&
    (!q || `${a.app_no} ${a.artist_name} ${a.contact_name} ${a.city || ''} ${disc(a)} ${a.tags.join(' ')}`.toLocaleLowerCase('tr').includes(q)));
}
function render() {
  const c = (s) => apps.filter((a) => (Array.isArray(s) ? s.includes(a.status) : a.status === s)).length;
  $('#saStats').innerHTML = [['aktif', 'Değerlendirmede', c(ACTIVE)], ['alindi', 'Yeni', c('alindi')], ['havuzda', 'Sanatçı havuzu', c('havuzda')], ['secildi', 'Seçilen', c('secildi')]]
    .map(([k, l, n]) => `<button type="button" class="sa-stat ${$('#saStatus').value === k ? 'on' : ''}" data-f="${k}"><b>${n}</b><span>${l}</span></button>`).join('');
  const list = filtered();
  $('#saList').innerHTML = list.map((a) => {
    const [label, cls] = ST[a.status] || [a.status, ''];
    return `<article class="sa-card" data-open="${a.id}" tabindex="0">
      <div class="sa-card-top"><span class="sa-disc">${esc(disc(a))}</span><span class="status ${cls}">${label}</span></div>
      <h4>${esc(a.artist_name)}</h4>
      <div class="muted sa-meta">${TYPE[a.applicant_type]}${a.applicant_type !== 'solo' ? ` · ${a.members} kişi` : ''}${a.city ? ` · ${esc(a.city)}` : ''} · ${a.duration_min} dk</div>
      <p class="sa-bio">${esc(a.bio)}</p>
      ${a.occasions.length ? `<div class="sa-tags">${a.occasions.slice(0, 3).map((o) => `<span>${esc(o.replace(/ \(.*\)$/, ''))}</span>`).join('')}${a.occasions.length > 3 ? `<span>+${a.occasions.length - 3}</span>` : ''}</div>` : ''}
      ${a.tags.length ? `<div class="sa-tags own">${a.tags.map((t) => `<span>#${esc(t)}</span>`).join('')}</div>` : ''}
      <div class="sa-card-foot"><span class="sa-stars">${stars(a.rating)}</span><span class="muted">${esc(a.app_no)} · ${day(a.created_at)}</span>
        <span class="sa-ic" title="${a.links.length} bağlantı, ${a.files.length} belge">🔗 ${a.links.length} · 📎 ${a.files.length}</span></div>
      ${a.status === 'secildi' && a.selected_for ? `<div class="sa-sel">★ ${esc(a.selected_for)}</div>` : ''}
    </article>`;
  }).join('') || '<p class="empty" style="grid-column:1/-1">Bu filtreye uygun başvuru yok.</p>';
}

async function openApp(id) {
  const a = apps.find((x) => x.id === id); if (!a) return;
  const [{ data: ev }, files] = await Promise.all([
    sb.from('artist_app_events').select('*').eq('app_id', id).order('created_at'),
    Promise.all((a.files || []).map(async (f) => {
      const { data } = await sb.storage.from('sanatci').createSignedUrl(f.path, 900);
      const img = /\.(jpe?g|png)$/i.test(f.name);
      return `<a class="sa-file" href="${esc(data?.signedUrl || '#')}" target="_blank" rel="noopener">${img && data?.signedUrl ? `<img src="${esc(data.signedUrl)}" alt="">` : '<span>PDF</span>'}<small>${esc(f.name)}</small></a>`;
    })),
  ]);
  const [label, cls] = ST[a.status] || [a.status, ''];
  const row = (k, v) => (v ? `<tr><th>${k}</th><td>${v}</td></tr>` : '');
  $('#amTitle').textContent = a.artist_name;
  $('#amSub').innerHTML = `${esc(a.app_no)} · ${esc(disc(a))} · <span class="status ${cls}">${label}</span>`;
  $('#amBody').innerHTML = `
    ${a.status === 'secildi' && a.selected_for ? `<div class="info" style="margin-top:10px"><b>Seçildiği etkinlik:</b> ${esc(a.selected_for)}</div>` : ''}
    <table class="kv">
      ${row('Başvuran', `${TYPE[a.applicant_type]}${a.applicant_type !== 'solo' ? ` · ${a.members} kişi` : ''}${a.city ? ` · ${esc(a.city)}` : ''}`)}
      ${row('Yetkili', `${esc(a.contact_name)} · <a href="tel:${esc(a.contact_phone)}">${esc(a.contact_phone)}</a> · <a href="mailto:${esc(a.contact_email)}">${esc(a.contact_email)}</a>`)}
      ${row('Tanıtım', esc(a.bio).replace(/\n/g, '<br>'))}
      ${row('Etkinlik önerisi', esc(a.program).replace(/\n/g, '<br>'))}
      ${row('Süre', `${a.duration_min} dakika`)}
      ${row('İzleyici', esc(a.audiences.join(', ')))}
      ${row('Mekân', esc(a.spaces.join(', ')))}
      ${row('Uygun etkinlikler', esc(a.occasions.join(', ')))}
      ${row('Teknik ihtiyaçlar', esc(a.tech_needs || '').replace(/\n/g, '<br>'))}
      ${row('Ücret', `${FEE[a.fee_type]}${a.fee_amount != null ? ` · ${Number(a.fee_amount).toLocaleString('tr-TR')} ₺` : ''}`)}
      ${row('Bağlantılar', a.links.map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(host(u))}</a>`).join(' · '))}
    </table>
    ${files.length ? `<label>Belgeler</label><div class="sa-files">${files.join('')}</div>` : ''}
    <div class="sa-eval">
      <div><label>Değerlendirme puanı</label><div class="sa-rate" id="amRate" data-v="${a.rating || 0}">${stars(a.rating, true)}</div></div>
      <div><label for="amTags">Etiketler <span class="muted" style="font-weight:400">(virgülle; örn. halk müziği, çocuk, 23 Nisan)</span></label><input id="amTags" value="${esc(a.tags.join(', '))}"></div>
    </div>
    <label for="amInternal">İç not <span class="muted" style="font-weight:400">(yalnız yönetim görür)</span></label>
    <textarea id="amInternal" rows="2" maxlength="3000">${esc(a.internal_note || '')}</textarea>
    <div style="text-align:right;margin-top:8px"><button class="btn sm ghost" data-meta="1">Puan, etiket ve notu kaydet</button></div>

    <h4 class="f-sec">Karar ve başvurana dönüş</h4>
    <label for="amSel">Seçildiği etkinlik ve tarih <span class="muted" style="font-weight:400">(yalnız “Etkinlik için seç” için)</span></label>
    <input id="amSel" maxlength="200" placeholder="Örn. 29 Ekim Cumhuriyet Bayramı Konseri — 29.10.2027" value="${esc(a.selected_for || '')}">
    <label for="amNote">Başvurana iletilecek açıklama <span class="muted" style="font-weight:400">(e-postaya ve başvuranın ekranına eklenir; “Ek bilgi iste” için zorunlu)</span></label>
    <textarea id="amNote" rows="2" maxlength="2000"></textarea>
    <div class="hm-actions">
      ${a.status === 'alindi' ? '<button class="btn ghost" data-set="inceleniyor">İncelemeye al</button>' : ''}
      ${a.status !== 'geri_cekildi' ? `<button class="btn ghost" data-set="ek_bilgi">Ek bilgi iste</button>
        ${a.status !== 'havuzda' ? '<button class="btn" data-set="havuzda">Sanatçı havuzuna al</button>' : ''}
        <button class="btn" data-set="secildi">Etkinlik için seç</button>
        ${a.status !== 'reddedildi' ? '<button class="btn danger" data-set="reddedildi">Olumsuz</button>' : ''}` : ''}
    </div>
    <p class="err" id="amErr"></p>
    <label>Geçmiş</label>
    <ol class="hist">${(ev || []).map((h) => `<li><b>${(ST[h.status] || [h.status])[0]}</b>${h.by_staff ? ' <span class="muted">(müdürlük)</span>' : ''} <span class="muted">${new Date(h.created_at).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short', ...TZ })}</span>${h.note ? `<div class="muted">${esc(h.note)}</div>` : ''}</li>`).join('')}</ol>`;
  modal.dataset.id = id;
  modal.classList.add('open');
}

$('#amBody').addEventListener('click', async (e) => {
  const id = +modal.dataset.id;
  const star = e.target.closest('[data-star]');
  if (star) {
    const box = $('#amRate'), v = +star.dataset.star === +box.dataset.v ? 0 : +star.dataset.star;
    box.dataset.v = v; box.querySelectorAll('[data-star]').forEach((b) => b.classList.toggle('on', +b.dataset.star <= v));
    return;
  }
  if (e.target.closest('[data-meta]')) {
    const rating = +$('#amRate').dataset.v || null;
    const { error } = await sb.rpc('admin_set_artist_meta', { p_id: id, p_internal_note: $('#amInternal').value, p_rating: rating,
      p_tags: $('#amTags').value.split(',').map((t) => t.trim()).filter(Boolean) });
    if (error) return toast(errMsg(error), 'err');
    toast('Kaydedildi.'); await loadApps(); return;
  }
  const b = e.target.closest('[data-set]'); if (!b) return;
  const s = b.dataset.set;
  if (s === 'reddedildi' && b.dataset.sure !== '1') { b.dataset.sure = '1'; const t = b.textContent; b.textContent = 'Emin misiniz?'; setTimeout(() => { b.dataset.sure = ''; b.textContent = t; }, 4000); return; }
  b.disabled = true;
  const { error } = await sb.rpc('admin_set_artist_status', { p_id: id, p_status: s, p_note: $('#amNote').value, p_selected_for: $('#amSel').value });
  if (error) { $('#amErr').textContent = errMsg(error); b.disabled = false; return; }
  toast({ inceleniyor: 'İncelemeye alındı; başvurana e-posta sıraya alındı.', ek_bilgi: 'Ek bilgi istendi; başvurana e-posta sıraya alındı.',
    havuzda: 'Sanatçı havuzuna alındı; başvurana e-posta sıraya alındı.', secildi: 'Etkinlik için seçildi; başvurana e-posta sıraya alındı.',
    reddedildi: 'Başvuru olumsuz sonuçlandı; başvurana e-posta sıraya alındı.' }[s]);
  await loadApps(); openApp(id);
});
modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('[data-close]')) modal.classList.remove('open'); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') modal.classList.remove('open'); });

$('#saList').addEventListener('click', (e) => { const c = e.target.closest('[data-open]'); if (c) openApp(+c.dataset.open); });
$('#saList').addEventListener('keydown', (e) => { if (e.key === 'Enter') { const c = e.target.closest('[data-open]'); if (c) openApp(+c.dataset.open); } });
$('#saStats').addEventListener('click', (e) => { const b = e.target.closest('[data-f]'); if (!b) return; $('#saStatus').value = b.dataset.f; render(); });
['#saStatus', '#saDisc', '#saOcc'].forEach((s) => $(s).addEventListener('change', render));
$('#saQ').addEventListener('input', render);
$('#saTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-sa]'); if (!b) return;
  document.querySelectorAll('#saTabs button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('[data-sap]').forEach((p) => (p.style.display = p.dataset.sap === b.dataset.sa ? '' : 'none'));
});

/* CSV: filtrelenmiş liste (sanatçı havuzu dökümü için) */
$('#saCsv').addEventListener('click', () => {
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['Başvuru no', 'Tarih', 'Durum', 'Sanatçı / grup', 'Tür', 'Kişi', 'Alan', 'Şehir', 'Yetkili', 'Telefon', 'E-posta', 'Süre (dk)', 'İzleyici', 'Mekân', 'Uygun etkinlikler', 'Ücret', 'Tutar', 'Puan', 'Etiketler', 'Seçildiği etkinlik', 'Bağlantılar'];
  const rows = filtered().map((a) => [a.app_no, day(a.created_at), (ST[a.status] || [a.status])[0], a.artist_name, TYPE[a.applicant_type], a.members, disc(a), a.city, a.contact_name, a.contact_phone,
    a.contact_email, a.duration_min, a.audiences.join(', '), a.spaces.join(', '), a.occasions.join(', '), FEE[a.fee_type], a.fee_amount ?? '', a.rating ?? '', a.tags.join(', '), a.selected_for, a.links.join(' ')].map(cell).join(';'));
  const blob = new Blob(['﻿' + [head.map(cell).join(';'), ...rows].join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = 'sanatci-basvurulari.csv'; document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

/* Ayarlar */
async function loadSettings() {
  const { data } = await sb.from('artist_settings').select('*').eq('id', 1).maybeSingle();
  if (!data) return;
  st = data;
  $('#saOpen').checked = st.is_open; $('#saInfoT').value = st.info || '';
  $('#saDiscs').value = st.disciplines.join(', '); $('#saOccs').value = st.occasions.join('\n');
  $('#saKvkk').value = st.kvkk_url || ''; $('#saNotify').value = st.notify_email || '';
  $('#saOcc').innerHTML = '<option value="">Tüm etkinlik türleri</option>' + st.occasions.map((o) => `<option value="${esc(o)}">${esc(o.replace(/ \(.*\)$/, ''))}</option>`).join('');
}
$('#saSetForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = (s) => $(s).value.trim() || null;
  const discs = $('#saDiscs').value.split(',').map((x) => x.trim()).filter(Boolean), occs = $('#saOccs').value.split('\n').map((x) => x.trim()).filter(Boolean);
  if (!discs.length || !occs.length) return ($('#saErr').textContent = 'En az bir sanat alanı ve bir etkinlik türü girin.');
  if (v('#saKvkk') && !/^https:\/\//.test(v('#saKvkk'))) return ($('#saErr').textContent = 'Bağlantı https:// ile başlamalı.');
  if (v('#saNotify') && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v('#saNotify'))) return ($('#saErr').textContent = 'Birim e-postası geçersiz.');
  $('#saErr').textContent = '';
  const { error } = await sb.from('artist_settings').update({ is_open: $('#saOpen').checked, info: v('#saInfoT'), disciplines: discs, occasions: occs,
    kvkk_url: v('#saKvkk'), notify_email: v('#saNotify'), updated_at: new Date().toISOString() }).eq('id', 1);
  if (error) return ($('#saErr').textContent = errMsg(error));
  toast('Sanatçı başvuru ayarları kaydedildi.'); loadSettings();
});
