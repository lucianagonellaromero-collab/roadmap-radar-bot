// Orquestación con red: junta Slack + Notion y arma el Radar o la ficha de una feature.
import { history } from "./slack.js";
import { loadFeatures, moduleName, modulePm, loadModuleNames, isEmptyTemplate } from "./notion.js";
import { parseProductNews, parseFreeze, countAsks, buildRadar, buildCard, resolveQuery, buildModuleOverview } from "./radar.js";
import { extractDays } from "./text.js";
import { contextFromBotText, decideFollowup, featureFacet } from "./followup.js";

export function env() {
  const e = process.env;
  return {
    slackToken: e.SLACK_BOT_TOKEN,
    notionToken: e.NOTION_TOKEN,
    dbId: e.NOTION_DB_ID, // YOUR_NOTION_DATABASE_ID
    chNews: e.SLACK_CH_PRODUCT_NEWS, // YOUR_PRODUCT_NEWS_CHANNEL_ID
    chReleases: e.SLACK_CH_RELEASES, // YOUR_RELEASES_CHANNEL_ID
    chEtas: e.SLACK_CH_ETAS, // YOUR_ETAS_CHANNEL_ID
    radarChannel: e.RADAR_CHANNEL, // YOUR_RADAR_CHANNEL_ID (canal o usuario donde se publica el Radar)
  };
}

const ADVANCED = ["Developing", "Testing", "Rolling out", "Released"];

export async function generateRadar({ windowDays = 7, now = new Date().toISOString() } = {}) {
  const c = env();
  const t0 = Date.now();
  const lap = (what) => { if (process.env.DEBUG_TIMING) console.log(`   [${((Date.now() - t0) / 1000).toFixed(1)}s] ${what}`); };
  const nowSec = new Date(now).getTime() / 1000;
  const timed = (what, p) => p.then((v) => { lap(what); return v; });
  const [features, newsMsgs, relMsgs, etasMsgs] = await Promise.all([
    timed("Notion: features leídas", loadFeatures(c.notionToken, c.dbId)),
    timed("Slack: #product-news", history(c.slackToken, c.chNews, nowSec - windowDays * 86400)),
    timed("Slack: #tech-releases-status", history(c.slackToken, c.chReleases, nowSec - 45 * 86400)),
    timed("Slack: #product-etas", history(c.slackToken, c.chEtas, nowSec - windowDays * 86400)),
  ]);
  lap(`features: ${features.length}`);
  const posts = parseProductNews(newsMsgs);
  const freeze = parseFreeze(relMsgs);
  const asks = countAsks(etasMsgs, features);

  // Candidatas a "ficha vacía": relevantes o preguntadas, en estado avanzado (máx. 15 lecturas)
  const candidates = features
    .filter((f) => (f.bigRock || f.nivelMarketing || asks.has(f.id)) && (ADVANCED.includes(f.status) || asks.has(f.id)))
    .slice(0, 15);
  lap(`fichas a revisar: ${candidates.length}`);
  const emptyIds = new Set();
  await Promise.all(candidates.map(async (f) => {
    try { if (await isEmptyTemplate(c.notionToken, f.id)) emptyIds.add(f.id); } catch { /* se omite */ }
  }));

  lap("fichas vacías revisadas");
  // Nombres de módulo (Mini-App) de lo que se va a mostrar
  const ids = new Set([...candidates.map((f) => f.miniAppId), ...posts.map((p) => features.find((f) => f.id === p.notionId)?.miniAppId)].filter(Boolean));
  const moduleNames = {};
  await Promise.all([...ids].slice(0, 30).map(async (id) => { moduleNames[id] = await moduleName(c.notionToken, id); }));

  lap(`módulos resueltos: ${ids.size}`);
  return buildRadar({ now, windowDays, posts, freeze, features, asks, emptyIds, moduleNames });
}

const defaultDays = () => Number(process.env.RECENT_DAYS) || 30;
const moduleIdByName = (moduleNames, name) => Object.keys(moduleNames).find((k) => moduleNames[k] === name) || null;

// Responde una consulta ya resuelta y devuelve también de qué se habló (para las repreguntas).
async function respond({ c, features, moduleNames, query, days, intents = [] }) {
  const r = resolveQuery(query, features, moduleNames);
  if (r.type === "none") return { text: `No encontré "${query}" en ${process.env.FEATURES_DB_LABEL || "Features"}, ni como módulo ni como feature. ¿Probás con otro nombre?`, ctx: null };
  if (r.type === "module") {
    const ctx = { kind: "module", id: moduleIdByName(moduleNames, r.name), name: r.name };
    return { text: buildModuleOverview(r.name, r.items, new Date().toISOString(), days ?? defaultDays()), ctx };
  }
  const top = r.item;
  const modName = top.miniAppId ? moduleNames[top.miniAppId] : null;
  const ctx = { kind: "feature", id: top.id };
  const facet = intents.length ? featureFacet(top, intents, { moduleName: modName, modulePm: modulePm(top.miniAppId) }) : null;
  if (facet) return { text: facet, ctx };
  const empty = await isEmptyTemplate(c.notionToken, top.id).catch(() => null);
  let text = buildCard(top, { moduleName: modName, emptyTemplate: empty, modulePm: modulePm(top.miniAppId) });
  if (r.others.length) text += `\n\n_Otras coincidencias:_ ${r.others.map((m) => `[${m.title}](${m.url})`).join(" · ")}`;
  return { text, ctx };
}

// Cualquier módulo o feature: "@Radar <lo que sea>". Si es un módulo, resumen del módulo; si es una feature, su ficha.
// Devuelve { text, ctx }.
export async function lookupFeature(rawQuery) {
  const c = env();
  const { query, days } = extractDays(rawQuery); // "time tracking 14 días" -> período personalizado
  const features = await loadFeatures(c.notionToken, c.dbId);
  const moduleNames = await loadModuleNames(c.notionToken, features);
  return respond({ c, features, moduleNames, query, days });
}

// Repregunta dentro de un hilo. botTexts = respuestas anteriores del bot en ese hilo; memCtx = contexto recordado (respaldo).
export async function lookupFollowup(rawQuery, botTexts = [], memCtx = null) {
  const c = env();
  const features = await loadFeatures(c.notionToken, c.dbId);
  const moduleNames = await loadModuleNames(c.notionToken, features);
  let ctx = null;
  for (const t of [...botTexts].reverse()) { ctx = contextFromBotText(t, features, moduleNames); if (ctx) break; }
  ctx = ctx || memCtx;
  const d = decideFollowup(rawQuery, ctx);

  if (d.action === "ask") return { text: "¿De qué módulo o feature? Escribime `@Radar` + el nombre (ej. `@Radar reportes`).", ctx: null };
  if (d.action === "new") return respond({ c, features, moduleNames, query: d.query, days: d.days, intents: d.intents });

  if (d.action === "module") {
    const items = features.filter((f) => f.miniAppId === d.ctx.id);
    const name = d.ctx.name;
    if (d.intents.includes("pm") && !d.days) {
      const pm = modulePm(d.ctx.id);
      return { text: `**${name.toUpperCase()}** · PM del módulo: ${pm || "sin dato en Notion"}`, ctx };
    }
    if ((d.intents.includes("figma") || d.intents.includes("ficha")) && !d.days) {
      const some = items.filter((f) => f.bigRock || ["Developing", "Testing", "Rolling out"].includes(f.status)).slice(0, 3).map((f) => `\`${f.title}\``);
      return { text: `El Figma y la ficha están por feature. Decime cuál (ej. ${some.join(", ") || "`@Radar` + el nombre de la feature"}) y te paso el detalle.`, ctx };
    }
    return { text: buildModuleOverview(name, items, new Date().toISOString(), d.days ?? defaultDays()), ctx };
  }

  // feature del contexto
  const f = features.find((x) => x.id === d.ctx.id);
  if (!f) return { text: "No pude volver a encontrar esa feature en Notion. Escribime `@Radar` + el nombre y la busco de nuevo.", ctx: null };
  if (d.days && f.miniAppId && moduleNames[f.miniAppId]) { // un período aplica al módulo de esa feature
    const items = features.filter((x) => x.miniAppId === f.miniAppId);
    const name = moduleNames[f.miniAppId];
    return { text: buildModuleOverview(name, items, new Date().toISOString(), d.days), ctx: { kind: "module", id: f.miniAppId, name } };
  }
  const modName = f.miniAppId ? moduleNames[f.miniAppId] : null;
  const facet = featureFacet(f, d.intents, { moduleName: modName, modulePm: modulePm(f.miniAppId) });
  if (facet) return { text: facet, ctx };
  const empty = await isEmptyTemplate(c.notionToken, f.id).catch(() => null);
  return { text: buildCard(f, { moduleName: modName, emptyTemplate: empty, modulePm: modulePm(f.miniAppId) }), ctx };
}

export const HELP = [
  "Hola 👋 Soy el Radar de producto. Escribime `@Radar` + un módulo o una feature:",
  "• Un módulo (ej. `@Radar reportes`) → qué está en curso, qué viene con fecha y qué salió en los últimos 30 días (podés cambiarlo: `@Radar reportes 14 días`)",
  "• Una feature (ej. `@Radar exportar a PDF`) → estado, ETA, PM, Figma y link de la ficha",
  "• `@Radar radar` → el resumen semanal de novedades",
  "• Podés repreguntar en el mismo hilo, también con `@Radar`: `y la ETA?`, `y el Figma?`, `y modo offline?`, `últimos 14 días`",
  "Funciona en español, inglés y portugués, y entiende errores de tipeo.",
].join("\n");
