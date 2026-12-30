// Cron semanal de Vercel (lunes). Arma el Radar y lo publica en RADAR_CHANNEL .
import { postMessage, toSlackMrkdwn } from "../lib/slack.js";
import { generateRadar, env } from "../lib/run.js";

export const config = { maxDuration: 300 };

export default async function handler(req, res) {
  if (!process.env.CRON_SECRET || req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ error: "unauthorized" });
  }
  try {
    const { slackToken, radarChannel } = env();
    const text = await generateRadar({ windowDays: 7 });
    await postMessage(slackToken, radarChannel, toSlackMrkdwn(text));
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("radar", err);
    return res.status(500).json({ ok: false, error: String(err.message || err) });
  }
}
