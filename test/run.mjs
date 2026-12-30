// Pruebas locales sin tokens. Todos los datos son ficticios (producto, personas, ids y fechas inventados).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { parseProductNews, parseFreeze, countAsks, buildRadar, buildCard } from "../lib/radar.js";
import { search, score } from "../lib/text.js";
import { verifySignature, toSlackMrkdwn } from "../lib/slack.js";

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log("  ok -", name); };
const ts = (iso) => Date.parse(iso) / 1000;
const id = (n) => n.toString(16).padStart(32, "0");

// ---- Fixtures ficticias (texto con el formato en que lo entrega Slack, con &gt; escapado) ----
const news = [
  { ts: ts("2026-12-02T17:15:41Z"), text: `:rocket: Nuevo lanzamiento en *Tableros*!\n\n&gt; :es: <https://notion.so/${id(1)}|Comentarios en tableros>\n&gt; Poder comentar...\n\n-----\n:calendar: *Release date:* 2026-12-09\n:technologist: *PM:* <@U00000001|Ana Ejemplo>` },
  { ts: ts("2026-12-03T00:55:52Z"), text: `:rocket: Nuevo lanzamiento en *Auth*!\n\n&gt; :es: <https://notion.so/${id(7)}|Login con SSO>\n\n:calendar: *Release date:* 2026-12-02\n*PM:* <@U00000002|Bruno Ejemplo>` },
  { ts: ts("2026-12-04T18:53:11Z"), text: `:rocket: Nuevo lanzamiento en *Chat*!\n&gt; :es: <https://notion.so/${id(8)}|Mobile: filtros rápidos>\n:calendar: *Release date:* 2026-12-04\n:technologist: *PM:* *Carla Ejemplo*` },
  { ts: ts("2026-11-27T14:47:45Z"), text: `:rocket: Nuevo lanzamiento en *Reportes*!\n&gt; :es: <https://notion.so/${id(9)}|Reporte de horas por proyecto>\n:calendar: *Release date:* 2026-11-24\n*PM:* <@U00000003|Dani Ejemplo>` },
  { ts: ts("2026-11-26T23:09:43Z"), text: `:rocket: Nuevo lanzamiento en *Integraciones*!\n&gt; :es: <https://notion.so/${id(10)}|Gestión de webhooks>\n:calendar: *Release date:* 2026-11-02\n*PM:* —` },
  { ts: ts("2026-12-01T10:00:00Z"), text: "Mensaje cualquiera que no es un lanzamiento" },
];
const releases = [
  { ts: ts("2026-12-02T18:39:09Z"), text: "¡Hola a todos! Queremos avisarles que _del *18 de diciembre* al *5 de enero* no habrá releases a producción_.\nSiendo el del _*17 de diciembre* el ultimo release de 2026._" },
  { ts: ts("2026-12-02T13:01:07Z"), text: "Buen día! Ya están productivas las nuevas versiones en todos los entornos." },
];
const F = (o) => ({ initialEta: null, bigRock: false, nivelMarketing: null, design: null, jira: null, owner: null, miniAppId: null, lastEdited: "2026-12-03T21:24:21Z", url: "https://app.notion.com/p/" + o.id, ...o });
const features = [
  F({ id: id(1), title: "Comentarios en tableros", status: "Released", eta: "2026-12-02" }),
  F({ id: id(2), title: "Vista de carga semanal del equipo", status: "Developing", eta: "2026-12-23", bigRock: true, lastEdited: "2026-12-03T21:24:21Z" }),
  F({ id: id(3), title: "Creación y envío de facturas recurrentes", status: "Testing", eta: null, bigRock: true, lastEdited: "2026-10-06T15:47:48Z" }),
  F({ id: id(4), title: "Modo offline", status: "Backlog", eta: "2027-01-05", bigRock: true, nivelMarketing: "Nivel 1" }),
  F({ id: id(5), title: "MVP Portal de clientes", status: "Developing", eta: "2027-02-17", bigRock: true, design: "https://www.figma.com/design/EXAMPLE/portal-de-clientes" }),
  F({ id: id(6), title: "Exportar reportes a PDF", status: "To be defined", eta: null }),
  F({ id: id(7), title: "Login con SSO", status: "Released", eta: "2026-12-02" }),
];

console.log("Parseo de Slack");
t("product-news: extrae módulo, título, release, PM y notionId", () => {
  const p = parseProductNews(news);
  assert.equal(p.length, 5);
  assert.deepEqual([p[0].module, p[0].release, p[0].pm, p[0].notionId], ["Tableros", "2026-12-09", "Ana Ejemplo", id(1)]);
  assert.equal(p[2].pm, "Carla Ejemplo");
  assert.equal(p[4].pm, null);
});
t("freeze: 18/12 al 5/1, último release 17/12", () => {
  assert.deepEqual(parseFreeze(releases), { from: "2026-12-18", to: "2027-01-05", lastRelease: "2026-12-17", ts: ts("2026-12-02T18:39:09Z") });
});

console.log("Búsqueda (@bot <feature>)");
t("encuentra por nombre exacto, con typo y en inglés/portugués", () => {
  assert.equal(search("modo offline", features)[0].title, "Modo offline");
  assert.equal(search("modo ofline", features)[0].title, "Modo offline");
  assert.equal(search("customer portal", features)[0].title, "MVP Portal de clientes");
  assert.equal(search("portal cliente", features)[0].title, "MVP Portal de clientes");
  assert.equal(search("faturas recurrentes", features)[0].title, "Creación y envío de facturas recurrentes");
  assert.equal(search("export reports pdf", features)[0].title, "Exportar reportes a PDF");
});
t("no inventa coincidencias", () => {
  assert.equal(search("zzz widgets home", features).length, 0);
  assert.ok(score("cafe con leche", "Modo offline") < 0.5);
});
t("pedidos en #product-etas se asignan a la feature correcta", () => {
  const msgs = [
    { ts: ts("2026-12-08T12:53:44Z"), text: "<@U00000009|Bot> eta modo offline" },
    { ts: ts("2026-12-08T12:54:25Z"), text: "<@U00000009|Bot> ETA portal de clientes" },
    { ts: ts("2026-12-09T09:59:45Z"), text: "<@U00000009|Bot> Is the export reports to PDF feature live? If not, what's the ETA?" },
  ];
  const a = countAsks(msgs, features);
  assert.equal(a.get(id(4)).count, 1);
  assert.equal(a.get(id(5)).count, 1);
  assert.equal(a.get(id(6)).count, 1);
});

console.log("Radar");
const now = "2026-12-09T12:00:00Z";
const empty = new Set([id(3), id(4), id(5), id(6)]);
const asks = new Map([[id(4), { count: 1, lastTs: ts("2026-12-08T12:53:44Z") }], [id(5), { count: 1, lastTs: ts("2026-12-08T12:54:25Z") }], [id(6), { count: 1, lastTs: ts("2026-12-09T09:59:45Z") }]]);
const radar = buildRadar({ now, windowDays: 14, posts: parseProductNews(news), freeze: parseFreeze(releases), features, asks, emptyIds: empty, moduleNames: {} });
console.log("\n" + radar + "\n");

t("encabezado con la semana del lunes 7/12", () => assert.match(radar, /semana del 7\/12/));
t("Salió: formato MÓDULO directo + link + release + PM", () => {
  assert.match(radar, new RegExp(`• \\*\\*TABLEROS:\\*\\* \\[Comentarios en tableros\\]\\(https://notion\\.so/${id(1)}\\)\\. Release 9/12\\. PM: Ana Ejemplo\\.`));
  assert.match(radar, /\*\*REPORTES:\*\* \[Reporte de horas/);
});
t("umbral: Comentarios en tableros (Notion 2/12 vs Slack 9/12 = 7 días) NO es conflicto", () => {
  const conf = radar.split("⚠️")[1]?.split("🧩")[0] || "";
  assert.ok(!conf.includes("Comentarios en tableros"));
});
t("conflicto: vista de carga semanal cae dentro del freeze", () => {
  assert.match(radar, /Vista de carga semanal[\s\S]*fecha prevista el 23\/12[\s\S]*entre el 18\/12 y el 5\/1 no hay releases[\s\S]*último del año es el 17\/12/);
});
t("conflicto: facturas recurrentes en Testing sin ETA y ficha vacía", () => assert.match(radar, /facturas recurrentes[\s\S]*sin fecha prevista y con la ficha vacía/));
t("sin ficha: portal de clientes, modo offline y exportar a PDF con pedidos en #product-etas", () => {
  assert.match(radar, /Portal de clientes[^\n]*con Figma cargado, lo preguntaron en #product-etas el 8\/12/);
  assert.match(radar, /Modo offline[^\n]*Backlog, ETA 5\/1\/27, ficha vacía[^\n]*8\/12/);
  assert.match(radar, /Exportar reportes a PDF[^\n]*To be defined, sin ETA, ficha vacía[^\n]*9\/12/);
});
t("sin nombres de clientes ni ARR; máximo 3 conflictos", () => {
  assert.ok(!/ARR|\$/.test(radar));
  const nConf = (radar.split("⚠️")[1]?.split("🧩")[0].match(/^• /gm) || []).length;
  assert.ok(nConf <= 3);
});
t("Notion desactualizado: Slack dice lanzado y Notion sigue en Developing", () => {
  const mutated = features.map((f) => (f.id === id(7) ? { ...f, status: "Developing" } : f));
  const r = buildRadar({ now, windowDays: 14, posts: parseProductNews(news), freeze: null, features: mutated, asks: new Map(), emptyIds: new Set(), moduleNames: {} });
  assert.match(r, /Login con SSO[\s\S]*figura lanzado el 2\/12[\s\S]*sigue en "Developing"/);
});
t("conflicto de fechas solo si difiere más de 7 días", () => {
  const mutated = features.map((f) => (f.id === id(1) ? { ...f, eta: "2026-11-20" } : f));
  const r = buildRadar({ now, windowDays: 14, posts: parseProductNews(news), freeze: null, features: mutated, asks: new Map(), emptyIds: new Set(), moduleNames: {} });
  assert.match(r, /Slack indica release el 9\/12 y Notion tiene fecha 20\/11/);
});
t("semana vacía: mensaje limpio", () => {
  const r = buildRadar({ now, windowDays: 7, posts: [], freeze: null, features: [], asks: new Map(), emptyIds: new Set(), moduleNames: {} });
  assert.match(r, /Sin novedades relevantes/);
});

console.log("Ficha @bot");
t("tarjeta con estado, ETA, Figma y ficha", () => {
  const c = buildCard(features[4], { moduleName: "Portal de clientes", emptyTemplate: true });
  assert.match(c, /^\*\*PORTAL DE CLIENTES:\*\* \[MVP Portal de clientes\]/);
  assert.match(c, /Estado: Developing · ETA: 17\/2\/27/);
  assert.match(c, /Figma: https:\/\/www\.figma\.com/);
  assert.match(c, /Ficha: vacía/);
});

console.log("Slack");
t("firma de Slack válida / inválida / vencida", () => {
  const secret = "s3cr3t", body = '{"type":"event_callback"}', now0 = 1800000000;
  const sig = "v0=" + crypto.createHmac("sha256", secret).update(`v0:${now0}:${body}`).digest("hex");
  const h = { "x-slack-request-timestamp": String(now0), "x-slack-signature": sig };
  assert.equal(verifySignature(body, h, secret, now0 + 10), true);
  assert.equal(verifySignature(body + "x", h, secret, now0 + 10), false);
  assert.equal(verifySignature(body, h, secret, now0 + 3600), false);
  assert.equal(verifySignature(body, h, "otro", now0 + 10), false);
});
t("markdown -> mrkdwn de Slack", () => assert.equal(toSlackMrkdwn("**LIVE:** [Algo](https://x.co/a)"), "*LIVE:* <https://x.co/a|Algo>"));

console.log(`\n${passed} pruebas OK`);
