// Abone olunabilir etkinlik takvimi (iCalendar / .ics).
// Google Takvim, Apple Takvim (iPhone, Mac) ve Outlook bu adrese bir kez abone olur; yeni ve değişen etkinlikler
// takvim uygulamasının yenileme sıklığıyla (Google ~ birkaç saatte bir) kendiliğinden gelir.
//   ?tur=etkinlik  → biletli kültür-sanat etkinlikleri (bilet.nilufer.bel.tr seansları)
//   ?tur=atolye    → bu sitede kayıt alınan ücretsiz atölye / kurs seansları
//   (boş) / hepsi  → ikisi birden
// Yalnız herkese açık veriler okunur (anon anahtar, RLS). JWT doğrulaması kapalıdır: takvim uygulamaları oturumsuz ister.
import { createClient } from "npm:@supabase/supabase-js@2";

const SITE = "https://cagdasolgu.github.io/kultur/";
const TZ = "Europe/Istanbul";

const esc = (s: string) => (s ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const utc = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
/** RFC 5545: satırlar 75 baytta katlanır */
function fold(line: string) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = []; let cur = "", n = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (n + b > (out.length ? 74 : 75)) { out.push(cur); cur = ""; n = 0; }
    cur += ch; n += b;
  }
  out.push(cur);
  return out.join("\r\n ");
}
const minutes = (s?: string | null) => { const m = /(\d+)\s*dk|(\d+)\s*dakika/i.exec(s ?? ""); return m ? +(m[1] || m[2]) : 0; };
const building = (v?: string | null) => (v ?? "").split(" : ")[0].trim();

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const tur = (url.searchParams.get("tur") || "hepsi").toLowerCase();
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false } });
  const since = new Date(Date.now() - 30 * 864e5);   // son 30 gün de dursun (takvimde geçmiş görünsün)
  const now = new Date();
  const ev: string[] = [];
  const add = (o: { uid: string; start: Date; end: Date; title: string; loc?: string; desc?: string; link?: string; cat?: string }) => {
    ev.push(["BEGIN:VEVENT", `UID:${o.uid}`, `DTSTAMP:${utc(now)}`, `DTSTART:${utc(o.start)}`, `DTEND:${utc(o.end)}`,
      `SUMMARY:${esc(o.title)}`, o.loc ? `LOCATION:${esc(o.loc)}` : "", o.desc ? `DESCRIPTION:${esc(o.desc)}` : "",
      o.link ? `URL:${o.link}` : "", o.cat ? `CATEGORIES:${esc(o.cat)}` : "", "TRANSP:TRANSPARENT", "END:VEVENT"].filter(Boolean).map(fold).join("\r\n"));
  };

  const { data: cats } = await sb.from("categories").select("id,name");
  const catName = (id?: number | null) => cats?.find((c) => c.id === id)?.name ?? "";

  if (tur !== "atolye") {
    const { data } = await sb.from("external_events").select("id,title,url,category_id,sessions,details,venue_names")
      .eq("source", "biletnilufer").eq("is_visible", true).is("removed_at", null);
    for (const x of data ?? []) {
      const dur = minutes(x.details?.sure) || 120;
      for (const s of (x.sessions ?? []) as { at: string; venue?: string }[]) {
        const start = new Date(s.at); if (isNaN(+start) || start < since) continue;
        const cat = catName(x.category_id);
        add({ uid: `bilet-${x.id}-${utc(start)}@kultur.nilufer`, start, end: new Date(+start + dur * 6e4), title: x.title,
          loc: building(s.venue) || (x.venue_names ?? [])[0] || "", cat: cat || "Kültür-Sanat",
          desc: [cat, x.details?.format, x.details?.sure, `Bilet: ${x.url}`].filter(Boolean).join(" · "), link: x.url });
      }
    }
  }
  if (tur !== "etkinlik") {
    const { data: ws } = await sb.from("workshops").select("id,title,place,category_id,is_published").eq("is_published", true);
    const ids = (ws ?? []).map((w) => w.id);
    if (ids.length) {
      const { data: ss } = await sb.from("sessions").select("id,workshop_id,starts_at,ends_at").in("workshop_id", ids).gte("starts_at", since.toISOString()).limit(5000);
      for (const s of ss ?? []) {
        const w = ws!.find((x) => x.id === s.workshop_id)!;
        const start = new Date(s.starts_at), end = s.ends_at ? new Date(s.ends_at) : new Date(+start + 90 * 6e4);
        const cat = catName(w.category_id);
        add({ uid: `atolye-${s.id}@kultur.nilufer`, start, end, title: `${w.title} (ücretsiz atölye)`, loc: w.place || "",
          cat: cat || "Atölye", desc: [cat, "Ücretsiz, kayıt gerekli", `Kayıt: ${SITE}ucretsiz.html`].filter(Boolean).join(" · "), link: `${SITE}ucretsiz.html` });
      }
    }
  }

  const name = tur === "etkinlik" ? "Nilüfer Kültür-Sanat Etkinlikleri" : tur === "atolye" ? "Nilüfer Ücretsiz Atölyeler" : "Nilüfer Kültür-Sanat";
  const body = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Nilufer Belediyesi//Kultur Sanat//TR", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    fold(`X-WR-CALNAME:${esc(name)}`), fold(`X-WR-CALDESC:${esc("Nilüfer Belediyesi Kültür ve Sosyal İşler Müdürlüğü etkinlikleri. " + SITE)}`),
    `X-WR-TIMEZONE:${TZ}`, "REFRESH-INTERVAL;VALUE=DURATION:PT6H", "X-PUBLISHED-TTL:PT6H", ...ev, "END:VCALENDAR"].join("\r\n") + "\r\n";
  return new Response(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `inline; filename="nilufer-${tur}.ics"`,
      "Cache-Control": "public, max-age=1800",
      "Access-Control-Allow-Origin": "*",
    },
  });
});
