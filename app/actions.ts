"use server";
import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, ruleMessage } from "@/lib/db";
import { createApiKey, login, makeSession, SESSION_COOKIE } from "@/lib/auth";
import { Forbidden, issueKeyFor, removePerson, setBetSize, setPaused } from "@/lib/core";
import { addUser, initialSetup, userCount } from "@/lib/setup";
import { requireUser } from "@/lib/session";

export type FormState = { error?: string; ok?: string; secret?: string } | null;

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");

function friendly(e: unknown): FormState {
  if (e instanceof Forbidden) return { error: `Refused: ${e.message}` };
  const rule = ruleMessage(e);
  if (rule) return { error: `Refused by the database: ${rule}` };
  console.error(e);
  return { error: (e as Error).message || "Something went wrong." };
}

async function startSession(userId: number) {
  (await cookies()).set(SESSION_COOKIE, makeSession(userId), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 12 * 3600,
  });
}

export async function loginAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const q = await db();
  const user = await login(q, str(fd, "email"), str(fd, "password"));
  if (!user) {
    await q(`insert into audit_log (via, action, detail) values ('web', 'login_failed', $1::jsonb)`, [
      JSON.stringify({ email: str(fd, "email").slice(0, 80) }),
    ]);
    return { error: "Wrong email or password." };
  }
  await startSession(user.id);
  redirect("/");
}

export async function logoutAction() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}

export async function setupAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const expected = process.env.SETUP_TOKEN ?? "";
  const given = str(fd, "setup_token");
  const ok =
    expected.length >= 16 &&
    given.length === expected.length &&
    timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  if (!ok) return { error: "Setup token is wrong (it is the SETUP_TOKEN value in Vercel)." };
  const q = await db();
  if ((await userCount(q)) > 0) return { error: "Setup has already been done. Sign in instead." };
  if (str(fd, "password") !== str(fd, "password2")) return { error: "The two passwords don't match." };
  let id: number;
  try {
    id = await initialSetup(
      q,
      { email: str(fd, "email"), name: str(fd, "name"), password: str(fd, "password") },
      fd.get("demo") === "on",
    );
  } catch (e) {
    return friendly(e);
  }
  await startSession(id);
  redirect("/");
}

export async function pauseAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  try {
    const paused = str(fd, "paused") === "true";
    await setPaused(await db(), user, str(fd, "account"), paused, "web");
    revalidatePath("/");
    return { ok: paused ? "Paused." : "Resumed." };
  } catch (e) {
    return friendly(e);
  }
}

export async function betAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  try {
    const bet = Number(str(fd, "bet_usd"));
    await setBetSize(await db(), user, str(fd, "account"), bet, "web");
    revalidatePath("/");
    return { ok: `Bet size is now $${bet.toFixed(2)}.` };
  } catch (e) {
    return friendly(e);
  }
}

export async function createKeyAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const key = await createApiKey(await db(), user.id, str(fd, "label"));
  revalidatePath("/keys");
  return { secret: key };
}

export async function revokeKeyAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const rows = await (await db())(
    `update api_keys set revoked_at = now() where id = $1 and user_id = $2 and revoked_at is null returning id`,
    [Number(str(fd, "id")), user.id],
  );
  revalidatePath("/keys");
  return rows.length ? { ok: "Key revoked." } : { error: "No such key." };
}

export async function addUserAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  if (user.role !== "owner") return { error: "Refused: only the owner can add people." };
  try {
    await addUser(await db(), {
      email: str(fd, "email"),
      name: str(fd, "name"),
      role: str(fd, "role"),
      account_id: str(fd, "account"),
      password: str(fd, "password"),
    });
    revalidatePath("/users");
    return { ok: "Added. Give them their password in person; they can make their own MCP key." };
  } catch (e) {
    const msg = (e as Error).message ?? "";
    if (/unique/i.test(msg)) return { error: "That email already has a login." };
    return friendly(e);
  }
}

export async function issueKeyAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  try {
    const key = await issueKeyFor(await db(), user, Number(str(fd, "user_id")), str(fd, "label") || "issued by owner");
    revalidatePath("/users");
    return { secret: key };
  } catch (e) {
    return friendly(e);
  }
}

export async function removePersonAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  try {
    await removePerson(await db(), user, Number(str(fd, "user_id")));
    revalidatePath("/users");
    return { ok: "Removed." };
  } catch (e) {
    return friendly(e);
  }
}
