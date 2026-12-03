// nilufer.bel.tr/haberler → "Kültür ve Sanat Kenti" (kategori 3) haberlerini news tablosuna aktarır.
// Liste: POST /ajax/load_news (CodeIgniter CSRF: önce /haberler sayfasından çerez ve jeton alınır), sayfa sayfa.
// Ayrıntı: /haber/<kısa ad> sayfası (başlık, tarih, görsel, metin, etiketler). Görseller kaynak sitede kalır.
// Gövde: { "gun": 60 } → son 60 günü tara (ilk aktarım). Varsayılan 21 gün; zaten kayıtlı haberler yeniden okunmaz.
// Çağıran: pg_cron (x-sync-secret başlığı) veya yönetici kullanıcı (oturum JWT'si).
import { createClient } from "npm:@supabase/supabase-js@2";
import { DOMParser, type Element } from "jsr:@b-fuze/deno-dom";

const BASE = "https://www.nilufer.bel.tr";
const CATEGORY = "3";   // Kültür ve Sanat Kenti
const UA = "Mozilla/5.0 (compatible; NiluferHayatBot/1.0; +https://cagdasolgu.github.io/kultur/)";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-sync-secret",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const clean = (s?: string | null) => (s ?? "").replace(/\s+/g, " ").trim();
const abs = (u?: string | null) => { if (!u) return null; try { return new URL(u, BASE).href.replace(/^http:/, "https:"); } catch { return null; } };
/** "30.11.2026" → "2026-11-30" */
const trDate = (t: string) => { const m = clean(t).match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null; };
const escHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

/** Haber metnini güvenli, sade HTML'e çevirir: yalnız p, strong/b, em/i, br, ul/ol/li, h2-h4, a(href) */
function sanitize(root: Element): string {
  const ALLOW = new Set(["P", "STRONG", "B", "EM", "I", "BR", "UL", "OL", "LI", "H2", "H3", "H4", "A", "BLOCKQUOTE"]);
  const walk = (n: any): string => {
    if (n.nodeType === 3) return escHtml(n.textContent ?? "");
    if (n.nodeType !== 1) return "";
    const tag = (n as Element).tagName;
    const inner = [...n.childNodes].map(walk).join("");
    if (!ALLOW.has(tag)) return inner;
    if (tag === "BR") return "<br>";
    if (tag === "A") {
      const href = abs((n as Element).getAttribute("href"));
      return href && /^https:\/\//.test(href) ? `<a href="${escHtml(href)}" target="_blank" rel="noopener">${inner}</a>` : inner;
    }
    const t = tag === "B" ? "strong" : tag === "I" ? "em" : tag.toLowerCase();
    return `<${t}>${inner}</${t}>`;
  };
  return [...root.childNodes].map(walk).join("").replace(/<p>(\s|&nbsp;|<br>)*<\/p>/g, "").trim();
}

/** CSRF çerezi ve jetonu */
async function session() {
  const r = await fetch(`${BASE}/haberler`, { headers: { "User-Agent": UA, "Accept-Language": "tr" } });
  if (!r.ok) throw new Error(`/haberler → ${r.status}`);
  const html = await r.text();
  const raw = typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie() : [];
  const cookies = (raw.length ? raw : (r.headers.get("set-cookie") ?? "").split(/,(?=\s*[A-Za-z0-9_]+=)/)).map((c) => c.split(";")[0].trim()).filter(Boolean);
  // CodeIgniter jetonu çerezdeki değerle karşılaştırır; sayfadaki jeton önbellekten gelebildiği için çerez değeri esas
  const cookieTok = cookies.find((c) => c.startsWith("csrf_cookie_name="))?.split("=")[1];
  const token = (cookieTok ? decodeURIComponent(cookieTok) : null) ?? html.match(/id="csrf_token_hash"\s+value="([^"]+)"/)?.[1];
  const name = html.match(/id="csrf_token_name"\s+value="([^"]+)"/)?.[1] ?? "csrf_test_name";
  if (!token) throw new Error("CSRF jetonu bulunamadı");
  return { cookie: cookies.join("; "), token, name };
}

/** Liste sayfası: [{ slug, url, date, image, short }] ve yenilenen jeton */
async function listPage(s: Awaited<ReturnType<typeof session>>, start: number) {
  const body = new URLSearchParams({ category: CATEGORY, year: "all", month: "all", start: String(start), [s.name]: s.token });
  const r = await fetch(`${BASE}/ajax/load_news`, {
    method: "POST",
    headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest", Cookie: s.cookie, Referer: `${BASE}/haberler`, Origin: BASE, Accept: "application/json, text/javascript, */*; q=0.01" },
    body,
  });
  if (!r.ok) throw new Error(`load_news → ${r.status}: ${clean((await r.text()).replace(/<[^>]+>/g, " ")).slice(0, 160)} (çerez: ${s.cookie.split("; ").map((c) => c.split("=")[0] + ":" + (c.split("=")[1] ?? "").length).join(",") || "yok"}; jeton ${s.token.length})`);
  const j = await r.json();
  if (j.csrf) s.token = j.csrf;            // jeton her istekte yenilenir
  for (const c of (typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie() : [])) {   // yenilenen çerezleri taşı
    const kv = c.split(";")[0].trim(), k = kv.split("=")[0];
    s.cookie = [...s.cookie.split("; ").filter((x) => x && !x.startsWith(k + "=")), kv].join("; ");
    if (k === "csrf_cookie_name") s.token = decodeURIComponent(kv.slice(k.length + 1));
  }
  const d = new DOMParser().parseFromString(`<div>${j.datas ?? ""}</div>`, "text/html")!;
  const out: { slug: string; url: string; date: string | null; image: string | null; short: string }[] = [];
  for (const a of d.querySelectorAll("a.news")) {
    const url = abs((a as Element).getAttribute("href"));
    const slug = url?.match(/\/haber\/([^/?#]+)/)?.[1];
    if (!url || !slug) continue;
    out.push({ slug, url, date: trDate((a as Element).querySelector("time")?.textContent ?? ""),
      image: abs((a as Element).querySelector("img")?.getAttribute("src")), short: clean((a as Element).querySelector("h4")?.textContent) });
  }
  return out;
}

async function detail(url: string) {
  const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "tr" } });
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  const d = new DOMParser().parseFromString(await r.text(), "text/html")!;
  const art = d.querySelector("article");
  const bodyEl = art?.querySelector(".article-body");
  const meta = (p: string) => d.querySelector(`meta[property="${p}"]`)?.getAttribute("content") ?? null;
  const title = clean(bodyEl?.querySelector("h1")?.textContent) || clean(meta("og:title"));
  const images: string[] = [];
  for (const img of art?.querySelectorAll("img") ?? []) { const u = abs((img as Element).getAttribute("src")); if (u && !images.includes(u)) images.push(u); }
  let body = "";
  if (bodyEl) {
    bodyEl.querySelector(".big-img")?.remove();
    body = sanitize(bodyEl as Element);
  }
  const tags = [...(art?.querySelectorAll(".tags a") ?? [])].map((a) => clean((a as Element).textContent)).filter(Boolean);
  return { title, date: trDate(art?.querySelector("time")?.textContent ?? ""), image: abs(meta("og:image")) ?? images[0] ?? null,
    summary: clean(meta("og:description")) || null, body, images, tags };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const secret = req.headers.get("x-sync-secret");
  let ok = false;
  if (secret) {
    const { data } = await admin.rpc("sync_secret_ok", { p: secret });
    ok = data === true;
  } else {
    const user = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } }, auth: { persistSession: false },
    });
    const { data } = await user.rpc("is_admin");
    ok = data === true;
  }
  if (!ok) return json({ error: "Yetkisiz" }, 403);

  let days = 21;
  try { const b = await req.json(); if (b?.gun) days = Math.min(400, Math.max(1, +b.gun)); } catch { /* gövde yok */ }
  const cutoff = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  const started = new Date().toISOString();
  try {
    const s = await session();
    const found: Awaited<ReturnType<typeof listPage>> = [];
    for (let start = 0, guard = 0; guard < 40; guard++) {
      const page = await listPage(s, start);
      if (!page.length) break;
      found.push(...page);
      start += page.length;
      if (page.every((x) => x.date && x.date < cutoff)) break;   // tarih sınırının gerisine geçildi
    }
    const want = found.filter((x, i, a) => (!x.date || x.date >= cutoff) && a.findIndex((y) => y.slug === x.slug) === i);
    const { data: have } = await admin.from("news").select("slug").in("slug", want.map((x) => x.slug).length ? want.map((x) => x.slug) : ["-"]);
    const known = new Set((have ?? []).map((x) => x.slug));
    const fresh = want.filter((x) => !known.has(x.slug));
    let added = 0; const errors: string[] = [];
    for (const x of fresh) {
      try {
        const d = await detail(x.url);
        const row = { slug: x.slug, url: x.url, title: d.title || x.short, published_on: d.date ?? x.date ?? started.slice(0, 10),
          image_url: d.image ?? x.image, summary: d.summary, body_html: d.body || null, images: d.images, tags: d.tags, synced_at: new Date().toISOString() };
        const { error } = await admin.from("news").insert(row);
        if (error) errors.push(`${x.slug}: ${error.message}`); else added++;
      } catch (e) { errors.push(`${x.slug}: ${(e as Error).message}`); }
    }
    const result = { ok: true, at: new Date().toISOString(), days, listed: found.length, in_range: want.length, added, errors: errors.slice(0, 5) };
    await admin.from("site_settings").upsert({ key: "haber_sync", value: JSON.stringify(result), updated_at: new Date().toISOString() });
    return json(result);
  } catch (e) {
    const result = { ok: false, at: new Date().toISOString(), error: (e as Error).message };
    await admin.from("site_settings").upsert({ key: "haber_sync", value: JSON.stringify(result), updated_at: new Date().toISOString() });
    return json(result, 500);
  }
});
