// Everything the web panel and the MCP tools can do, in one place, with the
// role check done here against the user row loaded from the database.
import type { Query } from "./db";
import { createApiKey, type User } from "./auth";

export class Forbidden extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Forbidden";
  }
}

export type Via = "web" | "mcp";

/** Accounts this user may read. */
export async function visibleAccounts(q: Query, user: User): Promise<string[]> {
  if (user.role === "owner") return (await q(`select id from accounts order by id`)).map((r) => r.id);
  return [user.account_id];
}

function assertCanRead(user: User, accountId: string) {
  if (user.role !== "owner" && accountId !== user.account_id) {
    throw new Forbidden(`A ${user.role} can only see its own account (${user.account_id}).`);
  }
}

function assertCanControl(user: User, accountId: string) {
  if (user.role === "viewer") throw new Forbidden("Viewers are read-only.");
  if (user.role === "mirror" && accountId !== user.account_id) {
    throw new Forbidden(`A mirror can only change its own account (${user.account_id}).`);
  }
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export async function getStatus(q: Query, user: User) {
  const ids = await visibleAccounts(q, user);
  const rows = await q(
    `select a.id, a.name, s.bet_usd, s.max_price, s.daily_loss_limit_usd, s.paused, s.updated_at,
            coalesce(t.trades_today, 0) as trades_today,
            coalesce(t.pnl_today, 0) as pnl_today,
            coalesce(t.open_now, 0) as open_now,
            t.last_trade_at
       from accounts a
       left join settings s on s.account_id = a.id
       left join lateral (
         select count(*) filter (where (opened_at at time zone 'America/New_York')::date
                                      = (now() at time zone 'America/New_York')::date) as trades_today,
                sum(pnl_usd) filter (where (opened_at at time zone 'America/New_York')::date
                                         = (now() at time zone 'America/New_York')::date) as pnl_today,
                count(*) filter (where closed_at is null) as open_now,
                max(opened_at) as last_trade_at
           from trades where account_id = a.id
       ) t on true
      where a.id = any($1::text[])
      order by a.id`,
    [ids],
  );
  return {
    as_of: new Date().toISOString(),
    your_role: user.role,
    accounts: rows.map((r) => {
      const pnl = Number(r.pnl_today);
      const limit = num(r.daily_loss_limit_usd);
      return {
        account: r.id,
        name: r.name,
        paused: r.paused ?? null,
        bet_usd: num(r.bet_usd),
        max_price: num(r.max_price),
        daily_loss_limit_usd: limit,
        trades_today: Number(r.trades_today),
        pnl_today_usd: pnl,
        loss_room_left_usd: limit === null ? null : Math.max(0, +(limit + Math.min(pnl, 0)).toFixed(2)),
        open_positions: Number(r.open_now),
        last_trade_at: r.last_trade_at ? new Date(r.last_trade_at).toISOString() : null,
      };
    }),
  };
}

export async function listTrades(q: Query, user: User, opts: { account?: string; limit?: number } = {}) {
  return queryTrades(q, user, opts, 100);
}

/** listTrades with the row cap as a parameter; only tradesCsv raises it above 100. */
async function queryTrades(q: Query, user: User, opts: { account?: string; limit?: number }, maxRows: number) {
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 20), 1), maxRows);
  let ids: string[];
  if (opts.account) {
    assertCanRead(user, opts.account);
    ids = [opts.account];
  } else {
    ids = await visibleAccounts(q, user);
  }
  const rows = await q(
    `select id, account_id, round_slug, side, strength, opened_at, entry_price, cost_usd,
            exit_price, closed_at, exit_reason, pnl_usd, source
       from trades where account_id = any($1::text[])
      order by opened_at desc limit $2`,
    [ids, limit],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    account: r.account_id,
    round: r.round_slug,
    side: r.side,
    strength: r.strength,
    opened_at: new Date(r.opened_at).toISOString(),
    entry_price: num(r.entry_price),
    cost_usd: num(r.cost_usd),
    exit_price: num(r.exit_price),
    closed_at: r.closed_at ? new Date(r.closed_at).toISOString() : null,
    exit_reason: r.exit_reason,
    pnl_usd: num(r.pnl_usd),
    source: r.source,
  }));
}

export const TRADES_CSV_COLUMNS = [
  "id", "account", "round", "side", "strength", "opened_at", "entry_price",
  "cost_usd", "exit_price", "closed_at", "exit_reason", "pnl_usd", "source",
] as const;

/** Columns that hold real numbers; they are written as-is so a spreadsheet keeps them numeric (e.g. -0.4). */
const CSV_NUMERIC = new Set<string>(["id", "entry_price", "cost_usd", "exit_price", "pnl_usd"]);

function csvCell(column: string, v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  // Text that a spreadsheet would run as a formula (=, +, -, @, tab, CR) gets a leading
  // apostrophe so it opens as plain text. Numeric columns are never touched.
  if (!CSV_NUMERIC.has(column) && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Up to 1000 of the trades this user may see, newest first, as CSV (header row included). */
export async function tradesCsv(q: Query, user: User): Promise<string> {
  const trades = await queryTrades(q, user, { limit: 1000 }, 1000);
  const lines = [TRADES_CSV_COLUMNS.join(",")];
  for (const t of trades) lines.push(TRADES_CSV_COLUMNS.map((c) => csvCell(c, t[c])).join(","));
  return lines.join("\r\n") + "\r\n";
}

async function audit(q: Query, user: User, via: Via | "system", action: string, accountId: string, detail: object) {
  await q(`insert into audit_log (user_id, via, action, account_id, detail) values ($1, $2, $3, $4, $5::jsonb)`, [
    user.id,
    via,
    action,
    accountId,
    JSON.stringify(detail),
  ]);
}

async function requireAccount(q: Query, accountId: string) {
  const rows = await q(`select 1 from settings where account_id = $1`, [accountId]);
  if (!rows.length) throw new Error(`No account called "${accountId}".`);
}

export async function setPaused(q: Query, user: User, accountId: string, paused: boolean, via: Via) {
  assertCanControl(user, accountId);
  await requireAccount(q, accountId);
  await q(`update settings set paused = $2, updated_by = $3, updated_at = now() where account_id = $1`, [
    accountId,
    paused,
    user.id,
  ]);
  await audit(q, user, via, paused ? "pause" : "resume", accountId, {});
  return { account: accountId, paused };
}

export async function setBetSize(q: Query, user: User, accountId: string, betUsd: number, via: Via) {
  assertCanControl(user, accountId);
  if (!Number.isFinite(betUsd)) throw new Error("Bet size must be a number.");
  await requireAccount(q, accountId);
  const before = await q(`select bet_usd from settings where account_id = $1`, [accountId]);
  // The database CHECK (0 < bet_usd <= 10) is the real limit; this just passes the value through.
  await q(`update settings set bet_usd = $2, updated_by = $3, updated_at = now() where account_id = $1`, [
    accountId,
    betUsd,
    user.id,
  ]);
  await audit(q, user, via, "set_bet_size", accountId, { from: num(before[0]?.bet_usd), to: betUsd });
  return { account: accountId, bet_usd: betUsd };
}

export async function recentAudit(q: Query, user: User, limit = 20) {
  const ids = await visibleAccounts(q, user);
  return q(
    `select l.at, l.via, l.action, l.account_id, l.detail, u.email
       from audit_log l left join users u on u.id = l.user_id
      where l.account_id = any($1::text[])
      order by l.at desc limit $2`,
    [ids, limit],
  );
}

/** Owner hands a person an MCP key that acts with that person's role. Shown once. */
export async function issueKeyFor(q: Query, actor: User, targetUserId: number, label: string) {
  if (actor.role !== "owner") throw new Forbidden("Only the owner can issue keys for other people.");
  const rows = await q(`select id, role, account_id from users where id = $1 and disabled_at is null`, [targetUserId]);
  if (!rows.length) throw new Error("No such person.");
  const key = await createApiKey(q, targetUserId, label);
  await q(`insert into audit_log (user_id, via, action, account_id, detail) values ($1, 'web', 'issue_key', $2, $3::jsonb)`, [
    actor.id,
    rows[0].account_id,
    JSON.stringify({ for_user: targetUserId, role: rows[0].role, label }),
  ]);
  return key;
}

/** Owner removes a person: their login, session and MCP keys all stop working. */
export async function removePerson(q: Query, actor: User, targetUserId: number) {
  if (actor.role !== "owner") throw new Forbidden("Only the owner can remove people.");
  if (targetUserId === actor.id) throw new Forbidden("You cannot remove yourself.");
  const rows = await q(
    `with removed as (
       update users set disabled_at = now() where id = $1 and disabled_at is null
       returning id, role, account_id
     ), revoked as (
       update api_keys set revoked_at = now() from removed
       where api_keys.user_id = removed.id and revoked_at is null
     )
     insert into audit_log (user_id, via, action, account_id, detail)
     select $2, 'web', 'remove_person', account_id, jsonb_build_object('for_user', id, 'role', role)
     from removed returning id`,
    [targetUserId, actor.id],
  );
  if (!rows.length) throw new Error("No such person.");
}
