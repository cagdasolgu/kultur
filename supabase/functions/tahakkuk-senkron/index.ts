// Belediye gelir sisteminden salon ücreti tahakkuk / tahsilat kayıtlarını çeker, fin_records'a yazar ve tahsislere eşler.
// Çağıranlar: pg_cron (x-sync-secret ile, saatlik) ve genel yönetici (Salon Takip > Tahakkuk > "Şimdi güncelle").
//
// Gizli değişkenler (Supabase > Edge Functions > Secrets; bilgi işlem girer, depoya ya da sohbete yazılmaz):
//   BELEDIYE_API_URL       Zorunlu. Tahakkuk listesini dönen adres. Şu yer tutucular doldurulur:
//                          {baslangic} {bitis} (YYYY-MM-DD), {baslangic_tr} {bitis_tr} (GG.AA.YYYY), {gelir_kodu}
//   BELEDIYE_API_METHOD    GET (varsayılan) ya da POST
//   BELEDIYE_API_BODY      POST gövdesi (JSON metni; aynı yer tutucular kullanılabilir)
//   BELEDIYE_API_TOKEN     Varsa "Authorization: Bearer …" olarak gönderilir
//   BELEDIYE_API_USER / BELEDIYE_API_PASS   Varsa Basic kimlik doğrulama
//   BELEDIYE_API_HEADERS   Ek başlıklar (JSON nesnesi, ör. {"X-Api-Key":"…"})
//   BELEDIYE_GELIR_KODU    Salon kira gelir kodu (yer tutucu ve süzgeç olarak)
//   BELEDIYE_API_GUN       Kaç gün geriye bakılsın (varsayılan 180)
//   BELEDIYE_KAYIT_YOLU    Yanıtta kayıt dizisinin yolu (ör. "data.items"); boşsa yanıtın kendisi dizi kabul edilir
//   BELEDIYE_ALANLAR       Alan eşlemesi (JSON). Anahtarlar bizim alanlar, değerler API'deki alan adları (nokta ile iç içe):
//     {"ext_id":"TahakkukId","accrual_no":"TahakkukNo","payer_tax_no":"VergiNo","payer_name":"Unvan","income_code":"GelirKodu",
//      "description":"Aciklama","accrual_amount":"Tutar","accrual_date":"TahakkukTarihi","due_date":"VadeTarihi",
//      "paid_amount":"OdenenTutar","paid_date":"OdemeTarihi","src_status":"Durum"}
import { createClient } from "npm:@supabase/supabase-js@2";

const env = (k: string) => Deno.env.get(k) ?? "";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-sync-secret" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

const DEFAULT_MAP: Record<string, string> = {
  ext_id: "TahakkukId", accrual_no: "TahakkukNo", payer_tax_no: "VergiNo", payer_name: "Unvan", income_code: "GelirKodu",
  description: "Aciklama", accrual_amount: "Tutar", accrual_date: "TahakkukTarihi", due_date: "VadeTarihi",
  paid_amount: "OdenenTutar", paid_date: "OdemeTarihi", src_status: "Durum",
};
const pick = (o: any, path: string) => path.split(".").reduce((x, k) => (x == null ? x : x[k]), o);
/** "1.250,50" / "1250.5" / 1250.5 → 1250.5 */
function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return v;
  let s = String(v).replace(/[^\d,.-]/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  const n = Number(s); return Number.isFinite(n) ? n : null;
}
/** "16.12.2026" / "2026-12-16T…" / "/Date(…)/" → "2026-12-16" */
function day(v: unknown): string | null {
  if (v == null || v === "") return null;
  const s = String(v).trim();
  let m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /Date\((\d+)/.exec(s); if (m) return new Date(+m[1]).toISOString().slice(0, 10);
  const d = new Date(s); return isNaN(+d) ? null : d.toISOString().slice(0, 10);
}
const fill = (t: string, vars: Record<string, string>) => t.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(vars[k] ?? ""));
const fillRaw = (t: string, vars: Record<string, string>) => t.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  // Yetki: zamanlayıcı (gizli anahtar) ya da genel yönetici
  let trigger: "zamanlayici" | "elle" = "zamanlayici", byUser: string | null = null;
  const { data: cronOk } = await admin.rpc("sync_secret_ok", { p: req.headers.get("x-sync-secret") ?? "" });
  if (!cronOk) {
    const auth = req.headers.get("authorization") || "";
    const { data: { user } } = auth.startsWith("Bearer ") ? await admin.auth.getUser(auth.slice(7)) : { data: { user: null } };
    const { data: ad } = user ? await admin.from("admins").select("user_id").eq("user_id", user.id).is("department_id", null).maybeSingle() : { data: null };
    if (!ad) return json({ error: "Yetkiniz yok." }, 403);
    trigger = "elle"; byUser = user!.id;
  }

  const url = env("BELEDIYE_API_URL");
  if (!url) return json({ ok: false, configured: false, message: "Belediye API bilgileri henüz tanımlanmadı." });

  const { data: run } = await admin.from("fin_sync_runs").insert({ trigger, by_user: byUser }).select("id").single();
  const finish = async (patch: Record<string, unknown>) => { if (run) await admin.from("fin_sync_runs").update({ finished_at: new Date().toISOString(), ...patch }).eq("id", run.id); };

  try {
    const back = Math.min(730, Math.max(7, Number(env("BELEDIYE_API_GUN")) || 180));
    const to = new Date(Date.now() + 60 * 864e5), from = new Date(Date.now() - back * 864e5);
    const iso = (d: Date) => d.toISOString().slice(0, 10), tr = (d: Date) => iso(d).split("-").reverse().join(".");
    const vars = { baslangic: iso(from), bitis: iso(to), baslangic_tr: tr(from), bitis_tr: tr(to), gelir_kodu: env("BELEDIYE_GELIR_KODU") };
    const headers: Record<string, string> = { Accept: "application/json" };
    if (env("BELEDIYE_API_TOKEN")) headers.Authorization = `Bearer ${env("BELEDIYE_API_TOKEN")}`;
    else if (env("BELEDIYE_API_USER")) headers.Authorization = "Basic " + btoa(`${env("BELEDIYE_API_USER")}:${env("BELEDIYE_API_PASS")}`);
    if (env("BELEDIYE_API_HEADERS")) Object.assign(headers, JSON.parse(env("BELEDIYE_API_HEADERS")));
    const method = (env("BELEDIYE_API_METHOD") || "GET").toUpperCase();
    const init: RequestInit = { method, headers };
    if (method === "POST") { headers["Content-Type"] = "application/json"; init.body = fillRaw(env("BELEDIYE_API_BODY") || "{}", vars); }

    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 60000);
    const r = await fetch(fill(url, vars), { ...init, signal: ctl.signal }).finally(() => clearTimeout(timer));
    const text = await r.text();
    if (!r.ok) throw new Error(`Belediye API HTTP ${r.status}: ${text.slice(0, 200)}`);
    const body = JSON.parse(text);
    const list = env("BELEDIYE_KAYIT_YOLU") ? pick(body, env("BELEDIYE_KAYIT_YOLU")) : body;
    if (!Array.isArray(list)) throw new Error("Yanıtta kayıt listesi bulunamadı (BELEDIYE_KAYIT_YOLU ayarını kontrol edin).");

    const map = { ...DEFAULT_MAP, ...(env("BELEDIYE_ALANLAR") ? JSON.parse(env("BELEDIYE_ALANLAR")) : {}) };
    const code = env("BELEDIYE_GELIR_KODU");
    const rows = list.map((x: any) => {
      const g = (k: string) => pick(x, map[k]);
      const accrual = g("accrual_no") != null ? String(g("accrual_no")).slice(0, 40) : null;
      return {
        ext_id: String(g("ext_id") ?? accrual ?? "").slice(0, 80), accrual_no: accrual,
        payer_tax_no: String(g("payer_tax_no") ?? "").replace(/\D/g, "").slice(0, 11) || null,
        payer_name: g("payer_name") ? String(g("payer_name")).slice(0, 200) : null,
        income_code: g("income_code") != null ? String(g("income_code")).slice(0, 40) : null,
        description: g("description") ? String(g("description")).slice(0, 500) : null,
        accrual_amount: num(g("accrual_amount")), accrual_date: day(g("accrual_date")), due_date: day(g("due_date")),
        paid_amount: num(g("paid_amount")) ?? 0, paid_date: day(g("paid_date")),
        src_status: g("src_status") != null ? String(g("src_status")).slice(0, 60) : null,
        raw: x, source: "api", fetched_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      };
    }).filter((x: any) => x.ext_id && (!code || !x.income_code || x.income_code === code));

    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await admin.from("fin_records").upsert(rows.slice(i, i + 500), { onConflict: "ext_id" });
      if (error) throw new Error(`Kayıt yazılamadı: ${error.message}`);
    }
    const { data: res, error: e2 } = await admin.rpc("fin_apply");
    if (e2) throw new Error(`Eşleştirme hatası: ${e2.message}`);
    await finish({ ok: true, fetched: rows.length, matched: res?.matched ?? 0, updated: res?.updated ?? 0 });
    return json({ ok: true, fetched: rows.length, ...res });
  } catch (e) {
    const msg = String((e as Error).message || e).slice(0, 900);
    await finish({ ok: false, error: msg });
    return json({ ok: false, error: msg }, 200);
  }
});
