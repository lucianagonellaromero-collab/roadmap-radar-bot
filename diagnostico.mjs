// Diagnóstico paso a paso. Uso (las claves van en el entorno, nunca en el código ni en chats):
//   NOTION_TOKEN=... SLACK_BOT_TOKEN=... node diagnostico.mjs
const DB = process.env.NOTION_DB_ID;
const MODULE_PROP = process.env.NOTION_MODULE_PROP || "Mini-App";
const N = { "Notion-Version": "2022-06-28", "Content-Type": "application/json" };
const show = (ok, msg) => console.log(`${ok ? "✅" : "❌"} ${msg}`);

async function notion(path, method = "GET", body) {
  const t = process.env.NOTION_TOKEN;
  const r = await fetch("https://api.notion.com/v1" + path, { method, headers: { ...N, Authorization: `Bearer ${t}` }, body: body && JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

// 1) Token de Notion
const t = process.env.NOTION_TOKEN;
if (!t) show(false, "NOTION_TOKEN no está en el entorno");
else {
  if (t !== t.trim()) show(false, "NOTION_TOKEN tiene espacios o salto de línea al final/inicio");
  const me = await notion("/users/me");
  if (me.status !== 200) show(false, `Token inválido (${me.status}): ${me.json.message}`);
  else {
    show(true, `Token válido. Integración: "${me.json.name}" · workspace: "${me.json.bot?.workspace_name}"`);
    // 2) Qué ve esta integración
    const s = await notion("/search", "POST", { page_size: 100 });
    const seen = (s.json.results || []).map((x) => `${x.object}: ${(x.title?.[0]?.plain_text) || x.properties?.Name?.title?.[0]?.plain_text || x.id}`);
    console.log(`   La integración ve ${seen.length} objetos${seen.length ? ":" : " (NINGUNO: no tiene nada compartido)"}`);
    seen.slice(0, 15).forEach((x) => console.log("   -", x));
    // 3) Base de features
    const db = await notion(`/databases/${DB}/query`, "POST", { page_size: 1 });
    show(db.status === 200, `Base de features (${DB}) → ${db.status}${db.status === 200 ? "" : " " + db.json.message}`);
    // 4) Base de módulos (vía una página de feature)
    const mini = db.json.results?.[0]?.properties?.[MODULE_PROP]?.relation?.[0]?.id;
    if (mini) { const p = await notion(`/pages/${mini}`); show(p.status === 200, `Página de módulo → ${p.status}${p.status === 200 ? "" : " " + p.json.message}`); }
    else if (db.status === 200) console.log("   (la primera feature no tiene módulo; no se pudo probar)");
  }
}

// 5) Slack
const st = process.env.SLACK_BOT_TOKEN;
if (!st) show(false, "SLACK_BOT_TOKEN no está en el entorno");
else {
  const sl = async (m, p = {}) => (await fetch(`https://slack.com/api/${m}`, { method: "POST", headers: { Authorization: `Bearer ${st}`, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(p) })).json();
  const a = await sl("auth.test");
  show(a.ok, `Slack auth: ${a.ok ? a.user + " @ " + a.team : a.error}`);
  const e = process.env;
  for (const [n, id] of [["#product-news", e.SLACK_CH_PRODUCT_NEWS], ["#tech-releases-status", e.SLACK_CH_RELEASES], ["#product-etas", e.SLACK_CH_ETAS], ["radar", e.RADAR_CHANNEL]]) {
    if (!id) { show(false, `Falta el id de ${n} en el entorno`); continue; }
    const h = await sl("conversations.history", { channel: id, limit: "1" });
    show(h.ok, `Leer ${n} → ${h.ok ? "ok" : h.error}`);
  }
}
