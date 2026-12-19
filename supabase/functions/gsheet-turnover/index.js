/* Turnover register → Google Sheet.
   Supabase Edge Function. verify_jwt is off: the shared secret in GSHEET_WEBHOOK_SECRET
   (and Vault, and the sheet's Script properties) is what authorizes a call.
   Database triggers POST {action:"push"}. The sheet menu POSTs {action:"resync"} and
   writes the returned payload itself. Push loads the team turnover register and posts
   one full sheet to GSHEET_WEBAPP_URL. */
import "./sync-logic.js";

const sync = globalThis.GSheetSync;

function envSecret() {
  return Deno.env.get("GSHEET_WEBHOOK_SECRET") || "";
}

Deno.serve(async (req) => {
  if (!sync) return json({ ok: false, error: "sync failed" }, 500);
  if (req.method === "GET") return json({ ok: true, service: "work-web-turnover" });
  if (req.method !== "POST") return json({ ok: false, error: "method" }, 405);
  let body = {};
  try { body = await req.json(); } catch (e) { body = {}; }
  const headerSecret = req.headers.get("x-gsheet-secret") || "";
  try {
    const result = await sync.handleSyncRequest(
      { action: body && body.action, secret: body && body.secret, headerSecret: headerSecret },
      { secret: envSecret(), webappUrl: Deno.env.get("GSHEET_WEBAPP_URL") || "" },
      { load: loadContext, post: postToSheet }
    );
    return json(result.json, result.status);
  } catch (e) {
    console.error("gsheet turnover sync failed", e && e.message ? e.message : e);
    return json({ ok: false, error: "sync failed" }, 500);
  }
});

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8" }
  });
}

function restPath(path) {
  // PostgREST arrow filters must be percent-encoded in the URL.
  return path.replace(/->>/g, "-%3E%3E");
}

async function rest(path) {
  const base = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!base || !key) throw new Error("supabase credentials are not available");
  const res = await fetch(base + "/rest/v1/" + restPath(path), {
    headers: { apikey: key, Authorization: "Bearer " + key, Accept: "application/json" }
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error("supabase " + res.status + " " + path.split("?")[0] + " " + t.slice(0, 160));
  }
  return res.json();
}

async function restAll(path) {
  const out = [];
  for (let offset = 0; offset < 50000; offset += 1000) {
    const join = path.indexOf("?") >= 0 ? "&" : "?";
    const rows = await rest(path + join + "limit=1000&offset=" + offset);
    if (!Array.isArray(rows) || !rows.length) break;
    out.push.apply(out, rows);
    if (rows.length < 1000) break;
  }
  return out;
}

async function loadContext() {
  const regs = await restAll("registers?select=id,visibility,data,created_at&visibility=eq.team&data->>tpl=eq.turnover");
  const picked = sync.pickTurnover(regs);
  if (!picked) {
    return { registers: regs, records: [], lists: {}, peopleRegister: null, peopleRecords: [], related: [], now: new Date().toISOString() };
  }
  const records = await restAll("records?select=id,register_id,data,updated_at&register_id=eq." + encodeURIComponent(picked.id) + "&order=id.asc");
  let lists = {};
  try {
    const cfg = await rest("app_config?select=data&id=eq.main");
    lists = (cfg[0] && cfg[0].data && cfg[0].data.lists) || {};
  } catch (e) { lists = {}; }
  let peopleRegister = null, peopleRecords = [];
  try {
    const people = await rest("registers?select=id,visibility,data,created_at&visibility=eq.team&data->>kind=eq.people&order=created_at.asc&limit=1");
    peopleRegister = people[0] || null;
    if (peopleRegister) {
      peopleRecords = await restAll("records?select=id,register_id,data&register_id=eq." + encodeURIComponent(peopleRegister.id));
    }
  } catch (e) { peopleRegister = null; peopleRecords = []; }
  const have = {};
  records.forEach(function (r) { have[r.id] = 1; });
  const refs = sync.collectRefs(records, (picked.data && picked.data.fields) || []).filter(function (id) { return !have[id]; });
  const related = await loadRelated(refs);
  return {
    registers: regs,
    records: records,
    lists: lists,
    peopleRegister: peopleRegister,
    peopleRecords: peopleRecords,
    related: related,
    now: new Date().toISOString()
  };
}

async function loadRelated(ids) {
  const out = [];
  const safe = (ids || []).filter(function (id) { return /^[A-Za-z0-9_-]{1,80}$/.test(id); });
  for (let i = 0; i < safe.length; i += 80) {
    const chunk = safe.slice(i, i + 80);
    const recs = await rest("records?select=id,register_id,data&id=in.(" + chunk.join(",") + ")");
    const regIds = [];
    const seen = {};
    (recs || []).forEach(function (r) {
      if (r && r.register_id && !seen[r.register_id]) { seen[r.register_id] = 1; regIds.push(r.register_id); }
    });
    const team = {};
    if (regIds.length) {
      const regs = await rest("registers?select=id,visibility,data&visibility=eq.team&id=in.(" + regIds.join(",") + ")");
      (regs || []).forEach(function (r) { if (r && r.visibility === "team") team[r.id] = r; });
    }
    (recs || []).forEach(function (r) {
      const rg = team[r.register_id];
      if (!rg) return;
      out.push({ id: r.id, register_id: r.register_id, data: r.data, reg: { visibility: rg.visibility, data: rg.data } });
    });
  }
  return out;
}

async function postToSheet(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error("sheet " + res.status + " " + t.slice(0, 160));
  }
}
