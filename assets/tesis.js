import { sb, $, esc, errMsg, mountChrome, initAccount, cssUrl, fmtDate, requirementParts, CATALOG_URL, catalogSearchUrl } from './lib.js?v=99';

mountChrome('tesis');
initAccount();

const id = +new URLSearchParams(location.search).get('id');
const box = $('#tesis');

const [v, imgs, rms, evs] = await Promise.all([
  sb.from('venues').select('*').eq('id', id).maybeSingle(),
  sb.from('venue_images').select('image_url,sort').eq('venue_id', id).order('sort').order('id'),
  sb.from('rooms').select('id,name,capacity,sort,study_open').eq('venue_id', id).order('sort').order('name'),
  sb.rpc('get_workshops'),
]);

if (v.error || !v.data) {
  box.innerHTML = `<div class="empty" style="margin-top:20px">${v.error ? esc(errMsg(v.error)) : 'Tesis bulunamadı.'}</div>`;
} else {
  const t = v.data, images = imgs.data || [], rooms = rms.data || [];
  const events = (evs.data || []).filter((e) => e.venue_id === id);
  document.title = `${t.name} | Nilüfer Belediyesi Etkinlikler`;
  box.innerHTML = `
    <h1 class="page-title" style="margin-top:14px">${esc(t.name)}</h1>
    ${t.address ? `<p class="page-sub">${esc(t.address)}</p>` : ''}
    <div class="tesis-hero">
      <div>
        <div class="tesis-main-img" id="mainImg" style="background-image:${cssUrl(images[0]?.image_url)}"></div>
        ${images.length > 1 ? `<div class="tesis-thumbs">${images.map((i, n) => `<button class="${n ? '' : 'on'}" data-i="${n}" style="background-image:${cssUrl(i.image_url)}" aria-label="Resim ${n + 1}"></button>`).join('')}</div>` : ''}
      </div>
      <div class="panel">
        ${t.description ? `<p style="white-space:pre-line">${esc(t.description)}</p>` : ''}
        ${t.phone ? `<p class="meta" style="margin-top:10px"><b>Telefon:</b>&nbsp;<a href="tel:${esc(t.phone)}">${esc(t.phone)}</a></p>` : ''}
        ${t.map_url && /^https:\/\//.test(t.map_url) ? `<p style="margin-top:12px"><a class="btn" href="${esc(t.map_url)}" target="_blank" rel="noopener">Haritada Göster</a></p>` : ''}
        ${rooms.length ? `<h3 style="font-size:15px;margin-top:18px">Salonlar ve Odalar</h3>
          <div class="room-chips">${rooms.map((r) => `<span class="req">${esc(r.name)}${r.capacity ? ` · ${r.capacity} kişi` : ''}</span>`).join('')}</div>` : ''}
      </div>
    </div>
    ${rooms.some((r) => r.study_open) ? `<section class="block catalog-box sp-promo">
      <div><h2>Çalışma alanında yer ayırtın</h2><p>Bu kütüphanenin çalışma alanında boş sandalyeleri görün, istediğiniz saat için yerinizi ayırtın.</p></div>
      <a class="btn" href="calisma.html?oda=${rooms.find((r) => r.study_open).id}">Yer ayırt</a>
    </section>` : ''}
    ${t.kind === 'kutuphane' ? `<section class="block catalog-box">
      <div><h2>Katalogda kitap ara</h2><p>Nilüfer Belediyesi kütüphanelerindeki tüm kitaplar. Sonuçlar kütüphane kataloğunda, yeni sekmede açılır.</p></div>
      <form id="catForm" class="catalog-form" role="search">
        <label class="sr-only" for="catQ">Aranacak kitap, yazar ya da konu</label>
        <input id="catQ" minlength="3" required placeholder="Kitap adı, yazar ya da konu (en az 3 harf)">
        <label class="sr-only" for="catField">Arama alanı</label>
        <select id="catField"><option value="tum_txt">Tümünde</option><option value="qEser_txt">Eser adı</option><option value="qYazarlar_txt">Yazar</option><option value="qKonu_txt">Konu</option><option value="kunyeISBNISSN_txt">ISBN</option></select>
        <button class="btn" type="submit">Ara</button>
      </form>
      <a class="muted" href="${CATALOG_URL}" target="_blank" rel="noopener">Kataloğun ana sayfasına git →</a>
    </section>` : ''}
    <section class="block">
      <div class="shead"><div><h2>Bu Tesisteki Etkinlikler</h2><p>${events.length} etkinlik</p></div>
        ${events.length ? `<a class="btn" href="ucretsiz.html?tesis=${id}">Bu tesisteki ücretsiz kurslar</a>` : ''}</div>
      ${events.length ? events.map((e) => `
        <div class="reg-item">
          <div><h4>${esc(e.title)}${e.term_label ? ` <span class="term-chip">${esc(e.term_label)}</span>` : ''}</h4>
            <div class="meta">${esc(e.room_name ? e.room_name + ' · ' : '')}${esc(e.schedule)}${e.start_date ? ' · Başlangıç: ' + fmtDate(e.start_date) : ''}</div>
            ${requirementParts(e).length ? `<div class="reqs">${requirementParts(e).map((r) => `<span class="req">${esc(r)}</span>`).join('')}</div>` : ''}</div>
          <span class="status ${e.taken >= e.capacity ? 'yedek' : 'kayitli'}">${e.taken >= e.capacity ? 'Kontenjan dolu' : `${e.capacity - e.taken} yer var`}</span>
        </div>`).join('') : '<div class="empty">Bu tesiste şu an açık etkinlik bulunmuyor.</div>'}
    </section>`;
  $('#catForm')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const q = $('#catQ').value.trim(); if (q.length < 3) return $('#catQ').reportValidity();
    window.open(catalogSearchUrl(q, $('#catField').value), '_blank', 'noopener');
  });
  box.querySelector('.tesis-thumbs')?.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-i]'); if (!b) return;
    $('#mainImg').style.backgroundImage = cssUrl(images[+b.dataset.i].image_url);
    box.querySelectorAll('.tesis-thumbs button').forEach((x) => x.classList.toggle('on', x === b));
  });
}
