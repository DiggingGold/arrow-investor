// Cloudflare Pages Function: POST /buyer/log
// Lives under /buyer so the "Buyer public bypass" Access rule covers it (the rest of the site is email-gated).
// Adds the viewer's IP and approximate location (Cloudflare edge geo-IP, city-level at best) to the
// buyer page's view-log payload, then forwards it to the Google Apps Script that writes the Sheet row
// and sends the email alert.
// Header "X-AJ-Dry: 1" returns the enriched payload WITHOUT forwarding (for testing, nothing is logged).
const APPS_SCRIPT = "https://script.google.com/macros/s/AKfycbyNEwx0At7fqLb7bIKt1Mb9BQBn2jt5tP14cImCTS9UqNrrB6pKwCpSGjhoe5-VRXI4-A/exec";

// "Time viewed" updates ({type:"dur", sid, secs, sections, views}) are only forwarded once the Apps Script is the version
// that understands them (its doGet answers "aj-log-v2" or "aj-log-v3"). The older script would log each one as a new view.
let durOk = false;
async function durationSupported() {
  if (durOk) return true;
  try {
    const r = await fetch(APPS_SCRIPT);
    durOk = r.ok && /^aj-log-v[23]$/.test((await r.text()).trim());
  } catch (e) {}
  return durOk;
}
async function handleDuration(p, dry) {
  const noStore = { "Cache-Control": "no-store" };
  const secs = Math.round(Number(p.secs));
  if (!/^[0-9a-f]{24}$/.test(String(p.sid)) || !(secs > 0 && secs <= 86400)) return new Response("bad duration", { status: 400, headers: noStore });
  const supported = await durationSupported();
  const sections = {};
  if (p.sections && typeof p.sections === "object") {
    for (const [k, v] of Object.entries(p.sections).slice(0, 20)) {
      const n = Math.round(Number(v));
      if (n > 0 && n <= 86400) sections[String(k).slice(0, 60)] = n;
    }
  }
  const views = Array.isArray(p.views) ? p.views.slice(0, 25).map((v) => String(v).slice(0, 80)) : [];
  const body = JSON.stringify({ type: "dur", sid: p.sid, secs, sections, views });
  if (dry) return new Response(JSON.stringify({ supported, body }), { headers: { ...noStore, "Content-Type": "application/json" } });
  if (supported) {
    try { await fetch(APPS_SCRIPT, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body, redirect: "manual" }); } catch (e) {}
  }
  return new Response(null, { status: 204, headers: noStore });
}

export async function onRequestPost({ request }) {
  let p = {};
  try { p = JSON.parse(await request.text()) || {}; } catch (e) { p = {}; }
  if (typeof p !== "object" || Array.isArray(p)) p = {};
  if (p.type === "dur") return handleDuration(p, request.headers.get("X-AJ-Dry") === "1");
  const cf = request.cf || {};
  p.ip = request.headers.get("CF-Connecting-IP") || "";
  p.city = cf.city || "";
  p.region = cf.region || "";
  p.country = cf.country || "";
  p.postalCode = cf.postalCode || "";
  p.ipTimezone = cf.timezone || "";
  p.isp = cf.asOrganization || "";
  p.location = [p.city, p.region, p.country].filter(Boolean).join(", ");
  const noStore = { "Cache-Control": "no-store" };
  if (request.headers.get("X-AJ-Dry") === "1") {
    return new Response(JSON.stringify(p), { headers: { ...noStore, "Content-Type": "application/json" } });
  }
  try {
    // doPost runs on the first request; Apps Script then answers with a redirect we don't need to follow.
    await fetch(APPS_SCRIPT, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(p),
      redirect: "manual",
    });
  } catch (e) {
    return new Response("forward failed", { status: 502, headers: noStore });
  }
  return new Response(null, { status: 204, headers: noStore });
}
