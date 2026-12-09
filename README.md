# pi-bot-panel

Web control panel and remote MCP server for the Raspberry Pi Polymarket signal bot.

**Live:** https://pi-bot-panel.vercel.app · **Health:** [/api/health](https://pi-bot-panel.vercel.app/api/health) · **How to contribute:** [CONTRIBUTING.md](CONTRIBUTING.md)

- **Panel** (`/`): status per account, recent trades, recent changes. Every page with records needs a login.
- **MCP server** (`/api/mcp`): lets an AI assistant check status and, if your role allows, pause trading or change the bet size.
- **Health check** (`/api/health`): public, shows only whether the app and database are up.

## The rule that must never break

> No account ever risks more than its own bet size per trade or its daily loss limit.

It is enforced inside Postgres, not in the app, so no path (panel, MCP, a direct SQL session) can get around it:

| Check | Where |
|---|---|
| Trade cost ≤ that account's bet size | trigger `trades_enforce_rule` |
| No new trade once that New York day's net loss ≥ the account's daily limit | trigger `trades_enforce_rule` |
| No trade on a paused account | trigger `trades_enforce_rule` |
| Size/account/time of a trade can't be edited afterwards | trigger `trades_freeze_terms` |
| Bet size between $0 and $10, loss limit ≤ $100 | `CHECK` constraints on `settings` |

`tests/rule.test.ts` tries to break each one on purpose.

## Roles

| Role | Sees | Can change |
|---|---|---|
| owner | every account | pause/resume and bet size on any account; add and remove people |
| mirror | its own account | pause/resume and bet size on its own account |
| viewer | its own account | nothing |

The MCP server never trusts what the assistant says about who it is. The bearer key is looked up by its SHA-256 hash, and the user's role is read from the database on every tool call. Revoking a key takes effect on the next request.

## MCP tools

| Tool | Who |
|---|---|
| `get_status` | anyone (scoped to what they can see) |
| `list_trades` | anyone (scoped) |
| `pause_trading` | owner; mirror on own account |
| `set_bet_size` | owner; mirror on own account; capped at $10 by the database |

Connect with a key from the **MCP keys** page:

```json
{
  "mcpServers": {
    "pi-bot-panel": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://<your-app>.vercel.app/api/mcp",
               "--header", "Authorization: Bearer ${PI_PANEL_KEY}"],
      "env": { "PI_PANEL_KEY": "<your key>" }
    }
  }
}
```

## Setup

1. Deploy on Vercel and add a Neon Postgres database from the Vercel Marketplace (it sets `DATABASE_URL`).
2. Set `SESSION_SECRET` (32+ random characters) and `SETUP_TOKEN` (16+ random characters).
3. Open `/setup`, enter the setup token, and create the owner login. The schema is created automatically on first request.

## Develop

```bash
npm install
npm test        # runs against an in-memory Postgres (PGlite) with the real schema
npm run build
```

## Uptime alert

`.github/workflows/uptime.yml` checks `/api/health` every 15 minutes. After two failed tries it opens an issue assigned to the owner, and GitHub emails it. To test it, run the workflow by hand with **simulate_outage** ticked.

## Not yet

- The Pi doesn't read these settings or send its trades here yet. Until it does, pausing here records the decision but does not stop the Pi.
