// bilet.nilufer.bel.tr etkinliklerini external_events tablosuna, kategorilerini categories tablosuna eşitler.
// Kategoriler: bilet sitesinin üst menüsündeki /kategori/<kısa ad> bağlantıları. Yeni kategori otomatik açılır;
// menüden kalkan kategori pasif olur, geri gelince aktif olur (yalnız durum değişince; elle yapılan seçim korunur).
// Çağıran: pg_cron (x-sync-secret başlığı) veya yönetici kullanıcı (oturum JWT'si).
import { createClient } from "npm:@supabase/supabase-js@2";
import { DOMParser, type Element } from "jsr:@b-fuze/deno-dom";

const BASE = "https://bilet.nilufer.bel.tr";
const SOURCE = "biletnilufer";
const UA = "Mozilla/5.0 (compatible; NiluferHayatBot/1.0; +https://cagdasolgu.github.io/kultur/)";
const CAT_COLORS = ["#2563eb", "#db2777", "#7c3aed", "#ea580c", "#0d9488", "#ca8a04", "#4f46e5", "#be123c"];
const MONTHS: Record<string, number> = {
  ocak: 1, şubat: 2, mart: 3, nisan: 4, mayıs: 5, haziran: 6, temmuz: 7, ağustos: 8, eylül: 9, ekim: 10, kasım: 11, aralık: 12,
};
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-sync-secret",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const clean = (s?: string | null) => (s ?? "").replace(/\s+/g, " ").trim();
const abs = (u?: string | null) => {
  if (!u) return null;
  try { const x = new URL(u, BASE); return x.href.replace(/^http:/, "https:"); } catch { return null; }
};
const pad = (n: number) => String(n).padStart(2, "0");

async function get(url: string) {
  const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "tr" } });
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  return new DOMParser().parseFromString(await r.text(), "text/html")!;
}

/** "2 Aralık 2026, Çarşamba seansları" → { y, m, d } */
function parseDate(text: string) {
  const m = clean(text).toLocaleLowerCase("tr").match(/(\d{1,2})\s+([a-zçğıöşü]+)\s+(\d{4})/);
  if (!m || !MONTHS[m[2]]) return null;
  return { y: +m[3], m: MONTHS[m[2]], d: +m[1] };
}
const iso = (dt: { y: number; m: number; d: number }, time = "00:00") =>
  `${dt.y}-${pad(dt.m)}-${pad(dt.d)}T${time}:00+03:00`;

/** Bilet sitesinin üst menüsündeki kategoriler: [{ slug, name }] */
async function sourceCategories(home: Awaited<ReturnType<typeof get>>) {
  const out = new Map<string, string>();
  for (const a of home.querySelectorAll('a[href*="/kategori/"]')) {
    const slug = abs((a as Element).getAttribute("href"))?.match(/\/kategori\/([a-z0-9-]+)/i)?.[1]?.toLowerCase();
    const name = clean((a as Element).textContent);
    if (slug && name && name.length <= 60 && !out.has(slug)) out.set(slug, name);
  }
  return [...out].map(([slug, name]) => ({ slug, name }));
}

async function listCards(path: string, doc?: Awaited<ReturnType<typeof get>>) {
  const d = doc ?? await get(BASE + path);
  const out = new Map<string, { url: string; image: string | null }>();
  for (const a of d.querySelectorAll('a[href*="/etkinlik/"]')) {
    const href = abs((a as Element).getAttribute("href"));
    const id = href?.match(/\/etkinlik\/(\d+)/)?.[1];
    if (!id || out.has(id)) continue;
    // Kart görseli: aynı kartın içindeki ilk görsel
    let el: Element | null = a as Element, img: string | null = null;
    for (let i = 0; i < 5 && el && !img; i++) { el = el.parentElement; img = abs(el?.querySelector("img")?.getAttribute("src")); }
    out.set(id, { url: href!, image: img });
  }
  return out;
}

function excerpt(text: string, max = 240) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return cut.slice(0, Math.max(cut.lastIndexOf(" "), 140)) + "…";
}

async function detail(id: string, url: string, listImage: string | null) {
  const d = await get(url);
  const box = d.querySelector(".prs_mcc_list_movie_img_cont_wrapper");
  const title = clean(box?.querySelector("h2")?.textContent) || clean(d.querySelector("title")?.textContent).replace(/^Nilüfer Belediyesi Bilet\s*/i, "");
  const details: Record<string, string> = {};
  const fmt = clean(box?.querySelector("p")?.textContent);
  if (fmt) details.format = fmt.slice(0, 60);
  let desc = "";
  for (const li of box?.querySelectorAll("li") ?? []) {
    const t = clean((li as Element).textContent);
    if (!t || /^fragman$/i.test(t)) continue;
    const kv = t.match(/^([^:]{2,20})\s:\s(.+)$/);
    if (kv) {
      const k = kv[1].toLocaleLowerCase("tr");
      if (k.includes("yaş")) details.yas = kv[2].slice(0, 20);
      else if (k.includes("yönetmen")) details.yonetmen = kv[2].slice(0, 80);
      else if (k.includes("yazar")) details.yazar = kv[2].slice(0, 80);
      continue;
    }
    if (/^\d+\s*dakika$/i.test(t)) { details.sure = t; continue; }
    if (parseDate(t) && t.length < 40) { details.tarih = t; continue; }
    if (t.length > desc.length) desc = t;
  }
  const image = abs(d.querySelector(".prs_mcc_list_movie_img_wrapper img")?.getAttribute("src")) ?? listImage;

  // Seanslar: her sekme bir gün; her satır bir salon; bağlantılar saatler
  const sessions: { at: string; venue: string }[] = [];
  for (const p of d.querySelectorAll(".tab-pane")) {
    const pane = p as Element;
    const day = parseDate(pane.querySelector(".st_seans_gun_baslik")?.textContent ?? "");
    if (!day) continue;
    for (const r of pane.querySelectorAll(".st_calender_row_cont")) {
      const row = r as Element;
      const venue = clean(row.querySelector("h3")?.textContent).slice(0, 120);
      for (const a of row.querySelectorAll(".st_calen_asc_tecket_time_select a")) {
        const t = clean((a as Element).textContent).match(/^(\d{1,2})[:.](\d{2})$/);
        if (t) sessions.push({ at: iso(day, `${pad(+t[1])}:${t[2]}`), venue });
      }
    }
  }
  sessions.sort((a, b) => a.at.localeCompare(b.at));
  const now = Date.now();
  const future = sessions.filter((s) => Date.parse(s.at) >= now - 2 * 3600e3);
  const announced = details.tarih ? parseDate(details.tarih) : null;
  const next_at = future[0]?.at ?? (sessions.length === 0 && announced ? iso(announced, "00:00") : null);
  return {
    external_id: id, title: title || `Etkinlik ${id}`, url, image_url: image,
    summary: desc ? excerpt(desc) : null, details, sessions: future, next_at,
    venue_names: [...new Set(future.map((s) => s.venue.split(" : ")[0]).filter(Boolean))],
    open_count: future.length,
  };
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>) {
  const out: R[] = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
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
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
      auth: { persistSession: false },
    });
    const { data } = await user.rpc("is_admin");
    ok = data === true;
  }
  if (!ok) return json({ error: "Yetkisiz" }, 403);

  const started = new Date().toISOString();
  try {
    // 1) Ana sayfa: üst menüdeki kategoriler ve etkinlikler; sonra her kategori sayfası
    const home = await get(BASE + "/");
    const srcCats = await sourceCategories(home);
    if (!srcCats.length) throw new Error("Kaynak sitede kategori menüsü bulunamadı");
    const catOf = new Map<string, string>();            // etkinlik no → kategori kısa adı
    const cards = new Map<string, { url: string; image: string | null }>();
    for (const { slug } of srcCats) {
      for (const [id, c] of await listCards(`/kategori/${slug}`)) { if (!catOf.has(id)) catOf.set(id, slug); if (!cards.has(id)) cards.set(id, c); }
    }
    for (const [id, c] of await listCards("/", home)) if (!cards.has(id)) cards.set(id, c);
    if (cards.size === 0) throw new Error("Kaynak sitede etkinlik bulunamadı");

    // 1b) Kategorileri eşitle: yeni → ekle; menüden kalkan → pasif; geri gelen → aktif
    const { data: known0 } = await admin.from("categories").select("id,name,kind,sort,is_active,source_slug,source_active");
    const bySlug = new Map((known0 ?? []).filter((c) => c.source_slug).map((c) => [c.source_slug as string, c]));
    const active = new Set(srcCats.map((c) => c.slug));
    let catAdded = 0, catOff = 0, catOn = 0;
    let maxSort = Math.max(0, ...(known0 ?? []).filter((c) => c.kind === "etkinlik").map((c) => c.sort ?? 0));
    for (const [i, { slug, name }] of srcCats.entries()) {
      const c = bySlug.get(slug);
      if (!c) {
        // Aynı adla elle açılmış bir etkinlik kategorisi varsa onu bağla
        const same = (known0 ?? []).find((k) => k.kind === "etkinlik" && !k.source_slug && k.name.toLocaleLowerCase("tr") === name.toLocaleLowerCase("tr"));
        if (same) { await admin.from("categories").update({ source_slug: slug, source_active: true }).eq("id", same.id); continue; }
        const { error } = await admin.from("categories").insert({ name, kind: "etkinlik", color: CAT_COLORS[i % CAT_COLORS.length], sort: ++maxSort, is_active: true, source_slug: slug, source_active: true });
        if (error) throw error;
        catAdded++;
      } else if (c.source_active === false) {
        await admin.from("categories").update({ source_active: true, is_active: true }).eq("id", c.id); catOn++;
      }
    }
    for (const c of bySlug.values()) {
      if (!active.has(c.source_slug as string) && c.source_active !== false) {
        await admin.from("categories").update({ source_active: false, is_active: false }).eq("id", c.id); catOff++;
      }
    }

    // 2) Ayrıntılar
    const items = await pool([...cards.entries()], 4, ([id, c]) => detail(id, c.url, c.image));

    // 3) Eşleme ve kayıt
    const { data: cats } = await admin.from("categories").select("id,name,source_slug");
    const catId = (slug?: string) => cats?.find((c) => c.source_slug === slug)?.id ?? null;
    const { data: depts } = await admin.from("departments").select("id,name").ilike("name", "%kültür%").limit(1);
    const deptId = depts?.[0]?.id ?? null;
    const { data: existing } = await admin.from("external_events").select("external_id").eq("source", SOURCE);
    const known = new Set((existing ?? []).map((r) => r.external_id));

    const now = new Date().toISOString();
    const srcName = new Map(srcCats.map((c) => [c.slug, c.name]));
    const base = items.map((it) => {
      const slug = catOf.get(it.external_id);
      return { ...it, source: SOURCE, source_group: slug ? srcName.get(slug) ?? slug : null, _slug: slug, synced_at: now, removed_at: null };
    });
    const fresh = base.filter((r) => !known.has(r.external_id))
      .map(({ _slug, ...r }) => ({ ...r, department_id: deptId, category_id: catId(_slug) }));
    const old = base.filter((r) => known.has(r.external_id)).map(({ _slug, ...r }) => r);
    if (fresh.length) { const { error } = await admin.from("external_events").insert(fresh); if (error) throw error; }
    if (old.length) {
      const { error } = await admin.from("external_events").upsert(old, { onConflict: "source,external_id" });
      if (error) throw error;
    }
    const seen = items.map((i) => i.external_id);
    const { error: rmErr, count: removed } = await admin.from("external_events")
      .update({ removed_at: now }, { count: "exact" })
      .eq("source", SOURCE).is("removed_at", null)
      .not("external_id", "in", `(${seen.map((s) => `"${s}"`).join(",")})`);
    if (rmErr) throw rmErr;

    const result = { ok: true, at: now, total: items.length, added: fresh.length, updated: old.length, removed: removed ?? 0,
      open: items.filter((i) => i.sessions.length > 0).length,
      categories: { source: srcCats.map((c) => c.name), added: catAdded, deactivated: catOff, reactivated: catOn } };
    await admin.from("site_settings").upsert({ key: "biletnilufer_sync", value: JSON.stringify(result), updated_at: now });
    return json(result);
  } catch (e) {
    const result = { ok: false, at: started, error: String((e as Error)?.message ?? e).slice(0, 300) };
    await admin.from("site_settings").upsert({ key: "biletnilufer_sync", value: JSON.stringify(result), updated_at: new Date().toISOString() });
    return json(result, 500);
  }
});
