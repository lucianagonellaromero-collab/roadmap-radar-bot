# Radar: product news Slack bot

Built by Luciana Gonella.

A Slack bot for product marketing teams that keeps track of what product ships. It reads your product news channels in Slack and your features database in Notion, and tells you what launched, where the sources disagree and which feature pages are still empty. It doesn't use AI to answer: it searches by rules, so it doesn't make things up. It only reads; it never edits Notion.

The bot replies in Spanish and understands questions in Spanish, English and Portuguese, with typos.

## What it does

1. **Weekly radar (automatic).** Every Monday a Vercel cron posts a short message to `RADAR_CHANNEL` with:
   - **Shipped:** launches posted in your product news channel that week.
   - **Sources don't match** (max. 3): Slack says it shipped but Notion doesn't; dates more than 7 days apart; an ETA inside a release freeze; an overdue ETA; in Testing/Developing with no ETA and an empty page. Only features marked "Big rock" or with a marketing level are checked.
   - **Missing or empty feature pages**, with the ones people asked about first.
   `@Radar radar` brings it up on demand.
2. **Lookups.** `@Radar` + any module or feature:
   - A **module** (e.g. `@Radar reports`): what's in progress, what's coming with a date and what shipped in the last 30 days (`@Radar reports 14 days` changes the period).
   - A **feature** (e.g. `@Radar export to PDF`): status, ETA, PM, Figma and the link to its Notion page.
   - **Follow-ups in the same thread:** `@Radar and the ETA?`, `@Radar and the Figma?`, `@Radar who's the PM?`, `@Radar last 14 days`.
   - `@Radar ayuda` / `@Radar help` lists the commands.

## What it expects from your workspace

- **Slack channels** (ids go in env vars):
  - Product news: one post per launch, like ``:rocket: Nuevo lanzamiento en *Module*!`` with a `:es: <notion-link|Feature name>` line, `*Release date:* YYYY-MM-DD` and `*PM:* @someone`. Adjust `parseProductNews` in `lib/radar.js` if your format is different.
  - Releases: where release freezes are announced (`del 18 de diciembre al 5 de enero no habrá releases...`). See `parseFreeze`.
  - ETA requests: where people ask "when does X ship?". Used only as a demand signal.
- **Notion features database** with these properties (rename them in `PROPS` at the top of `lib/notion.js`): `Status`, `ETA`, `Initial ETA`, `Big rock`, `Nivel Marketing`, `Design` (Figma URL), `JIRA link`, `Owner`, and a relation to a modules database (`Mini-App`). Module pages can have a `PM` property.
- **Product vocabulary:** `DICT` in `lib/text.js` translates EN/PT words to Spanish so searches match. Replace the example words with your own product's terms.

## Setup

The order matters: Slack verifies the bot's URL with the signing secret, so create the apps and keys first, then deploy.

1. **Slack app:** api.slack.com/apps > Create New App > From manifest, paste `slack-manifest.json`. Install it in your workspace. Copy the **Bot User OAuth Token** and the **Signing Secret**.
2. **Notion:** create an internal integration (read only). Share your features database and your modules database with it. Copy the token.
3. **Vercel:** run `npx vercel` in this folder. In Settings > Environment Variables, add the variables in `.env.example`. Then `npx vercel --prod` and note the URL.
4. **Connect Slack:** in the Slack app > Event Subscriptions > Request URL = `YOUR_URL/api/slack` > subscribe to the `app_mention` bot event > Save.
5. **Channels:** invite the bot (`/invite @Radar`) to the channels it reads.
6. **Try it:** `@Radar` + a module, then a feature, then `@Radar radar`.

`node diagnostico.mjs` checks your tokens and channel access, and `node probar-radar.mjs` builds the radar locally (both read the keys from your environment).

## Environment variables

| Variable | What it is |
|---|---|
| `SLACK_BOT_TOKEN` | Slack bot token (`xoxb-...`) |
| `SLACK_SIGNING_SECRET` | Slack signing secret |
| `NOTION_TOKEN` | Notion integration token |
| `CRON_SECRET` | Random string that protects the weekly cron |
| `NOTION_DB_ID` | Your Notion features database id |
| `SLACK_CH_PRODUCT_NEWS` | Product news channel id |
| `SLACK_CH_RELEASES` | Releases / freeze channel id |
| `SLACK_CH_ETAS` | ETA requests channel id |
| `RADAR_CHANNEL` | Channel (or user, for a DM) where the weekly radar is posted |
| `FEATURES_DB_LABEL` | Optional. Database name shown in messages (default `Features`) |
| `RECENT_DAYS` | Optional. Default lookback for modules (default `30`) |

Keys only go in environment variables, never in the code.

Slack scopes: `app_mentions:read`, `chat:write`, `channels:history`, `channels:read`, `groups:history` (to read threads in private channels).

## Development

`npm test` runs the local tests with made-up data, no tokens needed.

- `api/slack.js`: mentions and follow-ups. `api/radar.js`: weekly cron.
- `lib/radar.js`: rules and message format. `lib/followup.js`: follow-ups. `lib/notion.js`, `lib/slack.js`: API clients. `lib/text.js`: search and ES/EN/PT dictionary.
