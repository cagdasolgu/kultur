// SMS kuyruğu gönderici (Dataport). sms_outbox'ta bekleyen "anket" ve "yanit" SMS'lerini gönderir.
// Çağıranlar: pg_cron (x-sync-secret ile, 15 dakikada bir) ve personel (oturum anahtarıyla; yalnız yanıt SMS'leri hemen gider).
// Gizli değişkenler: DATAPORT_USERNAME, DATAPORT_PASSWORD, DATAPORT_SCOPE, DATAPORT_ORIGINATOR (isteğe bağlı DATAPORT_SHORT_NUMBER, DATAPORT_BASE_URL).
// Dataport tanımlı değilse SMS'ler kuyrukta bekler; anket SMS'i 3 gün içinde gönderilemezse gönderilmez.
import { createClient } from "npm:@supabase/supabase-js@2";

const env = (k: string) => Deno.env.get(k) ?? "";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-sync-secret" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

async function dataportToken(): Promise<{ token?: string; base?: string; error?: string; skipped?: boolean }> {
  const user = env("DATAPORT_USERNAME"), pass = env("DATAPORT_PASSWORD"), scope = env("DATAPORT_SCOPE");
  if (!user || !pass || !scope || !env("DATAPORT_ORIGINATOR")) return { skipped: true };
  const base = (env("DATAPORT_BASE_URL") || "https://api.dataport.com.tr").replace(/\/$/, "");
  try {
    const t = await fetch(`${base}/restapi/Register`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ UserName: user, Password: pass, Scope: scope, grant_type: "password" }),
    });
    const tj = await t.json().catch(() => ({}));
    if (!t.ok || !tj.access_token) return { error: `Dataport oturum açılamadı (HTTP ${t.status})` };
    return { token: tj.access_token, base };
  } catch (e) { return { error: String((e as Error).message || e).slice(0, 200) }; }
}

async function dataportSend(base: string, token: string, phone: string, text: string) {
  const unicode = /[^\x00-\x7F]/.test(text);   // Türkçe karakter varsa Unicode gönderilir
  try {
    const r = await fetch(`${base}/restapi/api/Messages/SendSMS`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        SessionID: "", Operator: 1, GroupID: 0, Orginator: env("DATAPORT_ORIGINATOR"), ShortNumber: env("DATAPORT_SHORT_NUMBER"),
        SendDate: "", DeleteDate: "", Isunicode: unicode ? "1" : "0",
        MessageList: { GSMList: [{ value: "9" + phone }], ContentList: [{ value: text }] },
        RecipientTypes: 0, MessageTypeIys: 1, iysBrandCode: 0,
      }),
    });
    const body = await r.text();
    if (!r.ok) return { ok: false, error: `Dataport HTTP ${r.status}: ${body.slice(0, 200)}` };
    let j: any = {}; try { j = JSON.parse(body); } catch { /* düz metin */ }
    if (j?.error) return { ok: false, error: String(j.error).slice(0, 200) };
    return { ok: true, ref: body.slice(0, 120) };
  } catch (e) { return { ok: false, error: String((e as Error).message || e).slice(0, 200) }; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  // Yetki: zamanlayıcı (gizli anahtar) ya da personel
  let kinds = ["anket", "yanit"];
  const { data: cronOk } = await admin.rpc("sync_secret_ok", { p: req.headers.get("x-sync-secret") ?? "" });
  if (!cronOk) {
    const auth = req.headers.get("authorization") || "";
    const { data: { user } } = auth.startsWith("Bearer ") ? await admin.auth.getUser(auth.slice(7)) : { data: { user: null } };
    const { data: st } = user ? await admin.from("admins").select("user_id").eq("user_id", user.id).maybeSingle() : { data: null };
    if (!st) return json({ error: "Yetkiniz yok." }, 403);
    kinds = ["yanit"];
  } else {
    await admin.rpc("survey_queue");   // biten dönemlerin anketlerini kuyruğa al
  }

  const now = new Date().toISOString();
  // Süresi geçen anket SMS'leri gönderilmez
  await admin.from("sms_outbox").update({ status: "hata", error: "3 gün içinde gönderilemedi; gönderilmedi" })
    .eq("status", "bekliyor").eq("kind", "anket").lt("created_at", new Date(Date.now() - 3 * 864e5).toISOString());

  const { data: rows } = await admin.from("sms_outbox").select("id,phone,body,kind")
    .eq("status", "bekliyor").in("kind", kinds).or(`not_before.is.null,not_before.lte.${now}`)
    .order("created_at").limit(200);
  if (!rows?.length) return json({ ok: true, sent: 0 });

  const tk = await dataportToken();
  if (tk.skipped || tk.error) {
    const msg = tk.skipped ? "Dataport bilgileri tanımlı değil" : tk.error;
    await admin.from("sms_outbox").update({ error: msg }).in("id", rows.map((r) => r.id));
    return json({ ok: false, waiting: rows.length, error: msg });
  }
  let sent = 0, failed = 0;
  for (const r of rows) {
    const res = await dataportSend(tk.base!, tk.token!, r.phone, r.body);
    await admin.from("sms_outbox").update(res.ok
      ? { status: "gonderildi", sent_at: new Date().toISOString(), provider_ref: res.ref ?? null, error: null }
      : { status: "hata", error: res.error ?? null }).eq("id", r.id);
    res.ok ? sent++ : failed++;
  }
  return json({ ok: true, sent, failed });
});
