// Haberler: nilufer.bel.tr "Kültür ve Sanat Kenti" haberleri (Edge Function nilufer-haber-sync ile her gün aktarılır)
// haberler.html → liste (arama, sayfalama); haber.html?s=<kısa ad> → haber ayrıntısı
import { sb, $, esc, errMsg, mountChrome, initAccount, cssUrl } from './lib.js?v=102';

mountChrome('haber');
initAccount();

const PAGE = document.querySelector('main')?.dataset.news;
const trLong = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
if (PAGE === 'list') {
  const STEP = 12;
  let shown = STEP, all = [];
  const box = $('#newsList');
  const { data, error } = await sb.from('news').select('slug,title,published_on,image_url,summary,tags').order('published_on', { ascending: false }).order('id', { ascending: false }).limit(500);
  if (error) box.innerHTML = `<div class="empty">${esc(errMsg(error))}</div>`;
  else {
    all = data || [];
    const draw = () => {
      const q = $('#nQ').value.trim().toLocaleLowerCase('tr');
      const xs = q ? all.filter((n) => `${n.title} ${n.summary || ''} ${(n.tags || []).join(' ')}`.toLocaleLowerCase('tr').includes(q)) : all;
      box.innerHTML = xs.slice(0, shown).map((n) => `<a class="ncard ncard-l" href="haber.html?s=${encodeURIComponent(n.slug)}">
          <div class="nimg" style="background-image:${cssUrl(n.image_url)}"></div>
          <div class="nbody"><time>${esc(trLong(n.published_on))}</time><h3>${esc(n.title)}</h3>${n.summary ? `<p>${esc(n.summary)}</p>` : ''}</div></a>`).join('')
        || `<div class="empty">${q ? 'Aramaya uyan haber yok.' : 'Henüz haber yok.'}</div>`;
      $('#nMore').hidden = xs.length <= shown;
    };
    $('#nQ').addEventListener('input', () => { shown = STEP; draw(); });
    $('#nMore').addEventListener('click', () => { shown += STEP; draw(); });
    draw();
  }
}

if (PAGE === 'detail') {
  const slug = new URLSearchParams(location.search).get('s') || '';
  const box = $('#haber');
  const { data: n, error } = await sb.from('news').select('*').eq('slug', slug).maybeSingle();
  if (error || !n) box.innerHTML = `<div class="empty" style="margin-top:20px">${error ? esc(errMsg(error)) : 'Haber bulunamadı.'}</div>`;
  else {
    document.title = `${n.title} | Nilüfer Belediyesi Kültür ve Sanat`;
    // metin aktarımda temizlenmiş sade HTML; yine de yalnız izinli etiketler bırakılır
    const tpl = document.createElement('template'); tpl.innerHTML = n.body_html || '';
    tpl.content.querySelectorAll('*').forEach((el) => {
      if (!/^(P|STRONG|EM|BR|UL|OL|LI|H2|H3|H4|A|BLOCKQUOTE)$/.test(el.tagName)) { el.replaceWith(...el.childNodes); return; }
      [...el.attributes].forEach((a) => { if (!(el.tagName === 'A' && ['href', 'target', 'rel'].includes(a.name))) el.removeAttribute(a.name); });
      if (el.tagName === 'A' && !/^https:\/\//.test(el.getAttribute('href') || '')) el.removeAttribute('href');
    });
    const gallery = (n.images || []).filter((u) => u !== n.image_url);
    box.innerHTML = `
      <time class="news-date">${esc(trLong(n.published_on))}</time>
      <h1 class="page-title news-title">${esc(n.title)}</h1>
      ${n.image_url ? `<img class="news-hero" src="${esc(n.image_url)}" alt="">` : ''}
      <div class="news-body"></div>
      ${gallery.length ? `<h2 class="news-sub">Fotoğraflar</h2><div class="news-gallery">${gallery.map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="" loading="lazy"></a>`).join('')}</div>` : ''}
      ${(n.tags || []).length ? `<div class="news-tags">${n.tags.map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
      <p class="news-src">Kaynak: <a href="${esc(n.url)}" target="_blank" rel="noopener">nilufer.bel.tr</a></p>`;
    box.querySelector('.news-body').append(tpl.content);
  }
}
