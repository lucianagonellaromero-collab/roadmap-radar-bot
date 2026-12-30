// Lógica pura del Radar (sin red): parseo de Slack, reglas de cruce y formato del mensaje.
// Reglas: ver README.md.

// Nombre de la base de features que se muestra en los mensajes (configurable).
const DB_LABEL = process.env.FEATURES_DB_LABEL || "Features";
import { fmtDate, search, score } from "./text.js";

const MONTHS = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };
const DAY = 86400000;
const TOLERANCE_DAYS = 7; // diferencias de fecha <= 7 días NO se reportan
const MAX_CONFLICTS = 3;

const decode = (s = "") => s.replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");
const daysBetween = (a, b) => Math.round((new Date(a) - new Date(b)) / DAY);

// ---------- Parseo de #product-news ----------
export function parseProductNews(messages) {
  const out = [];
  for (const m of messages) {
    const text = decode(m.text || "");
    const mod = text.match(/Nuevo lanzamiento en \*([^*]+)\*/);
    const es = text.match(/:es:\s*<(https?:\/\/[^|>]+)\|([^>]+)>/);
    if (!mod || !es) continue;
    const rel = text.match(/Release date:\*\s*(\d{4}-\d{2}-\d{2})/);
    const pmMatch = text.match(/PM:\*\s*(?:<@[A-Z0-9]+\|([^>]+)>|\*([^*\n]+)\*|([^\n]+))/);
    const pmRaw = pmMatch ? (pmMatch[1] || pmMatch[2] || pmMatch[3] || "").trim() : "";
    const idMatch = es[1].match(/([0-9a-f]{32})(?:\?|$)/i);
    out.push({
      module: mod[1].trim(),
      title: es[2].trim(),
      url: es[1],
      notionId: idMatch ? idMatch[1].toLowerCase() : null,
      release: rel ? rel[1] : null,
      pm: pmRaw && pmRaw !== "—" ? pmRaw : null,
      ts: Number(m.ts),
    });
  }
  return out;
}

// ---------- Freeze de releases (#tech-releases-status) ----------
export function parseFreeze(messages) {
  for (const m of messages) {
    const text = decode(m.text || "").replace(/\*/g, "");
    if (!/freeze|no habr[aá] releases/i.test(text)) continue;
    const r = text.match(/del (\d{1,2}) de (\p{L}+) al (\d{1,2}) de (\p{L}+)/iu);
    if (!r) continue;
    // "…el del 15 de diciembre el ultimo release de 2026" o "el último release será el 15 de diciembre"
    const last = text.match(/(\d{1,2}) de (\p{L}+)\W*(?:es |ser[aá] )?el [uú]ltimo release/iu) || text.match(/[uú]ltimo release[^.]*?(\d{1,2}) de (\p{L}+)/iu);
    const y = new Date(Number(m.ts) * 1000).getUTCFullYear();
    const fm = MONTHS[r[2].toLowerCase()], tm = MONTHS[r[4].toLowerCase()];
    if (!fm || !tm) continue;
    const iso = (yy, mm, dd) => `${yy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
    const from = iso(y, fm, r[1]);
    const to = iso(tm < fm ? y + 1 : y, tm, r[3]);
    const lastRelease = last && MONTHS[last[2].toLowerCase()] ? iso(y, MONTHS[last[2].toLowerCase()], last[1]) : null;
    return { from, to, lastRelease, ts: Number(m.ts) };
  }
  return null;
}

// ---------- Pedidos en #product-etas (señal de demanda, no estado) ----------
export function countAsks(messages, features) {
  const asks = new Map(); // id -> { count, lastTs }
  for (const m of messages) {
    const text = decode(m.text || "");
    if (!/\beta\b|cu[aá]ndo|est[aá] live|ja est[aá]/i.test(text)) continue;
    const clean = text.replace(/<@[A-Z0-9]+(\|[^>]+)?>/g, " ").replace(/\beta\b|\bde\b|\bpara\b|\bla\b|\bel\b|\bque\b/gi, " ");
    const hit = search(clean, features, (f) => f.title, 0.75, 1)[0];
    if (!hit) continue;
    const cur = asks.get(hit.id) || { count: 0, lastTs: 0 };
    asks.set(hit.id, { count: cur.count + 1, lastTs: Math.max(cur.lastTs, Number(m.ts)) });
  }
  return asks;
}

// ---------- Formato ----------
const dm = (iso) => (iso ? fmtDate(iso) : "s/f");
const dmTs = (ts) => {
  const d = new Date(ts * 1000);
  return `${d.getUTCDate()}/${d.getUTCMonth() + 1}`;
};
const upper = (s) => (s || "").toUpperCase();

// Encabezado de ítem: "**MÓDULO:** [Feature](link)". Si no hay módulo en Notion, se usa el nombre como figura y se marca.
function head(feat, moduleNames) {
  const name = feat?.miniAppId ? moduleNames[feat.miniAppId] : null;
  return name
    ? `**${upper(name)}:** [${feat.title}](${feat.url})`
    : `**${feat.title}** *(nombre según Notion)*: [ver ficha](${feat.url})`;
}
const dmNoYear = (iso) => { const [, m, d] = iso.slice(0, 10).split("-"); return `${Number(d)}/${Number(m)}`; };

// ---------- Construcción del Radar ----------
// input: { now(ISO), windowDays, posts, freeze, features, asks(Map), emptyIds(Set), moduleNames(obj) }
export function buildRadar({ now, windowDays = 7, posts, freeze, features, asks = new Map(), emptyIds = new Set(), moduleNames = {}, etasChannel = "#product-etas" }) {
  const byId = new Map(features.map((f) => [f.id, f]));
  const fromTs = new Date(now).getTime() / 1000 - windowDays * 86400;
  const recent = posts.filter((p) => p.ts >= fromTs);
  const lines = [];
  const weekOf = (() => { const d = new Date(now); const day = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - day); return `${d.getUTCDate()}/${d.getUTCMonth() + 1}`; })();
  lines.push(`📡 **Radar de producto · semana del ${weekOf}**`, "");

  // 🆕 Salió
  if (recent.length) {
    const rank = (p) => { const f = byId.get(p.notionId); return (f?.nivelMarketing ? 3 : 0) + (f?.bigRock ? 2 : 0); };
    const sorted = [...recent].sort((a, b) => rank(b) - rank(a) || (b.release || "").localeCompare(a.release || ""));
    const groups = new Map();
    for (const p of sorted) {
      const key = `${p.module}|${p.release}|${p.pm}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(p);
    }
    const shown = [...groups.values()].slice(0, 6);
    const first = dmTs(Math.min(...recent.map((p) => p.ts))), last = dmTs(Math.max(...recent.map((p) => p.ts)));
    lines.push(`🆕 **Salió** (${recent.length} lanzamientos en #product-news entre el ${first} y el ${last}; destaco los de mayor nivel de marketing)`);
    for (const g of shown) {
      const p = g[0];
      const links = g.map((x) => `[${x.title}](${x.url})`).join(", ");
      lines.push(`• **${upper(p.module)}:** ${links}. Release ${dm(p.release)}.${p.pm ? ` PM: ${p.pm}.` : ""}`);
    }
    const rest = groups.size - shown.length;
    if (rest > 0) lines.push(`• …y ${rest} más en #product-news.`);
    lines.push("");
  }

  // ⚠️ Conflictos (máx. 3, con umbral de 7 días)
  const conflicts = [];
  // a) Slack dice lanzado y Notion no lo refleja (o fechas con >7 días de diferencia)
  for (const p of recent) {
    const f = byId.get(p.notionId);
    if (!f) continue;
    if (!["Released", "Rolling out"].includes(f.status)) {
      conflicts.push({ score: 10 + (f.bigRock ? 1 : 0), text: [
        `• ${head(f, moduleNames)}`,
        `  - En Slack (#product-news, ${dmTs(p.ts)}) figura lanzado${p.release ? ` el ${dm(p.release)}` : ""}.`,
        `  - En Notion sigue en "${f.status}". Hay que actualizar la ficha o confirmar con el PM${p.pm ? ` (${p.pm})` : ""}.`,
      ] });
    } else if (f.eta && p.release && Math.abs(daysBetween(p.release, f.eta)) > TOLERANCE_DAYS) {
      conflicts.push({ score: 8, text: [
        `• ${head(f, moduleNames)}`,
        `  - Slack indica release el ${dm(p.release)} y Notion tiene fecha ${dm(f.eta)}. Preguntale al PM cuál es la real.`,
      ] });
    }
  }
  // b) Features relevantes en desarrollo: ETA dentro del freeze, ETA vencida o sin ETA con ficha vacía
  const relevant = features.filter((f) => f.bigRock || f.nivelMarketing);
  for (const f of relevant) {
    if (!["Developing", "Testing", "Rolling out"].includes(f.status)) continue;
    if (f.eta && freeze && f.eta >= freeze.from && f.eta <= freeze.to) {
      conflicts.push({ score: 9 + (f.bigRock ? 1 : 0), text: [
        `• ${head(f, moduleNames)}`,
        `  - En Notion figura en ${f.status === "Developing" ? "desarrollo" : f.status}, con fecha prevista el ${dm(f.eta)}${f.lastEdited ? ` (editado el ${dmNoYear(f.lastEdited)})` : ""}.`,
        `  - Pero entre el ${dmNoYear(freeze.from)} y el ${dmNoYear(freeze.to)} no hay releases a producción${freeze.lastRelease ? `; el último del año es el ${dmNoYear(freeze.lastRelease)}` : ""} (aviso en #tech-releases-status).`,
        `  - Es probable que no salga en esa fecha.${f.owner ? "" : " La ficha no dice quién es el PM, así que hay que averiguarlo."}`,
      ] });
    } else if (f.eta && new Date(f.eta) < new Date(now) && daysBetween(now, f.eta) > TOLERANCE_DAYS) {
      conflicts.push({ score: 7, text: [
        `• ${head(f, moduleNames)}`,
        `  - La fecha prevista en Notion (${dm(f.eta)}) ya pasó y sigue en "${f.status}".`,
      ] });
    } else if (!f.eta && emptyIds.has(f.id)) {
      conflicts.push({ score: 6 + (f.bigRock ? 1 : 0), text: [
        `• ${head(f, moduleNames)}`,
        `  - En Notion figura en "${f.status}", sin fecha prevista y con la ficha vacía. En Slack no aparece.`,
        "  - No sé si ya se puede mostrar en demos. Conviene confirmarlo con el PM.",
      ] });
    }
  }
  const shownConflicts = conflicts.sort((a, b) => b.score - a.score).slice(0, MAX_CONFLICTS);
  const conflictIds = new Set();
  if (shownConflicts.length) {
    lines.push("⚠️ **Las fuentes no coinciden**");
    for (const c of shownConflicts) lines.push(...c.text);
    lines.push("");
  }
  for (const c of shownConflicts) { const m = c.text[0].match(/\(https?:[^)]*?([0-9a-f]{32})\)/); if (m) conflictIds.add(m[1]); }

  // 🧩 Sin ficha o ficha vacía (estado avanzado + template vacío)
  const empties = features
    .filter((f) => emptyIds.has(f.id) && !conflictIds.has(f.id))
    .filter((f) => ["Developing", "Testing", "Rolling out", "Released"].includes(f.status) || asks.has(f.id) || f.bigRock)
    .map((f) => ({ f, a: asks.get(f.id) }))
    .sort((x, y) => (y.a?.count || 0) - (x.a?.count || 0) || Number(y.f.bigRock) - Number(x.f.bigRock))
    .slice(0, 5);
  if (empties.length) {
    lines.push("🧩 **Sin ficha o ficha vacía**");
    for (const { f, a } of empties) {
      const bits = [f.status, f.eta ? `ETA ${dm(f.eta)}` : "sin ETA", "ficha vacía"];
      if (f.design) bits.push("con Figma cargado");
      if (a) bits.push(`lo preguntaron en ${etasChannel} el ${dmTs(a.lastTs)}`);
      lines.push(`• ${head(f, moduleNames)}. ${bits.join(", ")}.`);
    }
    lines.push("");
  }

  if (!recent.length && !shownConflicts.length && !empties.length) lines.push("Sin novedades relevantes esta semana. ✅", "");
  lines.push(`*Fuentes: Notion ${DB_LABEL}, #product-news, #tech-releases-status, #product-etas.*`);
  return lines.join("\n");
}

// ---------- ¿Lo que escribieron es un módulo o una feature? ----------
// Si coincide con un nombre de módulo (Mini-App) igual o mejor que con una feature, se muestra el módulo.
export function resolveQuery(query, features, moduleNames) {
  const mods = Object.entries(moduleNames).filter(([, n]) => n).map(([id, name]) => ({ id, name }));
  const bestMod = search(query, mods, (m) => m.name, 0.8, 1)[0];
  const feats = search(query, features, (f) => f.title, 0.5, 3);
  const modScore = bestMod ? score(query, bestMod.name) : 0;
  const featScore = feats[0] ? score(query, feats[0].title) : 0;
  if (bestMod && modScore >= featScore) {
    return { type: "module", name: bestMod.name, items: features.filter((f) => f.miniAppId === bestMod.id) };
  }
  if (feats.length) return { type: "feature", item: feats[0], others: feats.slice(1) };
  return { type: "none" };
}

// ---------- Resumen de un módulo para @bot <módulo> ----------
export function buildModuleOverview(name, items, now = new Date().toISOString(), days = 30) {
  const byEta = (a, b) => (a.eta || "9999").localeCompare(b.eta || "9999");
  const inFlight = items.filter((f) => ["Developing", "Testing", "Rolling out"].includes(f.status)).sort(byEta);
  const next = items.filter((f) => ["Backlog", "To Design", "Defining"].includes(f.status) && f.eta).sort(byEta);
  const since = new Date(new Date(now).getTime() - days * DAY).toISOString().slice(0, 10);
  const recent = items.filter((f) => f.status === "Released" && f.eta && f.eta >= since).sort((a, b) => b.eta.localeCompare(a.eta));
  const line = (f) => `• [${f.title}](${f.url}) · ${f.status}${f.eta ? ` · ETA ${dm(f.eta)}` : " · sin ETA"}${f.bigRock ? " · Big rock" : ""}`;
  const section = (title, arr, max = 5) => {
    if (!arr.length) return [];
    const out = [`**${title}**`, ...arr.slice(0, max).map(line)];
    if (arr.length > max) out.push(`• …y ${arr.length - max} más en ${DB_LABEL}.`);
    return out;
  };
  const out = [`**${upper(name)}** · ${items.length} features en ${DB_LABEL}`];
  out.push(...section("En curso", inFlight), ...section("Próximas con fecha", next), ...section(`Salió en los últimos ${days} días`, recent));
  if (out.length === 1) out.push("Sin features en curso ni con fecha cargada por ahora.");
  out.push(`_Fuente: Notion ${DB_LABEL}. Para el detalle de una, escribí \`@Radar\` + su nombre. Para cambiar el período: \`@Radar\` + módulo + \`14 días\`._`);
  return out.join("\n");
}

// ---------- Ficha para @bot <feature> ----------
export function buildCard(f, { moduleName = null, emptyTemplate = null, modulePm = null } = {}) {
  const head = moduleName ? `**${upper(moduleName)}:** ` : "";
  const out = [`${head}[${f.title}](${f.url})`];
  out.push(`• Estado: ${f.status || "sin estado"} · ETA: ${f.eta ? dm(f.eta) : "sin ETA"}${f.initialEta && f.initialEta !== f.eta ? ` (ETA inicial: ${dm(f.initialEta)})` : ""}`);
  out.push(`• PM: ${f.owner || (modulePm ? `${modulePm} (PM del módulo)` : "sin dato en la ficha")}${f.bigRock ? " · Big rock" : ""}`);
  if (f.design) out.push(`• Figma: ${f.design}`);
  if (f.jira) out.push(`• Jira: ${f.jira}`);
  if (emptyTemplate !== null) out.push(`• Ficha: ${emptyTemplate ? "vacía (sin descripción todavía)" : "completa"}`);
  out.push(`_Fuente: Notion ${DB_LABEL}, editado el ${dm(f.lastEdited)}._`);
  return out.join("\n");
}
