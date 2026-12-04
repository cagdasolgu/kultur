// Personelin vatandaş adına üyelik açması ve SMS ile şifre belirleme.
// İşlemler (POST JSON { action, ... }):
//   create        (personel) { participant_id } → yetişkine üyelik (T.C. ile varsa bağlar), çocuğa velinin üyeliği + çocuk kaydı; kayıtları taşır, SMS gönderir
//   resend        (personel) { participant_id }                  → yeni şifre belirleme bağlantısı gönderir
//   forgot        (herkes)   { phone }                           → telefonla açılmış üyeliğe şifre bağlantısı (saatte en çok 3)
//   preview       (herkes)   { token }                           → onay sayfası için maskeli bilgiler, çocuklar, onay gerekli mi
//   set_password  (herkes)   { token, password, accept? }        → şifreyi belirler; personelin açtığı üyelikte onayı kaydeder; { login } döner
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
async function smsSend(phone: string, text: string, userId: string | null, by: string | null) {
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
const TXT_NEW = (link: string) => `Nilufer Belediyesi atolye uyeliginizi onaylayin ve sifrenizi belirleyin: ${link}`;
const TXT_RESET = (link: string) => `Nilufer Belediyesi sifre yenileme baglantiniz: ${link}`;
const mask = (s?: string | null, a = 3, b = 2) => s ? s.slice(0, a) + "*".repeat(Math.max(0, s.length - a - b)) + s.slice(-b) : "";

/** Geçerli bağlantının kaydı (yoksa null) */
async function tokenRow(token: string) {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) return null;
  const { data: t } = await admin.from("password_tokens").select("*").eq("token_hash", await sha256(token)).maybeSingle();
  return !t || t.used_at || new Date(t.expires_at) < new Date() ? null : t;
}

/** T.C. kimlik no ile üyeyi bulur; yoksa telefonla üyelik açar ve şifre SMS'i gönderir */
type Person = { first_name: string; last_name: string; phone: string; tc: string; birth_date: string | null; gender: string | null;
  education: string | null; neighborhood: string | null; consent_at: string };
async function ensureAccount(req: Request, by: string, p: Person):
  Promise<{ uid: string; created: boolean; sms?: string; link?: string } | { error: string }> {
  const { data: byTc } = await admin.from("profiles").select("id").eq("tc_no", p.tc).maybeSingle();
  if (byTc) return { uid: byTc.id, created: false };
  const { data: byPhone } = await admin.from("profiles").select("id,first_name,last_name,tc_no").eq("phone", p.phone).limit(1);
  const ph = byPhone?.[0];
  if (ph) {
    const norm = (x: string) => x.toLocaleLowerCase("tr").replace(/\s+/g, " ").trim();
    if (!ph.tc_no && norm(`${ph.first_name} ${ph.last_name}`) === norm(`${p.first_name} ${p.last_name}`)) {
      await admin.from("profiles").update({ tc_no: p.tc }).eq("id", ph.id);   // eski üyede T.C. eksikti; aynı kişi
      return { uid: ph.id, created: false };
    }
    return { error: `Bu telefon numarası başka bir üyede kayıtlı (${ph.first_name} ${ph.last_name}). Kişinin kendi cep telefonunu girin.` };
  }
  const { data: cu, error: ce } = await admin.auth.admin.createUser({
    email: loginEmail(p.phone), password: randomPassword(), email_confirm: true,
    user_metadata: { first_name: p.first_name, last_name: p.last_name, phone: p.phone, gender: p.gender, neighborhood: p.neighborhood,
      birth_date: p.birth_date, education: p.education, tc_no: p.tc, kvkk: "true", by_staff: true },
  });
  if (ce || !cu.user) return { error: "Üyelik açılamadı: " + (ce?.message || "bilinmeyen hata") };
  const uid = cu.user.id;
  await admin.from("profiles").update({ created_by_staff: by, kvkk_accepted_at: p.consent_at }).eq("id", uid);
  const link = await newLink(req, uid, by);
  const sms = await smsSend(p.phone, TXT_NEW(link), uid, by);
  return { uid, created: true, sms, link };
}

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
        const { data: pr } = await admin.from("profiles").select("email,phone,created_by_staff,member_confirmed_at").eq("id", pt.user_id).single();
        if (!isPhoneAccount(pr?.email)) return json({ error: "Bu kişi e-postasıyla üye; şifresini girişteki “Şifremi unuttum” ile yenileyebilir." });
        const link = await newLink(req, pt.user_id, st.id);
        const pending = !!pr?.created_by_staff && !pr?.member_confirmed_at;
        const s = await smsSend(pr!.phone, (pending ? TXT_NEW : TXT_RESET)(link), pt.user_id, st.id);
        return json({ ok: true, sms: s, link: s === "gonderildi" ? undefined : link });
      }

      // create: yetişkine kendi üyeliği, çocuğa velinin üyeliği + velinin hesabında çocuk kaydı
      if (pt.user_id) return json({ error: "Bu katılımcının üyeliği zaten açılmış." });
      const now = new Date().toISOString();
      const ageOf = (d?: string | null) => d ? (Date.now() - new Date(d + "T00:00:00Z").getTime()) / (365.2425 * 864e5) : -1;
      const child = !!pt.guardian_name;
      const miss = child
        ? [!pt.birth_date && "çocuğun doğum tarihi", !pt.gender && "çocuğun cinsiyeti", !pt.education && "çocuğun eğitim durumu",
           !pt.guardian_tc && "velinin T.C. kimlik no", !PHONE.test(normPhone(pt.guardian_phone)) && "velinin cep telefonu"].filter(Boolean)
        : [!pt.tc_no && "T.C. kimlik no", !PHONE.test(normPhone(pt.phone)) && "kendi cep telefonu", !pt.birth_date && "doğum tarihi",
           !pt.gender && "cinsiyet", !pt.education && "eğitim durumu"].filter(Boolean);
      if (miss.length) return json({ error: "Üyelik için eksik: " + miss.join(", ") + "." });
      if (!child && ageOf(pt.birth_date) < 18) return json({ error: "18 yaşından küçük katılımcıyı çocuk olarak (veli bilgisiyle) ekleyin." });
      if (child && ageOf(pt.birth_date) >= 18) return json({ error: "18 yaşını doldurmuş katılımcı çocuk olarak eklenemez; kendi bilgileriyle ekleyin." });

      const parts = String(pt.guardian_name || "").trim().split(/\s+/);
      const acc = await ensureAccount(req, st.id, child
        ? { first_name: parts.length > 1 ? parts.slice(0, -1).join(" ") : parts[0], last_name: parts.length > 1 ? parts[parts.length - 1] : "",
            phone: normPhone(pt.guardian_phone), tc: pt.guardian_tc, birth_date: null, gender: null, education: null, neighborhood: pt.neighborhood, consent_at: pt.consent_at }
        : { first_name: pt.first_name, last_name: pt.last_name, phone: normPhone(pt.phone), tc: pt.tc_no, birth_date: pt.birth_date,
            gender: pt.gender, education: pt.education, neighborhood: pt.neighborhood, consent_at: pt.consent_at });
      if ("error" in acc) return json({ error: acc.error });

      let depId: number | null = null;
      if (child) {
        const { data: deps } = await admin.from("dependents").select("id,first_name,last_name,birth_date").eq("parent_id", acc.uid);
        const norm = (x: string) => x.toLocaleLowerCase("tr").replace(/\s+/g, " ").trim();
        const same = (deps || []).find((d: any) => d.birth_date === pt.birth_date && norm(`${d.first_name} ${d.last_name}`) === norm(`${pt.first_name} ${pt.last_name}`));
        if (same) depId = same.id;
        else {
          const { data: nd, error: de } = await admin.from("dependents").insert({ parent_id: acc.uid, first_name: pt.first_name, last_name: pt.last_name,
            birth_date: pt.birth_date, gender: pt.gender, education: pt.education }).select("id").single();
          if (de) return json({ error: "Çocuk velinin hesabına eklenemedi: " + de.message });
          depId = nd.id;
        }
      }
      const { error: ue } = await admin.from("participants").update({ user_id: acc.uid, dependent_id: depId, updated_at: now }).eq("id", pt.id);
      if (ue) return json({ error: "Katılımcı üyeliğe bağlanamadı: " + ue.message });
      const { error: re } = await admin.from("registrations").update({ user_id: acc.uid, dependent_id: depId, participant_id: null, updated_at: now })
        .eq("participant_id", pt.id);
      if (re) return json({ error: "Kayıtlar üyeliğe taşınamadı: " + re.message });
      return json({ ok: true, created: acc.created, guardian: child, sms: acc.sms, link: acc.sms === "gonderildi" ? undefined : acc.link });
    }

    if (b.action === "forgot") {
      const phone = normPhone(b.phone);
      if (!PHONE.test(phone)) return json({ error: "Geçerli bir cep telefonu girin (05xx xxx xx xx)." });
      const since = new Date(Date.now() - 3600e3).toISOString();
      const { count } = await admin.from("sms_outbox").select("id", { count: "exact", head: true }).eq("phone", phone).gte("created_at", since);
      if ((count ?? 0) >= 3) return json({ ok: true });   // sessizce sınırla
      const { data: pr } = await admin.from("profiles").select("id").eq("email", loginEmail(phone)).maybeSingle();
      if (pr) { const link = await newLink(req, pr.id, null); await smsSend(phone, TXT_RESET(link), pr.id, null); }
      return json({ ok: true });   // hesap var/yok bilgisi verilmez
    }

    const EXPIRED = "Bağlantının süresi dolmuş ya da daha önce kullanılmış. Girişteki “Şifremi unuttum” ile yeni bağlantı isteyin.";
    if (b.action === "preview") {   // onay sayfası: kişinin bilgileri (maskeli) ve onay gerekip gerekmediği
      const t = await tokenRow(String(b.token ?? ""));
      if (!t) return json({ error: EXPIRED });
      const { data: pr } = await admin.from("profiles").select("first_name,last_name,phone,tc_no,birth_date,created_by_staff,member_confirmed_at").eq("id", t.user_id).single();
      const { data: deps } = await admin.from("dependents").select("first_name,last_name,birth_date").eq("parent_id", t.user_id).order("birth_date");
      return json({ ok: true, name: `${pr?.first_name ?? ""} ${pr?.last_name ?? ""}`.trim(), phone: mask(pr?.phone, 4, 2), tc: mask(pr?.tc_no),
        birth_year: pr?.birth_date?.slice(0, 4) ?? null, confirm: !!pr?.created_by_staff && !pr?.member_confirmed_at,
        children: (deps || []).map((d: any) => ({ name: `${d.first_name} ${d.last_name}`, birth_year: String(d.birth_date).slice(0, 4) })) });
    }

    if (b.action === "set_password") {
      const token = String(b.token ?? ""), password = String(b.password ?? "");
      if (password.length < 8) return json({ error: "Şifre en az 8 karakter olmalıdır." });
      const t = await tokenRow(token);
      if (!t) return json({ error: EXPIRED });
      const { data: pf } = await admin.from("profiles").select("created_by_staff,member_confirmed_at").eq("id", t.user_id).single();
      const needConfirm = !!pf?.created_by_staff && !pf?.member_confirmed_at;
      if (needConfirm && b.accept !== true) return json({ error: "Üyeliğinizi onaylamak için KVKK aydınlatma metnini okuduğunuzu onaylayın." });
      const { error } = await admin.auth.admin.updateUserById(t.user_id, { password });
      if (error) return json({ error: "Şifre kaydedilemedi: " + error.message });
      await admin.from("password_tokens").update({ used_at: new Date().toISOString() }).eq("token_hash", t.token_hash);
      if (needConfirm) await admin.from("profiles").update({ member_confirmed_at: new Date().toISOString(), kvkk_accepted_at: new Date().toISOString() }).eq("id", t.user_id);
      const { data: pr } = await admin.from("profiles").select("phone,first_name").eq("id", t.user_id).single();
      return json({ ok: true, login: pr?.phone, name: pr?.first_name });
    }

    return json({ error: "Bilinmeyen işlem" });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
