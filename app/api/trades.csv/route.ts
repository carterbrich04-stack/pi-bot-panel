import { db } from "@/lib/db";
import { currentUser } from "@/lib/session";
import { tradesCsv } from "@/lib/core";

export const dynamic = "force-dynamic";

/** Trades the signed-in user may see, as a CSV download. Needs a valid session cookie. */
export async function GET() {
  // currentUser reads and verifies the session cookie, as requireUser does, but
  // an API route answers 401 instead of redirecting to the login page.
  const user = await currentUser();
  if (!user) {
    return Response.json({ error: "Sign in to download trades." }, { status: 401, headers: { "cache-control": "no-store" } });
  }
  const csv = await tradesCsv(await db(), user);
  const day = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="trades-${day}.csv"`,
      "cache-control": "no-store",
    },
  });
}
