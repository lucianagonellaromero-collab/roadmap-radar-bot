// Lectura de la base de features desde la API de Notion (solo lectura) con caché de 10 minutos.
// Requiere una integración de Notion con acceso a la base. Token SOLO en variable de entorno.

const BASE = "https://api.notion.com/v1";
const VERSION = "2022-06-28";
const TTL_MS = 10 * 60 * 1000;

// Máximo 3 pedidos simultáneos a Notion (su límite es ~3/seg): evita ráfagas de 429 que traban todo.
const MAX_CONCURRENT = 3;
let active = 0;
const waiting = [];
async function slot(fn) {
  if (active >= MAX_CONCURRENT) await new Promise((r) => waiting.push(r));
  else active++;
  try { return await fn(); }
  finally { const next = waiting.shift(); if (next) next(); else active--; }
}

let cache = { at: 0, items: [] };
const moduleCache = new Map();

async function nreq(token, path, { method = "POST", body } = {}, attempt = 0) {
  const res = await slot(() => fetch(BASE + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Notion-Version": VERSION, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  }));
  if (res.status === 429 && attempt < 3) { // Notion limita ~3 pedidos/seg: esperar y reintentar
    const wait = Number(res.headers.get("retry-after") || 1) * 1000;
    await new Promise((r) => setTimeout(r, wait));
    return nreq(token, path, { method, body }, attempt + 1);
  }
  if (!res.ok) throw new Error(`Notion ${method} ${path}: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

const plain = (rt = []) => rt.map((t) => t.plain_text).join("");
const stripId = (id) => id.replace(/-/g, "");

// Nombres de las propiedades de tu base de Notion. Cambialos para que coincidan con los de tu base.
export const PROPS = {
  status: "Status",
  eta: "ETA",
  initialEta: "Initial ETA",
  bigRock: "Big rock",
  marketingLevel: "Nivel Marketing",
  design: "Design",
  jira: "JIRA link",
  owner: "Owner",
  module: "Mini-App", // relación con la base de módulos
  modulePm: "PM", // fórmula/texto con el PM, en la página del módulo
};

export function normalizePage(p) {
  const props = p.properties || {};
  const titleProp = Object.values(props).find((v) => v.type === "title");
  const sel = (x) => x?.status?.name || x?.select?.name || null;
  return {
    id: stripId(p.id),
    title: plain(titleProp?.title) || "(sin título)",
    url: p.url,
    status: sel(props[PROPS.status]),
    eta: props[PROPS.eta]?.date?.start || null,
    initialEta: props[PROPS.initialEta]?.date?.start || null,
    bigRock: props[PROPS.bigRock]?.checkbox === true || sel(props[PROPS.bigRock]) === "Yes",
    nivelMarketing: sel(props[PROPS.marketingLevel]),
    design: props[PROPS.design]?.url || null,
    jira: props[PROPS.jira]?.url || null,
    owner: props[PROPS.owner]?.formula?.string || props[PROPS.owner]?.rich_text?.[0]?.plain_text || null,
    miniAppId: props[PROPS.module]?.relation?.[0]?.id ? stripId(props[PROPS.module].relation[0].id) : null,
    lastEdited: p.last_edited_time,
  };
}

// Solo se piden las propiedades que el bot usa: la base tiene muchos rollups y fórmulas pesadas que no hacen falta
// y hacen la lectura de miles de páginas mucho más lenta. Si algo falla, se lee todo como antes.
const NEEDED = [PROPS.status, PROPS.eta, PROPS.initialEta, PROPS.bigRock, PROPS.marketingLevel, PROPS.design, PROPS.jira, PROPS.owner, PROPS.module];
let propQuery; // "?filter_properties=..." (se calcula una vez)
async function filterQuery(token, dbId) {
  if (propQuery !== undefined) return propQuery;
  try {
    const db = await nreq(token, `/databases/${dbId}`, { method: "GET" });
    const ids = Object.values(db.properties).filter((p) => p.type === "title" || NEEDED.includes(p.name)).map((p) => p.id);
    propQuery = ids.length ? "?" + ids.map((id) => `filter_properties=${encodeURIComponent(id)}`).join("&") : "";
  } catch { propQuery = ""; }
  return propQuery;
}

async function queryAll(token, dbId, qs) {
  const items = [];
  let cursor;
  do {
    const data = await nreq(token, `/databases/${dbId}/query${qs}`, { body: { page_size: 100, start_cursor: cursor } });
    items.push(...data.results.map(normalizePage));
    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor);
  return items;
}

export async function loadFeatures(token, dbId, { force = false } = {}) {
  if (!force && Date.now() - cache.at < TTL_MS && cache.items.length) return cache.items;
  const qs = await filterQuery(token, dbId);
  let items;
  try { items = await queryAll(token, dbId, qs); }
  catch (e) {
    if (!qs) throw e;
    console.error("filter_properties falló, se lee sin filtro:", e.message);
    propQuery = "";
    items = await queryAll(token, dbId, "");
  }
  cache = { at: Date.now(), items };
  return items;
}

// Nombre del módulo = título de la página relacionada en la propiedad de módulo (PROPS.module).
// La página del módulo también puede traer el PM del módulo (PROPS.modulePm).
export async function moduleName(token, miniAppId) {
  if (!miniAppId) return null;
  if (moduleCache.has(miniAppId)) return moduleCache.get(miniAppId).name;
  try {
    const page = await nreq(token, `/pages/${miniAppId}`, { method: "GET" });
    const t = Object.values(page.properties).find((v) => v.type === "title");
    const pmProp = page.properties[PROPS.modulePm];
    const pm = pmProp?.formula?.string || pmProp?.rich_text?.[0]?.plain_text || null;
    const entry = { name: plain(t?.title) || null, pm };
    moduleCache.set(miniAppId, entry);
    return entry.name;
  } catch {
    return null;
  }
}

// PM del módulo (solo disponible después de resolver el nombre del módulo).
export const modulePm = (miniAppId) => moduleCache.get(miniAppId)?.pm || null;

// Nombres de TODOS los módulos usados en la base, resueltos de a 3 por el límite de Notion. Se cachean.
export async function loadModuleNames(token, features) {
  const ids = [...new Set(features.map((f) => f.miniAppId).filter(Boolean))];
  const out = {};
  for (let i = 0; i < ids.length; i += 3) {
    await Promise.all(ids.slice(i, i + 3).map(async (id) => { out[id] = await moduleName(token, id); }));
  }
  return out;
}

// ¿La ficha sigue con el template vacío ("Escribir brevemente...") o en blanco?
export async function isEmptyTemplate(token, pageId) {
  const data = await nreq(token, `/blocks/${pageId}/children?page_size=50`, { method: "GET" });
  const texts = data.results.map((b) => plain(b[b.type]?.rich_text)).join(" ").toLowerCase();
  if (!data.results.length) return true;
  return texts.includes("escribir brevemente") || texts.includes("briefly describe");
}
