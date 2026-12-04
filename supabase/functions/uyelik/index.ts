// Personelin vatandaş adına üyelik açması ve SMS ile şifre belirleme.
// İşlemler (POST JSON { action, ... }):
//   create        (personel) { participant_id, link_existing? } → telefonla üyelik açar, katılımcının kayıtlarını üyeye taşır, SMS gönderir
//   resend        (personel) { participant_id }                  → yeni şifre belirleme bağlantısı gönderir
//   forgot        (herkes)   { phone }                           → telefonla açılmış üyeliğe şifre bağlantısı (saatte en çok 3)
//   set_password  (herkes)   { token, password }                 → şifreyi belirler; { login } döner
// Telefonla açılan hesabın giriş e-postası "05xxxxxxxxx@telefon.invalid" (gerçek adres değil, e-posta gönderilmez).
// SMS: Dataport REST API. Gizli değişkenler (Supabase → Edge Functions → Secrets):
//   DATAPORT_USERNAME, DATAPORT_PASSWORD, DATAPORT_SCOPE, DATAPORT_ORIGINATOR (gönderici başlığı),
//   isteğe bağlı DATAPORT_SHORT_NUMBER, DATAPORT_BASE_URL (varsayılan https://api.dataport.com.tr), SITE_URL.
// Dataport bilgileri yoksa SMS kuyrukta "bekliyor" kalır ve bağlantı personele gösterilir.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const env = (k: string) => Deno.env.get(k) ?? "";
const PHONE = /^05\d{9}$/;
const DOMAIN = "telefon.invalid";
const loginEmail = (phone: string) => `${phone}@${DOMAIN}`;
const isPhoneAccount = (email?: string | null) => !!email && email.endsWith("@" + DOMAIN);
const normPhone = (s: unknown) => { let d = String(s ?? "").replace(/\D/g, ""); if (d.startsWith("90")) d = d.slice(2); if (d.length === 10) d = "0" + d; return d; };

const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

function siteBase(req: Request) {
  const fixed = env("SITE_URL").replace(/\/$/, "");
  if (fixed) return fixed;
  const o = req.headers.get("origin") || "";
  if (/^https:\/\/cagdasolgu\.github\.io$/.test(o)) return o + "/kultur";
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o)) return o;
  return "https://cagdasolgu.github.io/kultur";
}

const b64url = (a: Uint8Array) => btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function sha256(s: string) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return [...h].map((x) => x.toString(16).padStart(2, "0")).join("");
}
const randomPassword = () => b64url(crypto.getRandomValues(new Uint8Array(24)));

/** Yeni şifre belirleme bağlantısı (7 gün); kullanıcının önceki bağlantıları geçersiz olur */
async function newLink(req: Request, userId: string, by: string | null) {
  const token = b64url(crypto.getRandomValues(new Uint8Array(16)));
  await admin.from("password_tokens").delete().eq("user_id", userId).is("used_at", null);
  const { error } = await admin.from("password_tokens").insert({
    token_hash: await sha256(token), user_id: userId, created_by: by,
    expires_at: new Date(Date.now() + 7 * 864e5).toISOString(),
  });
  if (error) throw error;
  return `${siteBase(req)}/sifre.html?t=${token}`;
}

/** Dataport ile tek SMS. Bilgiler eksikse gönderilmez. */
async function dataportSend(phone: string, text: string): Promise<{ ok: boolean; ref?: string; error?: string; skipped?: boolean }> {
  const user = env("DATAPORT_USERNAME"), pass = env("DATAPORT_PASSWORD"), scope = env("DATAPORT_SCOPE"), orig = env("DATAPORT_ORIGINATOR");
  if (!user || !pass || !scope || !orig) return { ok: false, skipped: true };
  const base = (env("DATAPORT_BASE_URL") || "https://api.dataport.com.tr").replace(/\/$/, "");
  try {
    const t = await fetch(`${base}/restapi/Register`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ UserName: user, Password: pass, Scope: scope, grant_type: "password" }),
    });
    const tj = await t.json().catch(() => ({}));
    if (!t.ok || !tj.access_token) return { ok: false, error: `Dataport oturum açılamadı (HTTP ${t.status})` };
    const r = await fetch(`${base}/restapi/api/Messages/SendSMS`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${tj.access_token}` },
      body: JSON.stringify({
        SessionID: "", Operator: 1, GroupID: 0, Orginator: orig, ShortNumber: env("DATAPORT_SHORT_NUMBER"),
        SendDate: "", DeleteDate: "", Isunicode: "0",
        MessageList: { GSMList: [{ value: "9" + phone }], ContentList: [{ value: text }] },
        RecipientTypes: 0, MessageTypeIys: 1, iysBrandCode: 0,
      }),
    });
    const body = await r.text();
    if (!r.ok) return { ok: false, error: `Dataport HTTP ${r.status}: ${body.slice(0, 200)}` };
    let j: any = {}; try { j = JSON.parse(body); } catch { /* düz metin */ }
    if (j?.error) return { ok: false, error: String(j.error).slice(0, 200) };
    return { ok: true, ref: body.slice(0, 120) };
  } catch (e) {
    return { ok: false, error: String((e as Error).message || e).slice(0, 200) };
  }
}

/** SMS kuyruğa yazılır ve gönderilmeye çalışılır */
async function sms(phone: string, text: string, userId: string | null, by: string | null) {
  const { data: row } = await admin.from("sms_outbox").insert({ phone, body: text, kind: "sifre", user_id: userId, created_by: by }).select("id").single();
  const res = await dataportSend(phone, text);
  if (row) {
    await admin.from("sms_outbox").update(res.ok
      ? { status: "gonderildi", sent_at: new Date().toISOString(), provider_ref: res.ref ?? null }
      : res.skipped ? { error: "Dataport bilgileri tanımlı değil" } : { status: "hata", error: res.error ?? null }).eq("id", row.id);
  }
  return res.ok ? "gonderildi" : res.skipped ? "bekliyor" : "hata";
}

/** Çağıran personel: { id, dept } (dept null = genel yönetici) */
async function staffOf(req: Request) {
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const { data: { user } } = await admin.auth.getUser(auth.slice(7));
  if (!user) return null;
  const { data } = await admin.from("admins").select("department_id").eq("user_id", user.id).maybeSingle();
  return data ? { id: user.id, dept: data.department_id as number | null } : null;
}

// ASCII metin: tek SMS (160 karakter) içinde kalsın
const TXT_NEW = (link: string) => `Nilufer Belediyesi atolye kayit uyeliginiz acildi. Giris: cep telefonunuz. Sifrenizi belirleyin (7 gun gecerli): ${link}`;
const TXT_RESET = (link: string) => `Nilufer Belediyesi atolye kayit sifre yenileme baglantiniz (7 gun gecerli): ${link}`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST gerekli" }, 405);
  let b: any = {};
  try { b = await req.json(); } catch { return json({ error: "Geçersiz istek" }); }

  try {
    if (b.action === "create" || b.action === "resend") {
      const st = await staffOf(req);
      if (!st) return json({ error: "Bu işlem için personel yetkisi gerekir." });
      const { data: pt } = await admin.from("participants").select("*").eq("id", +b.participant_id).maybeSingle();
      if (!pt || (st.dept !== null && st.dept !== pt.department_id)) return json({ error: "Katılımcı bulunamadı." });

      if (b.action === "resend") {
        if (!pt.user_id) return json({ error: "Bu katılımcının üyeliği yok." });
        const { data: pr } = await admin.from("profiles").select("email,phone").eq("id", pt.user_id).single();
        if (!isPhoneAccount(pr?.email)) return json({ error: "Bu kişi e-postasıyla üye; şifresini girişteki “Şifremi unuttum” ile yenileyebilir." });
        const link = await newLink(req, pt.user_id, st.id);
        const s = await sms(pr!.phone, TXT_RESET(link), pt.user_id, st.id);
        return json({ ok: true, sms: s, link: s === "gonderildi" ? undefined : link });
      }

      // create
      if (pt.user_id) return json({ error: "Bu katılımcının zaten üyeliği var." });
      if (pt.guardian_name) return json({ error: "Çocuk katılımcıya üyelik açılmaz; velisine üyelik açın, çocuk velinin hesabından kaydedilir." });
      const phone = normPhone(pt.phone);
      const age = pt.birth_date ? (Date.now() - new Date(pt.birth_date + "T00:00:00Z").getTime()) / (365.2425 * 864e5) : 0;
      const miss = [!pt.tc_no && "T.C. kimlik no", !PHONE.test(phone) && "kendi cep telefonu", !pt.birth_date && "doğum tarihi",
        !pt.gender && "cinsiyet", !pt.education && "eğitim durumu"].filter(Boolean);
      if (miss.length) return json({ error: "Üyelik için eksik: " + miss.join(", ") + "." });
      if (age < 18) return json({ error: "Üyelik 18 yaş ve üzeri içindir; çocuk velinin hesabından kaydedilir." });

      // Bu telefon ya da T.C. kimlik no ile zaten üye var mı?
      const { data: same } = await admin.from("profiles").select("id,first_name,last_name,email")
        .or(`phone.eq.${phone},tc_no.eq.${pt.tc_no}`).limit(1);
      const ex = same?.[0];
      if (ex) {
        if (!b.link_existing) {
          return json({ exists: true, name: `${ex.first_name} ${ex.last_name}`.trim(), phone_account: isPhoneAccount(ex.email) });
        }
        const { data: taken } = await admin.from("participants").select("id").eq("user_id", ex.id).maybeSingle();
        if (taken) return json({ error: "Bu üye başka bir katılımcı kaydına bağlı." });
        await admin.from("participants").update({ user_id: ex.id, updated_at: new Date().toISOString() }).eq("id", pt.id);
        await admin.from("registrations").update({ user_id: ex.id, participant_id: null, updated_at: new Date().toISOString() })
          .eq("participant_id", pt.id);
        return json({ ok: true, linked: true });
      }

      const { data: cu, error: ce } = await admin.auth.admin.createUser({
        email: loginEmail(phone), password: randomPassword(), email_confirm: true,
        user_metadata: { first_name: pt.first_name, last_name: pt.last_name, phone, gender: pt.gender, neighborhood: pt.neighborhood,
          birth_date: pt.birth_date, education: pt.education, tc_no: pt.tc_no, kvkk: "true", by_staff: true },
      });
      if (ce || !cu.user) return json({ error: "Üyelik açılamadı: " + (ce?.message || "bilinmeyen hata") });
      const uid = cu.user.id;
      await admin.from("profiles").update({ created_by_staff: st.id, kvkk_accepted_at: pt.consent_at }).eq("id", uid);
      await admin.from("participants").update({ user_id: uid, updated_at: new Date().toISOString() }).eq("id", pt.id);
      await admin.from("registrations").update({ user_id: uid, participant_id: null, updated_at: new Date().toISOString() })
        .eq("participant_id", pt.id);
      const link = await newLink(req, uid, st.id);
      const s = await sms(phone, TXT_NEW(link), uid, st.id);
      return json({ ok: true, sms: s, link: s === "gonderildi" ? undefined : link });
    }

    if (b.action === "forgot") {
      const phone = normPhone(b.phone);
      if (!PHONE.test(phone)) return json({ error: "Geçerli bir cep telefonu girin (05xx xxx xx xx)." });
      const since = new Date(Date.now() - 3600e3).toISOString();
      const { count } = await admin.from("sms_outbox").select("id", { count: "exact", head: true }).eq("phone", phone).gte("created_at", since);
      if ((count ?? 0) >= 3) return json({ ok: true });   // sessizce sınırla
      const { data: pr } = await admin.from("profiles").select("id").eq("email", loginEmail(phone)).maybeSingle();
      if (pr) { const link = await newLink(req, pr.id, null); await sms(phone, TXT_RESET(link), pr.id, null); }
      return json({ ok: true });   // hesap var/yok bilgisi verilmez
    }

    if (b.action === "set_password") {
      const token = String(b.token ?? ""), password = String(b.password ?? "");
      if (password.length < 8) return json({ error: "Şifre en az 8 karakter olmalıdır." });
      if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) return json({ error: "Bağlantı geçersiz." });
      const { data: t } = await admin.from("password_tokens").select("*").eq("token_hash", await sha256(token)).maybeSingle();
      if (!t || t.used_at || new Date(t.expires_at) < new Date()) {
        return json({ error: "Bağlantının süresi dolmuş ya da daha önce kullanılmış. Girişteki “Şifremi unuttum” ile yeni bağlantı isteyin." });
      }
      const { error } = await admin.auth.admin.updateUserById(t.user_id, { password });
      if (error) return json({ error: "Şifre kaydedilemedi: " + error.message });
      await admin.from("password_tokens").update({ used_at: new Date().toISOString() }).eq("token_hash", t.token_hash);
      const { data: pr } = await admin.from("profiles").select("phone,first_name").eq("id", t.user_id).single();
      return json({ ok: true, login: pr?.phone, name: pr?.first_name });
    }

    return json({ error: "Bilinmeyen işlem" });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
