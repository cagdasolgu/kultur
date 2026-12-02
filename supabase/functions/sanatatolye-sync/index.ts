// nilufersanatatolye.com atölyelerini external_events tablosuna eşitler.
// Çağıran: pg_cron (x-sync-secret başlığı) veya yönetici kullanıcı (oturum JWT'si).
import { createClient } from "npm:@supabase/supabase-js@2";
import { DOMParser, type Element } from "jsr:@b-fuze/deno-dom";

const BASE = "https://nilufersanatatolye.com";
const SOURCE = "nilufersanatatolye";
const UA = "Mozilla/5.0 (compatible; NiluferHayatBot/1.0; +https://cagdasolgu.github.io/kultur/)";
const GROUPS: Record<string, string> = {
  "1": "Müzik", "2": "Dans", "3": "Görsel Sanatlar", "4": "Drama",
};
// Kaynak grup → bu sitedeki kategori (yalnızca ilk eklemede; yönetici değiştirebilir)
const CATEGORY_OF: Record<string, string> = {
  "Müzik": "Enstrüman Atölyeleri", "Dans": "Dans Atölyeleri", "Görsel Sanatlar": "Güzel Sanatlar", "Drama": "Drama ve Sahne",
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
  try { const x = new URL(u, BASE); return x.protocol === "https:" ? x.href : x.href.replace(/^http:/, "https:"); }
  catch { return null; }
};

async function get(url: string) {
  const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "tr" } });
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  return new DOMParser().parseFromString(await r.text(), "text/html")!;
}

function idFromHref(href: string) {
  const m = href.match(/\/atolye\/(\d+)/);
  return m ? m[1] : null;
}

async function listCards(path: string) {
  const d = await get(BASE + path);
  const out = new Map<string, string>();
  for (const a of d.querySelectorAll('a[href*="/atolye/"]')) {
    const href = abs((a as Element).getAttribute("href"));
    const id = href && idFromHref(href);
    if (id && !out.has(id)) out.set(id, href!);
  }
  return out;
}

function excerpt(text: string, max = 220) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return cut.slice(0, Math.max(cut.lastIndexOf(" "), 120)) + "…";
}

async function detail(id: string, url: string) {
  const d = await get(url);
  const block = d.querySelector(".news-block-two");
  const lower = block?.querySelector(".lower-content");
  const title = clean(lower?.querySelector("h2")?.textContent) ||
    clean(d.querySelector("title")?.textContent);
  let desc = clean(lower?.textContent);
  if (title && desc.startsWith(title)) desc = desc.slice(title.length).trim();
  const image = abs(block?.querySelector(".image-box img")?.getAttribute("src"));

  const groups = [];
  for (const s of d.querySelectorAll(".workshop-shower")) {
    const el = s as Element;
    const [venue = "", teacher = ""] = clean(el.querySelector("h3")?.textContent).split(" / ").map(clean);
    const fullTxt = clean(el.querySelector(".sec-title h4")?.textContent).toLocaleLowerCase("tr");
    const sessions = [];
    for (const b of el.querySelectorAll(".shedule-block")) {
      const be = b as Element;
      const info = [...be.querySelectorAll(".shedule-info li")].map((l) => clean(l.textContent)).join(" ");
      const m = info.match(/Ücret:\s*([\d.]+)\s*₺/i);
      sessions.push({
        label: clean(be.querySelector(".date")?.textContent).slice(0, 160),
        fee: m ? parseInt(m[1].replace(/\./g, ""), 10) : null,
      });
    }
    groups.push({ venue, teacher, full: fullTxt.includes("dolu") || sessions.length === 0, sessions });
  }
  const fees = groups.flatMap((g) => g.sessions.map((x) => x.fee)).filter((f): f is number => f != null);
  return {
    external_id: id, title: title || `Atölye ${id}`, url, image_url: image,
    summary: desc ? excerpt(desc) : null, groups,
    venue_names: [...new Set(groups.map((g) => g.venue).filter(Boolean))],
    min_fee: fees.length ? Math.min(...fees) : null,
    max_fee: fees.length ? Math.max(...fees) : null,
    open_count: groups.filter((g) => !g.full).length,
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

  // Yetki: zamanlayıcı anahtarı ya da yönetici oturumu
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
    // 1) Çalışma grupları → atölye kimlikleri; ardından tüm liste (gruba girmeyenler için)
    const groupOf = new Map<string, string>();
    const urls = new Map<string, string>();
    for (const [gid, name] of Object.entries(GROUPS)) {
      for (const [id, href] of await listCards(`/calismagrubu/${gid}`)) { groupOf.set(id, name); urls.set(id, href); }
    }
    for (const [id, href] of await listCards("/atolyeler")) if (!urls.has(id)) urls.set(id, href);
    if (urls.size === 0) throw new Error("Kaynak sitede atölye bulunamadı");

    // 2) Ayrıntılar (aynı anda en fazla 4 istek)
    const items = await pool([...urls.entries()], 4, ([id, href]) => detail(id, href));

    // 3) Kategori / müdürlük eşleme (yalnızca ilk eklemede)
    const { data: cats } = await admin.from("categories").select("id,name");
    const catId = (n?: string) => cats?.find((c) => c.name.toLocaleLowerCase("tr") === n?.toLocaleLowerCase("tr"))?.id ?? null;
    const { data: depts } = await admin.from("departments").select("id,name").ilike("name", "%kültür%").limit(1);
    const deptId = depts?.[0]?.id ?? null;
    const { data: existing } = await admin.from("external_events").select("external_id").eq("source", SOURCE);
    const known = new Set((existing ?? []).map((r) => r.external_id));

    const now = new Date().toISOString();
    const base = items.map((it) => {
      const g = groupOf.get(it.external_id) ?? (/koro/i.test(it.title) ? "Müzik" : null);
      return { ...it, source: SOURCE, source_group: g, synced_at: now, removed_at: null };
    });
    const fresh = base.filter((r) => !known.has(r.external_id))
      .map((r) => ({ ...r, department_id: deptId,
        category_id: catId(/koro/i.test(r.title) ? "Korolar" : CATEGORY_OF[r.source_group ?? ""]) }));
    const old = base.filter((r) => known.has(r.external_id));
    if (fresh.length) { const { error } = await admin.from("external_events").insert(fresh); if (error) throw error; }
    if (old.length) {
      const { error } = await admin.from("external_events").upsert(old, { onConflict: "source,external_id" });
      if (error) throw error;
    }
    // 4) Kaynakta artık olmayanlar
    const seen = items.map((i) => i.external_id);
    const { error: rmErr, count: removed } = await admin.from("external_events")
      .update({ removed_at: now }, { count: "exact" })
      .eq("source", SOURCE).is("removed_at", null)
      .not("external_id", "in", `(${seen.map((s) => `"${s}"`).join(",")})`);
    if (rmErr) throw rmErr;

    const result = { ok: true, at: now, total: items.length, added: fresh.length, updated: old.length, removed: removed ?? 0,
      open: items.filter((i) => i.open_count > 0).length };
    await admin.from("site_settings").upsert({ key: "sanatatolye_sync", value: JSON.stringify(result), updated_at: now });
    return json(result);
  } catch (e) {
    const result = { ok: false, at: started, error: String((e as Error)?.message ?? e).slice(0, 300) };
    await admin.from("site_settings").upsert({ key: "sanatatolye_sync", value: JSON.stringify(result), updated_at: new Date().toISOString() });
    return json(result, 500);
  }
});
