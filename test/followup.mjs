// Pruebas de repreguntas en el hilo: "y la ETA?", "y modo offline?", "últimos 14 días". Datos ficticios.
import assert from "node:assert/strict";
import { parseFollowup, contextFromBotText, decideFollowup, featureFacet } from "../lib/followup.js";
import { buildModuleOverview, buildCard } from "../lib/radar.js";
import { toSlackMrkdwn } from "../lib/slack.js";

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log("  ok -", name); };

const id = (n) => n.toString(16).padStart(32, "0");
const F = (o) => ({ initialEta: null, bigRock: false, nivelMarketing: null, design: null, jira: null, owner: null, lastEdited: "2026-12-03T00:00:00Z", url: "https://app.notion.com/p/" + o.id, ...o });
const moduleNames = { m_rep: "Reportes", m_sync: "Sincronización" };
const features = [
  F({ id: id(1), title: "Vista de carga semanal / timesheets", status: "Developing", eta: "2026-12-23", initialEta: "2026-12-10", miniAppId: "m_rep", bigRock: true, design: "https://figma.com/x" }),
  F({ id: id(2), title: "Modo offline", status: "Backlog", eta: "2027-01-05", miniAppId: "m_sync" }),
];

console.log("Entender la repregunta");
t("pregunta corta sin nombre: solo intención", () => {
  assert.deepEqual(parseFollowup("y la ETA?"), { days: null, intents: ["eta"], rest: "" });
  assert.deepEqual(parseFollowup("y el figma?").intents, ["figma"]);
  assert.deepEqual(parseFollowup("quién es el PM?").intents, ["pm"]);
  assert.equal(parseFollowup("y la ETA?").rest, "");
});
t("período solo: 'últimos 14 días' y '14d'", () => {
  assert.deepEqual(parseFollowup("últimos 14 días"), { days: 14, intents: [], rest: "" });
  assert.equal(parseFollowup("y en 30d?").days, 30);
});
t("un nombre nuevo se detecta aunque venga con intención", () => {
  assert.equal(parseFollowup("y modo offline?").rest, "modo offline");
  const p = parseFollowup("y cuándo sale modo offline?");
  assert.equal(p.rest, "modo offline");
  assert.deepEqual(p.intents, ["eta"]);
});

console.log("\nDe qué se venía hablando");
t("lee el módulo de una respuesta anterior del bot", () => {
  const txt = toSlackMrkdwn(buildModuleOverview("Reportes", features.filter((f) => f.miniAppId === "m_rep")));
  assert.deepEqual(contextFromBotText(txt, features, moduleNames), { kind: "module", id: "m_rep", name: "Reportes" });
});
t("lee la feature de una ficha anterior del bot", () => {
  const txt = toSlackMrkdwn(buildCard(features[1], { moduleName: "Sincronización" }));
  assert.deepEqual(contextFromBotText(txt, features, moduleNames), { kind: "feature", id: id(2) });
});
t("sin respuestas del bot no inventa contexto", () => {
  assert.equal(contextFromBotText("hola equipo", features, moduleNames), null);
});

console.log("\nQué hacer con la repregunta");
const modCtx = { kind: "module", id: "m_rep", name: "Reportes" };
const featCtx = { kind: "feature", id: id(1) };
t("sin contexto y sin nombre: pide el nombre", () => assert.equal(decideFollowup("y la ETA?", null).action, "ask"));
t("nombre nuevo: consulta normal aunque haya contexto", () => {
  const d = decideFollowup("y modo offline?", modCtx);
  assert.equal(d.action, "new");
  assert.equal(d.query, "modo offline");
});
t("período con contexto de módulo: resumen del mismo módulo", () => {
  const d = decideFollowup("14 días", modCtx);
  assert.equal(d.action, "module");
  assert.equal(d.days, 14);
});
t("pregunta corta con contexto de feature: faceta de esa feature", () => {
  const d = decideFollowup("y el figma?", featCtx);
  assert.equal(d.action, "feature");
  assert.deepEqual(d.intents, ["figma"]);
});

console.log("\nRespuestas cortas sobre una feature");
t("ETA: fecha, ETA inicial y estado", () => {
  const out = featureFacet(features[0], ["eta"], { moduleName: "Reportes" });
  assert.match(out, /^\*\*REPORTES:\*\* \[Vista de carga semanal/);
  assert.match(out, /ETA: 23\/12 \(ETA inicial: 10\/12\) · Estado: Developing/);
});
t("Figma: link si hay, aviso claro si no", () => {
  assert.match(featureFacet(features[0], ["figma"]), /Figma: https:\/\/figma\.com\/x/);
  assert.match(featureFacet(features[1], ["figma"]), /todavía no hay un Figma cargado/);
});
t("PM: usa el del módulo si la ficha no lo trae", () => {
  assert.match(featureFacet(features[1], ["pm"], { modulePm: "Ana" }), /PM: Ana \(PM del módulo\)/);
  assert.match(featureFacet(features[1], ["pm"]), /sin dato en la ficha/);
});
t("sin intención reconocida no devuelve nada (se usa la ficha completa)", () => {
  assert.equal(featureFacet(features[0], []), null);
});

console.log(`\n${passed} pruebas OK (repreguntas)`);
