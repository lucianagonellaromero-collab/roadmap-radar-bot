// Repreguntas dentro de un hilo: "y la ETA?", "y offboarding?", "últimos 14 días".
// Lógica pura (sin red): entiende qué se pregunta y sobre qué módulo/feature se venía hablando.
import { norm, extractDays } from "./text.js";

// Qué quiere saber (se busca en el texto normalizado: sin tildes ni mayúsculas)
const INTENTS = {
  eta: /\b(eta|fecha|fechas|cuando|when|quando|sale|salida|entrega|deadline|plazo)\b/,
  pm: /\b(pm|owner|dueno|responsable|quien|who|product manager)\b/,
  figma: /\b(figma|diseno|design|mockup|prototipo|prototype)\b/,
  ficha: /\b(ficha|link|enlace|notion|detalle|detalles|detail|details|jira)\b/,
  status: /\b(estado|status|avance|como va|como esta|situacion|progreso|progress)\b/,
  released: /\b(salio|salieron|lanzo|lanzaron|lanzado|lanzados|released|novedades|lanzamientos|liberado|liberados)\b/,
};

// Palabras de relleno que no son nombre de módulo ni de feature
const FILLER = new Set(("y e o u la el los las lo de del al que cual cuales es esta esto este esa eso son estan tiene tienen hay " +
  "para por sobre con sin un una unos unas en me mi te se si no pasame pasa decime dame mostrame contame quiero queria saber ver " +
  "the of is are a an and to tell show give what about how when who where tambien ademas ahora ok dale gracias please pls porfa " +
  "favor mas otra otro mismo misma ultimos ultimas last dias dia days day d").split(" "));

export function parseFollowup(raw = "") {
  const { query, days } = extractDays(raw);
  const n = norm(query);
  const intents = Object.keys(INTENTS).filter((k) => INTENTS[k].test(n));
  // Lo que queda después de sacar relleno y palabras de intención = posible nombre nuevo
  const intentWords = new Set(Object.values(INTENTS).flatMap((re) => re.source.replace(/^\\b\(|\)\\b$/g, "").split("|").flatMap((w) => w.split(" "))));
  const rest = n.split(" ").filter((w) => w && !FILLER.has(w) && !intentWords.has(w)).join(" ");
  return { days, intents, rest };
}

// Lee de la respuesta anterior del bot de qué se estaba hablando.
// Módulo: "*TIME TRACKING* · 4 features ..."  |  Feature: primer link de Notion de la ficha.
export function contextFromBotText(text = "", features = [], moduleNames = {}) {
  const head = text.match(/^\*([^*\n]+)\* · \d+ features/m);
  if (head) {
    const target = norm(head[1]);
    const id = Object.keys(moduleNames).find((k) => norm(moduleNames[k] || "") === target);
    if (id) return { kind: "module", id, name: moduleNames[id] };
  }
  const link = text.match(/notion\.com\/p\/([0-9a-f]{32})/i);
  if (link) {
    const f = features.find((x) => x.id === link[1].toLowerCase());
    if (f) return { kind: "feature", id: f.id };
  }
  return null;
}

const dm = (iso) => { const [, m, d] = iso.slice(0, 10).split("-"); return `${Number(d)}/${Number(m)}`; };

// Respuesta corta a una repregunta sobre una feature
export function featureFacet(f, intents, { moduleName = null, modulePm = null } = {}) {
  const title = `[${f.title}](${f.url})`;
  const head = moduleName ? `**${moduleName.toUpperCase()}:** ${title}` : title;
  const parts = [];
  if (intents.includes("eta")) parts.push(`• ETA: ${f.eta ? dm(f.eta) : "sin ETA cargada"}${f.initialEta && f.initialEta !== f.eta ? ` (ETA inicial: ${dm(f.initialEta)})` : ""} · Estado: ${f.status || "sin estado"}`);
  if (intents.includes("status") && !intents.includes("eta")) parts.push(`• Estado: ${f.status || "sin estado"}${f.eta ? ` · ETA ${dm(f.eta)}` : ""}`);
  if (intents.includes("pm")) parts.push(`• PM: ${f.owner || (modulePm ? `${modulePm} (PM del módulo)` : "sin dato en la ficha")}`);
  if (intents.includes("figma")) parts.push(f.design ? `• Figma: ${f.design}` : "• Figma: todavía no hay un Figma cargado en la ficha");
  if (intents.includes("ficha")) parts.push(`• Ficha: ${f.url}${f.jira ? `\n• Jira: ${f.jira}` : ""}`);
  if (!parts.length) return null;
  return [head, ...parts].join("\n");
}

// ¿Qué hacer con una repregunta? Devuelve una decisión; run.js ejecuta con red.
//   { action: "ask" }                         -> no hay contexto ni nombre: pedir el nombre
//   { action: "new", query, days }            -> hay un nombre nuevo: consulta normal
//   { action: "module", ctx, days }           -> resumen del módulo del contexto (quizá con otro período)
//   { action: "feature", ctx, intents, days } -> faceta de la feature del contexto
export function decideFollowup(raw, ctx) {
  const p = parseFollowup(raw);
  if (p.rest) return { action: "new", query: p.rest, days: p.days, intents: p.intents };
  if (!ctx) return { action: "ask" };
  if (ctx.kind === "module") return { action: "module", ctx, days: p.days, intents: p.intents };
  return { action: "feature", ctx, intents: p.intents, days: p.days };
}
