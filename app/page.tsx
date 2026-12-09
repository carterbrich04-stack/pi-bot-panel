import { ActionForm } from "@/components/ActionForm";
import { betAction, pauseAction } from "./actions";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { getStatus, listTrades, recentAudit } from "@/lib/core";

export const dynamic = "force-dynamic";

const usd = (n: number | null) => (n === null ? "—" : `${n < 0 ? "−" : ""}$${Math.abs(n).toFixed(2)}`);
const cents = (n: number | null) => (n === null ? "—" : `${Math.round(n * 100)}¢`);
const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-US", { timeZone: "America/Denver", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—";

export default async function StatusPage() {
  const user = await requireUser();
  const q = await db();
  const [status, trades, log] = await Promise.all([getStatus(q, user), listTrades(q, user, { limit: 25 }), recentAudit(q, user, 10)]);
  const canControl = (acct: string) => user.role === "owner" || (user.role === "mirror" && acct === user.account_id);

  return (
    <>
      <h1>Status</h1>
      <p className="sub">Signed in as {user.role}. Times are Mountain. Today means the bot&apos;s New York trading day.</p>

      <div className="grid">
        {status.accounts.map((a) => (
          <section className="card" key={a.account}>
            <h3>
              {a.name} <span className={`pill ${a.paused ? "paused" : ""}`}>{a.paused ? "paused" : "active"}</span>
            </h3>
            <p className="muted">Bet {usd(a.bet_usd)} · cap {cents(a.max_price)} · loss limit {usd(a.daily_loss_limit_usd)}</p>
            <div className="stats">
              <div className="stat"><span>P&amp;L today</span><b className={a.pnl_today_usd >= 0 ? "pos" : "neg"}>{usd(a.pnl_today_usd)}</b></div>
              <div className="stat"><span>Trades today</span><b>{a.trades_today}</b></div>
              <div className="stat"><span>Loss room left</span><b>{usd(a.loss_room_left_usd)}</b></div>
            </div>
            <p className="muted">Last trade {when(a.last_trade_at)} · {a.open_positions} open</p>
            {canControl(a.account) && (
              <>
                <ActionForm action={pauseAction} className="inline">
                  <input type="hidden" name="account" value={a.account} />
                  <input type="hidden" name="paused" value={a.paused ? "false" : "true"} />
                  <button className={a.paused ? "" : "danger"}>{a.paused ? "Resume trading" : "Pause trading"}</button>
                </ActionForm>
                <ActionForm action={betAction} className="inline">
                  <input type="hidden" name="account" value={a.account} />
                  <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    Bet $ <input name="bet_usd" type="number" step="0.01" defaultValue={a.bet_usd ?? undefined} />
                  </label>
                  <button className="ghost">Save</button>
                </ActionForm>
              </>
            )}
          </section>
        ))}
      </div>

      <h2>Recent trades</h2>
      <p className="muted"><a href="/api/trades.csv" download>Download CSV</a></p>
      <table>
        <thead>
          <tr><th>Opened</th><th>Account</th><th>Side</th><th>Entry</th><th>Cost</th><th>Exit</th><th>Why</th><th>P&amp;L</th><th></th></tr>
        </thead>
        <tbody>
          {trades.map((t) => (
            <tr key={t.id}>
              <td>{when(t.opened_at)}</td>
              <td>{t.account}</td>
              <td>{t.side}</td>
              <td>{cents(t.entry_price)}</td>
              <td>{usd(t.cost_usd)}</td>
              <td>{cents(t.exit_price)}</td>
              <td>{t.exit_reason ?? "open"}</td>
              <td className={(t.pnl_usd ?? 0) >= 0 ? "pos" : "neg"}>{usd(t.pnl_usd)}</td>
              <td className="muted">{t.source === "demo" ? "demo" : ""}</td>
            </tr>
          ))}
          {!trades.length && <tr><td colSpan={9} className="muted">No trades yet.</td></tr>}
        </tbody>
      </table>

      <h2>Recent changes</h2>
      <table>
        <thead><tr><th>When</th><th>Who</th><th>Via</th><th>What</th><th>Account</th></tr></thead>
        <tbody>
          {log.map((l, i) => (
            <tr key={i}>
              <td>{when(new Date(l.at).toISOString())}</td>
              <td>{l.email ?? "—"}</td>
              <td>{l.via}</td>
              <td>{l.action}{l.detail?.to !== undefined ? ` → $${Number(l.detail.to).toFixed(2)}` : ""}</td>
              <td>{l.account_id}</td>
            </tr>
          ))}
          {!log.length && <tr><td colSpan={5} className="muted">No changes yet.</td></tr>}
        </tbody>
      </table>
    </>
  );
}
