// Cliente mínimo de Slack (sin dependencias). Las claves vienen SOLO de variables de entorno.
import crypto from "node:crypto";

export function verifySignature(rawBody, headers, signingSecret, nowSec = Math.floor(Date.now() / 1000)) {
  const ts = headers["x-slack-request-timestamp"];
  const sig = headers["x-slack-signature"];
  if (!ts || !sig || !signingSecret) return false;
  if (Math.abs(nowSec - Number(ts)) > 60 * 5) return false; // anti-replay
  const base = `v0:${ts}:${rawBody}`;
  const mine = "v0=" + crypto.createHmac("sha256", signingSecret).update(base).digest("hex");
  const a = Buffer.from(mine), b = Buffer.from(sig);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function call(method, token, params, asJson = true) {
  const res = await fetch(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: asJson
      ? { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=utf-8" }
      : { Authorization: `Bearer ${token}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: asJson ? JSON.stringify(params) : new URLSearchParams(params),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`Slack ${method}: ${data.error}`);
  return data;
}

export const postMessage = (token, channel, text, thread_ts) =>
  call("chat.postMessage", token, { channel, text, thread_ts, unfurl_links: false, mrkdwn: true });

export async function history(token, channel, oldestSec, limit = 200) {
  const data = await call("conversations.history", token, { channel, oldest: String(oldestSec), limit: String(limit) }, false);
  return data.messages || [];
}

// Mensajes de un hilo (para las repreguntas). Necesita history del tipo de canal (channels:history / groups:history).
export async function replies(token, channel, threadTs, limit = 30) {
  const data = await call("conversations.replies", token, { channel, ts: threadTs, limit: String(limit) }, false);
  return data.messages || [];
}

// Slack usa su propio markdown: **negrita** -> *negrita*, [texto](url) -> <url|texto>
export function toSlackMrkdwn(md) {
  return md
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, "<$2|$1>")
    .replace(/\*\*([^*]+)\*\*/g, "*$1*");
}
