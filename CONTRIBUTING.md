# Contributing

Each change goes in its own branch and pull request, and a teammate reviews it before it's merged. Nobody merges their own pull request.

1. Pick an open issue, or open one describing the change.
2. Make a branch named after it, for example `trades-csv`.
3. **Write the test first.** Put it in `tests/`, run `npm test`, and confirm it fails for the right reason.
4. Make the change, then run `npm test` and `npx next build` until both pass.
5. Open a pull request that says what changed and includes the failing and then passing test output. Link the issue (`closes #5`).
6. Ask a teammate to review: Files changed → Review changes → Approve. The reviewer merges.

## Rules

- **The trade rule lives in the database** (`db/schema.ts` triggers and CHECK limits). Don't weaken it or move it into app code.
- **Role checks go in `lib/core.ts`.** Never take a role from a form or from an AI tool's input.
- **Never commit secrets.** `.env*` is ignored. Secrets live only in Vercel's environment variables.
- **Coding agents** (Claude Code and others) follow these same steps. Read `CLAUDE.md` first.

## Running it locally

```bash
npm install
npm test          # in-memory Postgres with the real schema; no network needed
```

To run the app itself you need a `DATABASE_URL`, `SESSION_SECRET` and `SETUP_TOKEN`; see `.env.example`.
