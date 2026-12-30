// Genera el Radar semanal en tu máquina (sin Vercel) y mide cuánto tarda.
// Uso: NOTION_TOKEN=... SLACK_BOT_TOKEN=... node probar-radar.mjs
import { generateRadar } from "./lib/run.js";

const t0 = Date.now();
const tick = setInterval(() => console.log(`   ...${Math.round((Date.now() - t0) / 1000)}s`), 5000);
try {
  const text = await generateRadar({ windowDays: 7 });
  clearInterval(tick);
  console.log(`✅ Radar generado en ${((Date.now() - t0) / 1000).toFixed(1)}s (Vercel corta a los 60s)\n`);
  console.log(text);
} catch (e) {
  clearInterval(tick);
  console.log(`❌ Falló a los ${((Date.now() - t0) / 1000).toFixed(1)}s: ${e.message}`);
}
