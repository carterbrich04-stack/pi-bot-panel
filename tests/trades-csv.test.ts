import { describe, it, expect, beforeEach } from "vitest";
import { freshDb, insertTrade } from "./helpers";
import { tradesCsv } from "@/lib/core";
import type { Query } from "@/lib/db";
import type { User } from "@/lib/auth";

const HEADER =
  "id,account,round,side,strength,opened_at,entry_price,cost_usd,exit_price,closed_at,exit_reason,pnl_usd,source";

let q: Query;
let users: Record<"owner" | "mirror" | "viewer", User>;
beforeEach(async () => {
  ({ q, users } = await freshDb());
  await insertTrade(q, "main", 5, { pnl: 1.2 });
  await insertTrade(q, "mirror", 1.5, { pnl: -0.4 });
});

/** Data rows only, split into cells (no quoted commas in these fixtures). */
const rows = (csv: string) =>
  csv
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.split(","));

describe("trades CSV", () => {
  it("starts with the header row", async () => {
    const csv = await tradesCsv(q, users.owner);
    expect(csv.split(/\r?\n/)[0]).toBe(HEADER);
  });

  it("owner's CSV has trades from both accounts", async () => {
    const accounts = rows(await tradesCsv(q, users.owner)).map((r) => r[1]);
    expect(accounts).toHaveLength(2);
    expect(new Set(accounts)).toEqual(new Set(["main", "mirror"]));
  });

  it("mirror's CSV contains no main rows", async () => {
    const data = rows(await tradesCsv(q, users.mirror));
    expect(data.length).toBe(1);
    expect(data.every((r) => r[1] === "mirror")).toBe(true);
    expect(data.some((r) => r[1] === "main")).toBe(false);
  });

  it("viewer's CSV contains only its assigned account", async () => {
    const data = rows(await tradesCsv(q, users.viewer));
    expect(data.map((r) => r[1])).toEqual(["main"]);
  });

  it("allows more than the usual 100-row cap", async () => {
    for (let i = 0; i < 120; i++) await insertTrade(q, "mirror", 1);
    expect(rows(await tradesCsv(q, users.owner))).toHaveLength(122);
  });

  it("keeps formula-like text as plain text", async () => {
    await q(
      `update trades set exit_reason = '=HYPERLINK("http://evil.example")', round_slug = '+SUM(A1)',
                         strength = '@cmd', exit_price = 0.5, closed_at = now()
        where account_id = 'main'`,
    );
    const csv = await tradesCsv(q, users.owner);
    const main = csv.split(/\r?\n/).find((l) => l.split(",")[1] === "main")!;
    expect(main).toContain(`"'=HYPERLINK(""http://evil.example"")"`);
    expect(main).toContain(",'+SUM(A1),");
    expect(main).toContain(",'@cmd,");
    // No cell in the file starts with a formula character.
    const cells = csv.trim().split(/\r?\n/).flatMap((l) => l.split(",")).map((c) => c.replace(/^"/, ""));
    expect(cells.filter((c) => /^[=+@]/.test(c))).toEqual([]);
  });

  it("keeps real numbers numeric, including negative P&L", async () => {
    const mirror = rows(await tradesCsv(q, users.mirror))[0];
    const col = (name: string) => mirror[HEADER.split(",").indexOf(name)];
    expect(col("pnl_usd")).toBe("-0.4");
    expect(col("cost_usd")).toBe("1.5");
    expect(Number(col("pnl_usd"))).toBe(-0.4);
  });
});
