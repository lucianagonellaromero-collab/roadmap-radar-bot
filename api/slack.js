// Endpoint que recibe los avisos de Slack (@menciones). Verifica la firma de cada pedido.
import { waitUntil } from "@vercel/functions";
import { verifySignature, postMessage, replies, toSlackMrkdwn } from "../lib/slack.js";
import { generateRadar, lookupFeature, lookupFollowup, HELP, env } from "../lib/run.js";

export const config = { maxDuration: 300 };

// Respaldo: de qué se habló en cada hilo (por si Slack no deja leer el hilo). Se pierde si la función se reinicia.
const threadMemory = new Map();
const remember = (key, ctx) => {
  if (!ctx) return;
  threadMemory.set(key, ctx);
  if (threadMemory.size > 200) threadMemory.delete(threadMemory.keys().next().value);
};

async function readRaw(req) {
  const chunks = [];
  for await (const ch of req) chunks.push(ch);
  return Buffer.concat(chunks).toString("utf8");
}

async function handleMention(event) {
  const { slackToken } = env();
  const inThread = Boolean(event.thread_ts) && event.thread_ts !== event.ts;
  const thread = event.thread_ts || event.ts;
  const key = `${event.channel}:${thread}`;
  const query = (event.text || "").replace(/<@[A-Z0-9]+(\|[^>]+)?>/g, " ").replace(/\s+/g, " ").trim();
  try {
    let reply;
    if (!query || /^(ayuda|help|ajuda)$/i.test(query)) reply = HELP;
    else if (/^(radar|novedades|resumen)$/i.test(query)) reply = await generateRadar({ windowDays: 7 });
    else if (inThread) {
      // Repregunta: se lee lo que el bot ya contestó en el hilo para saber de qué módulo/feature se venía hablando
      let botTexts = [];
      try { botTexts = (await replies(slackToken, event.channel, thread)).filter((m) => m.bot_id).map((m) => m.text || ""); }
      catch (e) { console.error("replies", e.message); } // sin permiso de lectura del hilo: se usa la memoria
      const r = await lookupFollowup(query, botTexts, threadMemory.get(key) || null);
      reply = r.text;
      remember(key, r.ctx);
    } else {
      const r = await lookupFeature(query);
      reply = r.text;
      remember(key, r.ctx);
    }
    await postMessage(slackToken, event.channel, toSlackMrkdwn(reply), thread);
  } catch (err) {
    console.error("handleMention", err);
    await postMessage(slackToken, event.channel, "Uy, no pude leer la información en este momento. Probá de nuevo en un rato.", thread).catch(() => {});
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const raw = await readRaw(req);
  if (!verifySignature(raw, req.headers, process.env.SLACK_SIGNING_SECRET)) return res.status(401).end();
  const body = JSON.parse(raw);
  if (body.type === "url_verification") return res.status(200).json({ challenge: body.challenge });
  if (req.headers["x-slack-retry-num"]) return res.status(200).end(); // Slack reintenta si tardamos: ignorar
  const ev = body.event;
  if (ev?.type === "app_mention" && !ev.bot_id) waitUntil(handleMention(ev));
  return res.status(200).end();
}
