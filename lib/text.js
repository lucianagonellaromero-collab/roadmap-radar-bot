// Utilidades de texto: normalización, diccionario ES/EN/PT y búsqueda con tolerancia a errores de tipeo.

const normCache = new Map();
export function norm(s = "") {
  const hit = normCache.get(s);
  if (hit !== undefined) return hit;
  const out = normRaw(s);
  if (normCache.size > 20000) normCache.clear();
  normCache.set(s, out);
  return out;
}

function normRaw(s) {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Diccionario mínimo EN/PT -> ES. Es un ejemplo: reemplazalo con el vocabulario de tu producto.
const DICT = {
  // EN
  reports: "reportes", report: "reporte", billing: "facturacion", invoices: "facturas", invoice: "factura",
  calendar: "calendario", export: "exportar", "customer portal": "portal de clientes", customers: "clientes",
  dashboards: "tableros", dashboard: "tablero", notifications: "notificaciones", settings: "configuracion",
  // PT
  relatorios: "reportes", relatorio: "reporte", faturamento: "facturacion", faturas: "facturas", fatura: "factura",
  "portal do cliente": "portal de clientes", painel: "tablero", notificacoes: "notificaciones", configuracoes: "configuracion",
};

// frases primero (más largas), después palabras sueltas. Las expresiones se arman UNA vez (antes se rearmaban en cada comparación).
const RULES = Object.keys(DICT)
  .sort((a, b) => b.length - a.length)
  .map((k) => [new RegExp(`\\b${norm(k)}\\b`, "g"), norm(DICT[k])]);
const translateCache = new Map(); // los títulos se repiten en cada búsqueda: se recuerda la traducción

export function translate(q) {
  if (translateCache.has(q)) return translateCache.get(q);
  let out = norm(q);
  for (const [re, to] of RULES) out = out.replace(re, to);
  if (translateCache.size > 20000) translateCache.clear();
  translateCache.set(q, out);
  return out;
}

export function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[m][n];
}

// Equivale a levenshtein(a, b) <= 1, pero sin armar la tabla (mucho más rápido).
function withinOne(a, b) {
  if (a === b) return true;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) return a.slice(i + 1) === b.slice(i + 1); // una letra distinta
  return la > lb ? a.slice(i + 1) === b.slice(i) : b.slice(i + 1) === a.slice(i); // una letra de más o de menos
}

// Puntaje 0..1 de qué tan bien el texto buscado coincide con un título.
// Se prueba el texto tal cual y traducido al español, y gana el mejor (así "time tracking" calza con el módulo
// "Time Tracking" y también con "control horario").
export function score(query, title) {
  const t = norm(title);
  const q2 = translate(query);
  // El título también se traduce: "ponto" (PT) y el módulo "Time Tracking" terminan ambos en "control horario".
  return Math.max(scoreOne(norm(query), t), scoreOne(q2, t), scoreOne(q2, translate(title)));
}

function scoreOne(q, t) {
  if (!q || !t) return 0;
  if (t === q) return 1;
  if (t.includes(q)) return 0.9;
  const qTokens = q.split(" ").filter((w) => w.length > 2);
  if (!qTokens.length) return 0;
  const tTokens = t.split(" ");
  const same = (qt, tt) => tt === qt || tt.startsWith(qt) || qt.startsWith(tt) || (qt.length > 4 && withinOne(qt, tt));
  let hits = 0;
  for (const qt of qTokens) if (tTokens.some((tt) => same(qt, tt))) hits++;
  const byQuery = (hits / qTokens.length) * 0.8;
  // Si el pedido es largo (ej. una pregunta entera) pero contiene todas las palabras del título, también cuenta.
  const tContent = tTokens.filter((w) => w.length > 2);
  let byTitle = 0;
  if (tContent.length >= 2 && tContent.every((tt) => qTokens.some((qt) => same(qt, tt)))) byTitle = 0.8;
  return Math.max(byQuery, byTitle);
}

export function search(query, items, getTitle = (x) => x.title, min = 0.5, limit = 3) {
  return items
    .map((it) => ({ it, s: score(query, getTitle(it)) }))
    .filter((x) => x.s >= min)
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map((x) => x.it);
}

// "time tracking 14 días" / "time tracking 14d" / "time tracking últimos 14 days" -> { query: "time tracking", days: 14 }
export function extractDays(q = "") {
  // Las alternativas largas van primero y se exige que no siga otra letra ("14 días" no debe quedar como "14 d" + "ías")
  const m = q.match(/(?:(?<![\p{L}])(?:[uú]ltimos|last)\s+)?(\d{1,3})\s*(?:d[ií]as?|days?|d)(?![\p{L}\d])/iu);
  if (!m) return { query: q, days: null };
  const days = Math.min(Math.max(Number(m[1]), 1), 180);
  return { query: q.replace(m[0], " ").replace(/\s+/g, " ").trim(), days };
}

export function fmtDate(iso) {
  if (!iso) return null;
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${Number(d)}/${Number(m)}${y === String(new Date().getFullYear()) ? "" : "/" + y.slice(2)}`;
}
