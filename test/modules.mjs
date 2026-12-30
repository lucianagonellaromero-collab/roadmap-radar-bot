// Pruebas de "@Radar <módulo o feature>": el bot debe resolver cualquier módulo y cualquier feature. Datos ficticios.
import assert from "node:assert/strict";
import { resolveQuery, buildModuleOverview } from "../lib/radar.js";
import { extractDays } from "../lib/text.js";

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log("  ok -", name); };

const F = (o) => ({ initialEta: null, bigRock: false, nivelMarketing: null, design: null, jira: null, owner: null, lastEdited: "2026-12-03T00:00:00Z", url: "https://app.notion.com/p/" + o.id, ...o });
const moduleNames = { m_rep: "Reportes", m_sync: "Sincronización", m_cal: "Calendario", m_fac: "Facturación" };
const features = [
  F({ id: "a1", title: "Vista de carga semanal / timesheets", status: "Developing", eta: "2026-12-23", miniAppId: "m_rep", bigRock: true }),
  F({ id: "a2", title: "Reporte de horas por proyecto", status: "Released", eta: "2026-11-24", miniAppId: "m_rep" }),
  F({ id: "a3", title: "Reporte de ausencias", status: "Released", eta: "2026-09-01", miniAppId: "m_rep" }),
  F({ id: "a4", title: "Filtros guardados", status: "Backlog", eta: "2027-02-10", miniAppId: "m_rep" }),
  F({ id: "b1", title: "Modo offline", status: "Backlog", eta: "2027-01-05", miniAppId: "m_sync" }),
  F({ id: "c1", title: "Configurar zona horaria de sesión", status: "Released", eta: "2026-12-02", miniAppId: "m_cal" }),
  F({ id: "d1", title: "Notas de crédito automáticas", status: "To be defined", eta: null, miniAppId: "m_fac" }),
];
const now = "2026-12-09T12:00:00Z";

console.log("Módulo vs feature");
t("un módulo (en ES, EN o PT) devuelve el resumen del módulo", () => {
  for (const q of ["reportes", "Reportes", "reports", "relatorios", "calendar", "billing", "facturacion"]) {
    assert.equal(resolveQuery(q, features, moduleNames).type, "module", q);
  }
});
t("una feature devuelve la ficha, sea cual sea", () => {
  for (const [q, title] of [["modo offline", "Modo offline"], ["vista de carga semanal", "Vista de carga semanal / timesheets"], ["notas de credito", "Notas de crédito automáticas"], ["zona horaria de sesion", "Configurar zona horaria de sesión"]]) {
    const r = resolveQuery(q, features, moduleNames);
    assert.equal(r.type, "feature", q);
    assert.equal(r.item.title, title, q);
  }
});
t("algo que no existe no inventa nada", () => {
  assert.equal(resolveQuery("zzz widgets", features, moduleNames).type, "none");
});
t("resumen del módulo: en curso, próximas con fecha y salió hace poco (30 días por defecto)", () => {
  const r = resolveQuery("reportes", features, moduleNames);
  const out = buildModuleOverview(r.name, r.items, now);
  assert.match(out, /^\*\*REPORTES\*\* · 4 features/);
  assert.match(out, /\*\*En curso\*\*\n• \[Vista de carga semanal \/ timesheets\]\(https:\/\/app\.notion\.com\/p\/a1\) · Developing · ETA 23\/12 · Big rock/);
  assert.match(out, /\*\*Próximas con fecha\*\*\n• \[Filtros guardados/);
  assert.match(out, /\*\*Salió en los últimos 30 días\*\*\n• \[Reporte de horas/);
  assert.ok(!out.includes("Reporte de ausencias")); // salió en septiembre: fuera de la ventana
});
t("período personalizable: 14 días deja afuera lo de hace 15 días; 120 días suma lo viejo", () => {
  const r = resolveQuery("reportes", features, moduleNames);
  const short = buildModuleOverview(r.name, r.items, now, 14);
  assert.match(short, /En curso/); // sigue mostrando lo en curso
  assert.ok(!short.includes("Reporte de horas")); // salió el 24/11: hace 15 días
  assert.ok(!short.includes("Salió en los últimos"));
  const long = buildModuleOverview(r.name, r.items, now, 120);
  assert.match(long, /Salió en los últimos 120 días/);
  assert.ok(long.includes("Reporte de ausencias"));
});
t("extractDays entiende 14 días / 14d / últimos 14 days y limita el rango", () => {
  assert.deepEqual(extractDays("reportes 14 días"), { query: "reportes", days: 14 });
  assert.deepEqual(extractDays("reportes 14d"), { query: "reportes", days: 14 });
  assert.deepEqual(extractDays("calendario últimos 7 days"), { query: "calendario", days: 7 });
  assert.deepEqual(extractDays("modo offline"), { query: "modo offline", days: null });
  assert.equal(extractDays("calendario 999 dias").days, 180);
});
t("módulo sin movimientos: mensaje claro", () => {
  const r = resolveQuery("facturacion", features, moduleNames);
  assert.match(buildModuleOverview(r.name, r.items, now), /Sin features en curso ni con fecha cargada/);
});

console.log(`\n${passed} pruebas OK (módulos)`);
