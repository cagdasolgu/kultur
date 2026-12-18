// Çalışma alanı kat planı: masa ve sandalye konumları (kullanıcı ve personel sayfası ortak)
import { esc } from './lib.js?v=103';

export const SEAT = 22;   // sandalye çapı (plan birimi)
export const GAP = 4;
/** Masanın çevresinde sandalyeler için bırakılan pay */
export const MARGIN = SEAT + GAP + 4;

/** Masanın sandalyelerinin merkezleri (plan birimi) */
export function seatPositions(t) {
  const n = t.seats, out = [];
  if (t.shape === 'round') {
    const cx = t.x + t.w / 2, cy = t.y + t.h / 2, rx = t.w / 2 + GAP + SEAT / 2, ry = t.h / 2 + GAP + SEAT / 2;
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
      out.push({ no: i + 1, x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
    }
    return out;
  }
  // Dikdörtgen: uzun kenarlara dağıt (yatay masada üst/alt, dikey masada sol/sağ)
  const horiz = t.w >= t.h;
  const a = n === 1 ? 0 : Math.ceil(n / 2), b = n - a;
  const side = (count, first, k0) => {
    for (let i = 0; i < count; i++) {
      const f = (i + 1) / (count + 1);
      if (horiz) out.push({ no: k0 + i, x: t.x + t.w * f, y: first ? t.y - GAP - SEAT / 2 : t.y + t.h + GAP + SEAT / 2 });
      else out.push({ no: k0 + i, x: first ? t.x - GAP - SEAT / 2 : t.x + t.w + GAP + SEAT / 2, y: t.y + t.h * f });
    }
  };
  if (n === 1) side(1, false, 1);
  else { side(a, true, 1); side(b, false, a + 1); }
  return out;
}

const pct = (v, of) => `${((v / of) * 100).toFixed(3)}%`;

/**
 * Planı çizer. state(t, no) → 'free' | 'busy' | 'mine' | 'sel' | 'off'
 * opt.editable: masalar sürüklenebilir görünümde (personel)
 */
export function planHtml(tables, W, H, state = () => 'free', opt = {}) {
  const items = tables.map((t0) => {
    // plan dışına taşan masa görünmez olmasın: çizerken plan içine al
    const t = { ...t0, w: Math.min(t0.w, W), h: Math.min(t0.h, H) };
    t.x = Math.max(0, Math.min(W - t.w, t0.x)); t.y = Math.max(0, Math.min(H - t.h, t0.y));
    const tb = `<div class="sp-table ${t.shape === 'round' ? 'round' : ''}${t.is_active === false ? ' off' : ''}${opt.selected === t.id ? ' sel' : ''}" data-t="${t.id}"
      style="left:${pct(t.x, W)};top:${pct(t.y, H)};width:${pct(t.w, W)};height:${pct(t.h, H)}"><span>${esc(t.label)}</span></div>`;
    const seats = seatPositions(t).map((s) => {
      const st = opt.editable ? 'plain' : state(t, s.no);
      const tag = opt.editable ? 'span' : 'button type="button"';
      return `<${tag} class="sp-seat ${st}" data-seat="${t.id}|${s.no}" ${st === 'busy' || st === 'off' ? 'disabled' : ''}
        title="${esc(t.label)} · ${s.no} nolu sandalye${st === 'busy' ? ' (dolu)' : st === 'mine' ? ' (sizin)' : ''}"
        style="left:${pct(s.x - SEAT / 2, W)};top:${pct(s.y - SEAT / 2, H)};width:${pct(SEAT, W)};height:${pct(SEAT, H)}">${s.no}</${tag.split(' ')[0]}>`;
    }).join('');
    return tb + seats;
  }).join('');
  return `<div class="sp-plan${opt.editable ? ' edit' : ''}" style="aspect-ratio:${W}/${H};max-width:${W}px">${items}</div>`;   // 1 plan birimi en fazla 1 piksel: küçük odada sandalyeler büyümesin
}

/** Plan içinde, diğer masalarla (sandalyeleri dahil) çakışmayan ilk boş yer; yoksa null */
export function freeSpot(tables, W, H, w, h, skipId = null) {
  const m = MARGIN, step = 20;
  const boxes = tables.filter((t) => t.id !== skipId).map((t) => ({ x: t.x - m, y: t.y - m, r: t.x + t.w + m, b: t.y + t.h + m }));
  for (let y = m; y + h + m <= H; y += step) {
    for (let x = m; x + w + m <= W; x += step) {
      if (!boxes.some((b) => x - m < b.r && x + w + m > b.x && y - m < b.b && y + h + m > b.y)) return { x, y };
    }
  }
  return null;
}
