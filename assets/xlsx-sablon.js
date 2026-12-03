// Kalite dokümanı "Etkinlik Programı" (H3.01.F01) Excel şablonunu tarayıcıda doldurur.
// Dış kütüphane yok: .xlsx bir zip arşivi; şablon açılır, yalnız sayfa XML'i değiştirilir, yeniden paketlenir.
// Böylece logo, kenarlıklar, yazı tipleri, sayfa düzeni ve doküman numarası aynen korunur.

const TEMPLATE = 'assets/sablon/etkinlik-programi.xlsx';
const FIRST_ROW = 8, TEMPLATE_ROWS = 20;            // şablonda 8–27. satırlar (20 satır) etkinlik satırı

/* ---------- zip okuma / yazma ---------- */
const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const hasRaw = (() => { try { new DecompressionStream('deflate-raw'); return true; } catch { return false; } })();
async function inflate(data, crc, size) {
  if (typeof DecompressionStream === 'undefined') throw new Error('Tarayıcınız Excel dosyası oluşturmayı desteklemiyor; tarayıcıyı güncelleyin ya da PDF olarak indirin.');
  let s;
  if (hasRaw) s = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  else {   // eski tarayıcılar: ham veriyi gzip kabına sarıp açar
    const w32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
    const gz = new Blob([new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 255]), data, new Uint8Array([...w32(crc), ...w32(size)])]);
    s = gz.stream().pipeThrough(new DecompressionStream('gzip'));
  }
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function unzip(buf) {
  const b = new Uint8Array(buf);
  let e = b.length - 22;
  while (e >= 0 && u32(b, e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Şablon dosyası okunamadı.');
  const n = u16(b, e + 10); let p = u32(b, e + 16);
  const files = [];
  for (let i = 0; i < n; i++) {
    const method = u16(b, p + 10), crc = u32(b, p + 16), csize = u32(b, p + 20), usize = u32(b, p + 24), nlen = u16(b, p + 28), xlen = u16(b, p + 30), clen = u16(b, p + 32), off = u32(b, p + 42);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nlen));
    const data0 = off + 30 + u16(b, off + 26) + u16(b, off + 28);
    const raw = b.subarray(data0, data0 + csize);
    files.push({ name, data: method === 0 ? raw.slice() : await inflate(raw, crc, usize) });
    p += 46 + nlen + xlen + clen;
  }
  return files;
}
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (d) => { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const canDeflate = (() => { try { new CompressionStream('deflate-raw'); return true; } catch { return false; } })();
async function deflate(data) {
  const s = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function zip(files) {
  const parts = [], central = []; let off = 0;
  const w16 = (v) => [v & 255, (v >>> 8) & 255], w32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (const f of files) {
    const name = new TextEncoder().encode(f.name), crc = crc32(f.data), comp = canDeflate ? await deflate(f.data) : f.data;   // sıkıştırma yoksa saklanır
    const head = [...w16(20), ...w16(0x0800), ...w16(canDeflate ? 8 : 0), ...w16(0), ...w16(0x21), ...w32(crc), ...w32(comp.length), ...w32(f.data.length), ...w16(name.length), ...w16(0)];
    parts.push(new Uint8Array([...w32(0x04034b50), ...head]), name, comp);
    central.push(new Uint8Array([...w32(0x02014b50), ...w16(20), ...head, ...w16(0), ...w16(0), ...w16(0), ...w32(0), ...w32(off)]), name);
    off += 30 + name.length + comp.length;
  }
  const csize = central.reduce((s, x) => s + x.length, 0);
  const end = new Uint8Array([...w32(0x06054b50), ...w16(0), ...w16(0), ...w16(files.length), ...w16(files.length), ...w32(csize), ...w32(off), ...w16(0)]);
  return new Blob([...parts, ...central, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/* ---------- sayfa XML'i ---------- */
const xmlEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const colOf = (ref) => ref.replace(/\d+/g, ''), rowOf = (ref) => +ref.replace(/\D+/g, '');
/** Bir hücreyi (stilini koruyarak) metin ya da sayı ile doldurur. */
function setCell(rowXml, ref, value) {
  const re = new RegExp(`<c r="${ref}"([^>]*?)(?:/>|>[\\s\\S]*?</c>)`);
  const m = rowXml.match(re);
  const style = (m?.[1] || '').match(/\ss="\d+"/)?.[0] || '';
  const cell = value === '' || value == null ? `<c r="${ref}"${style} />`
    : typeof value === 'number' ? `<c r="${ref}"${style}><v>${value}</v></c>`
    : `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(value)}</t></is></c>`;
  if (m) return rowXml.replace(re, cell);
  // hücre yoksa sütun sırasına göre ekle
  return rowXml.replace(/<\/row>$/, `${cell}</row>`);
}

/**
 * @param {{ month: string, year: number, date: string, rows: Array<{date:string,title:string,place:string,office:string,notes:string}> }} p
 *  month: "OCAK" gibi büyük harfli ay adı; date: belgenin tarihi (gg.aa.yyyy)
 */
export async function buildProgramXlsx(p) {
  const res = await fetch(TEMPLATE, { cache: 'no-cache' });
  if (!res.ok) throw new Error('Excel şablonu yüklenemedi.');
  const files = await unzip(await res.arrayBuffer());
  const dec = new TextDecoder(), enc = new TextEncoder();
  const get = (n) => files.find((f) => f.name === n);
  const sheetF = get('xl/worksheets/sheet1.xml'), wbF = get('xl/workbook.xml'), stF = get('xl/styles.xml');
  let sheet = dec.decode(sheetF.data), wb = dec.decode(wbF.data), styles = dec.decode(stF.data);

  // Şablonda AÇIKLAMALAR sütununun yazı rengi beyaz: aynı biçimde, siyah yazılı bir stil eklenir
  const noteStyle = {};
  {
    const fonts = styles.match(/<fonts count="(\d+)"[^>]*>/), fontId = +fonts[1];
    styles = styles.replace(fonts[0], fonts[0].replace(/count="\d+"/, `count="${fontId + 1}"`))
      .replace('</fonts>', '<font><sz val="10" /><name val="Arial Tur" /><charset val="162" /></font></fonts>');
    const xfsHead = styles.match(/<cellXfs count="(\d+)"[^>]*>/);
    const xfsBody = styles.slice(styles.indexOf(xfsHead[0]) + xfsHead[0].length, styles.indexOf('</cellXfs>'));
    const xfs = xfsBody.match(/<xf [^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g);
    let n = +xfsHead[1]; const add = [];
    for (const id of [36, 37, 38]) {
      if (!xfs[id]) continue;
      add.push(xfs[id].replace(/fontId="\d+"/, `fontId="${fontId}"`)); noteStyle[id] = n++;
    }
    styles = styles.replace(xfsHead[0], xfsHead[0].replace(/count="\d+"/, `count="${n}"`)).replace('</cellXfs>', `${add.join('')}</cellXfs>`);
  }

  const extra = Math.max(0, p.rows.length - TEMPLATE_ROWS);
  const lastTpl = FIRST_ROW + TEMPLATE_ROWS - 1;          // 27

  // Satırları ayrıştır, gerekiyorsa 27. satırın kopyalarını ekleyip sonrakileri kaydır
  const head = sheet.slice(0, sheet.indexOf('<sheetData>') + '<sheetData>'.length);
  const tail = sheet.slice(sheet.indexOf('</sheetData>'));
  const body = sheet.slice(head.length, sheet.length - tail.length);
  const rows = [...body.matchAll(/<row r="(\d+)"[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g)].map((m) => ({ r: +m[1], xml: m[0] }));
  const renum = (xml, from, to) => xml.replace(`<row r="${from}"`, `<row r="${to}"`).replace(new RegExp(`(<c r="[A-Z]+)${from}"`, 'g'), `$1${to}"`);
  const out = [];
  for (const row of rows) {
    if (row.r <= lastTpl) out.push(row);
    if (row.r === lastTpl) for (let i = 1; i <= extra; i++) out.push({ r: lastTpl + i, xml: renum(row.xml, lastTpl, lastTpl + i) });
    if (row.r > lastTpl) out.push({ r: row.r + extra, xml: renum(row.xml, row.r, row.r + extra) });
  }
  // Etkinlik satırlarındaki F–H hücreleri siyah yazılı stile geçer
  for (const row of out) if (row.r >= FIRST_ROW && row.r <= lastTpl + extra)
    row.xml = row.xml.replace(/(<c r="[FGH]\d+"[^>]*?\ss=")(\d+)"/g, (m, a, id) => (noteStyle[id] != null ? `${a}${noteStyle[id]}"` : m));
  const at = (r) => out.find((x) => x.r === r);
  const put = (ref, v) => { const row = at(rowOf(ref)); if (row) row.xml = setCell(row.xml, ref, v); };

  // Başlık bilgileri
  put('H1', `: ${p.date}`);
  put('H2', ': 1');
  put('A5', `Program Ay / Yıl : ${p.month} / ${p.year}`);
  // Etkinlik satırları
  const total = TEMPLATE_ROWS + extra;
  for (let i = 0; i < total; i++) {
    const r = FIRST_ROW + i, x = p.rows[i];
    put(`A${r}`, i + 1);
    put(`B${r}`, x?.date || ''); put(`C${r}`, x?.title || ''); put(`D${r}`, x?.place || ''); put(`E${r}`, x?.office || ''); put(`F${r}`, x?.notes || '');
  }

  // Birleştirilmiş hücreler: şablon sonrası kaydır, yeni satırlara F:H ekle
  let merges = [...tail.matchAll(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"\s*\/>/g)].map((m) => [m[1], +m[2], m[3], +m[4]])
    .map(([c1, r1, c2, r2]) => (r1 > lastTpl ? [c1, r1 + extra, c2, r2 + extra] : [c1, r1, c2, r2]));
  for (let i = 1; i <= extra; i++) merges.push(['F', lastTpl + i, 'H', lastTpl + i]);
  let newTail = tail.replace(/<mergeCells count="\d+">[\s\S]*?<\/mergeCells>/,
    `<mergeCells count="${merges.length}">${merges.map(([c1, r1, c2, r2]) => `<mergeCell ref="${c1}${r1}:${c2}${r2}" />`).join('')}</mergeCells>`);
  sheet = head + out.map((x) => x.xml).join('') + newTail;
  sheet = sheet.replace(/<dimension ref="([A-Z]+\d+):([A-Z]+)(\d+)"/, (m, a, c, r) => `<dimension ref="${a}:${c}${+r + extra}"`)
    .replace(/<selection [^>]*\/>/, '<selection activeCell="A1" sqref="A1" />');

  // Sayfa adı ve yazdırma alanı
  const sheetName = p.month.slice(0, 31);
  wb = wb.replace(/<sheet name="[^"]*"/, `<sheet name="${xmlEsc(sheetName)}"`)
    .replace(/(<definedName name="_xlnm\.Print_Area"[^>]*>)[^!<]*!\$A\$1:\$H\$(\d+)/, (m, a, r) => `${a}'${xmlEsc(sheetName)}'!$A$1:$H$${+r + extra}`);

  sheetF.data = enc.encode(sheet); wbF.data = enc.encode(wb); stF.data = enc.encode(styles);
  return zip(files);
}

/* ---------- Basit rapor çalışma kitabı (şablonsuz, çok sayfalı) ---------- */
const colName = (i) => { let s = ''; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
/**
 * @param {Array<{ name: string, title?: string, head: string[], rows: Array<Array<string|number|null>>, widths?: number[], total?: Array<string|number|null> }>} sheets
 */
export async function buildReportXlsx(sheets) {
  const enc = new TextEncoder();
  const f = (name, text) => ({ name, data: enc.encode(text) });
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const cell = (ref, v, s) => (v === null || v === undefined || v === '' ? `<c r="${ref}" s="${s}"/>`
    : typeof v === 'number' ? `<c r="${ref}" s="${s === 1 ? 3 : s}"><v>${v}</v></c>`
    : `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`);
  const sheetXml = (sh) => {
    const rows = []; let r = 1;
    if (sh.title) { rows.push(`<row r="${r}" ht="22" customHeight="1">${cell(`A${r}`, sh.title, 4)}</row>`); r += 2; }
    rows.push(`<row r="${r}" ht="30" customHeight="1">${sh.head.map((h, i) => cell(`${colName(i)}${r}`, h, 2)).join('')}</row>`);
    const headRow = r; r++;
    for (const row of sh.rows) { rows.push(`<row r="${r}">${row.map((v, i) => cell(`${colName(i)}${r}`, v, 1)).join('')}</row>`); r++; }
    if (sh.total) rows.push(`<row r="${r}">${sh.total.map((v, i) => cell(`${colName(i)}${r}`, v, typeof v === 'number' ? 6 : 5)).join('')}</row>`);
    const widths = sh.widths || sh.head.map(() => 18);
    return `${X}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="${headRow}" topLeftCell="A${headRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${rows.join('')}</sheetData>${sh.rows.length ? `<autoFilter ref="A${headRow}:${colName(sh.head.length - 1)}${headRow + sh.rows.length}"/>` : ''}
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/></worksheet>`;
  };
  const names = sheets.map((s, i) => xmlEsc(s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || `Sayfa ${i + 1}`));
  const files = [
    f('[Content_Types].xml', `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`),
    f('_rels/.rels', `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    f('xl/workbook.xml', `${X}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`),
    f('xl/_rels/workbook.xml.rels', `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    // 0 varsayılan · 1 metin (kenarlıklı, kaydırmalı) · 2 başlık · 3 sayı · 4 sayfa başlığı · 5 toplam metni · 6 toplam sayısı
    f('xl/styles.xml', `${X}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0"/></numFmts>
<fonts count="3"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font><font><b/><sz val="13"/><name val="Arial"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0092A8"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE6F6F8"/></patternFill></fill></fills>
<borders count="2"><border/><border><left style="thin"><color rgb="FFB0B7C3"/></left><right style="thin"><color rgb="FFB0B7C3"/></right><top style="thin"><color rgb="FFB0B7C3"/></top><bottom style="thin"><color rgb="FFB0B7C3"/></bottom></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`),
    ...sheets.map((sh, i) => f(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sh))),
  ];
  return zip(files);
}
