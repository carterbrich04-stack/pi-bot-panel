import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Query } from "./db";

export type Role = "owner" | "mirror" | "viewer";
export type User = { id: number; email: string; name: string; role: Role; account_id: string };

const USER_COLS = "u.id, u.email, u.name, u.role, u.account_id";

// ---------- passwords ----------

export function hashPassword(password: string): string {
  if (password.length < 10) throw new Error("Password must be at least 10 characters");
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [kind, saltB64, hashB64] = stored.split("$");
  if (kind !== "scrypt" || !saltB64 || !hashB64) return false;
  const want = Buffer.from(hashB64, "base64url");
  const got = scryptSync(password, Buffer.from(saltB64, "base64url"), want.length, { N: 16384, r: 8, p: 1 });
  return timingSafeEqual(want, got);
}

// ---------- sessions (signed cookie holding only the user id) ----------

export const SESSION_COOKIE = "panel_session";
const SESSION_HOURS = 12;

function sessionSecret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET must be set (32+ characters)");
  return s;
}

function sign(payload: string): string {
  return createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
}

export function makeSession(userId: number, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ uid: userId, exp: now + SESSION_HOURS * 3600_000 })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

/** Returns the user id if the cookie is genuine and unexpired. The role is never read from the cookie. */
export function readSession(value: string | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const [payload, mac] = value.split(".");
  if (!payload || !mac) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const { uid, exp } = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (typeof uid !== "number" || typeof exp !== "number" || exp < now) return null;
    return uid;
  } catch {
    return null;
  }
}

export async function userById(q: Query, id: number): Promise<User | null> {
  const rows = await q(`select ${USER_COLS} from users u where u.id = $1 and u.disabled_at is null`, [id]);
  return (rows[0] as User) ?? null;
}

export async function login(q: Query, email: string, password: string): Promise<User | null> {
  const rows = await q(`select ${USER_COLS}, u.password_hash from users u where lower(u.email) = lower($1) and u.disabled_at is null`, [email.trim()]);
  const row = rows[0];
  // Hash anyway when the email is unknown so timing doesn't reveal which emails exist.
  const ok = verifyPassword(password, row?.password_hash ?? "scrypt$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
  if (!row || !ok) return null;
  const { password_hash: _drop, ...user } = row;
  return user as User;
}

// ---------- MCP API keys ----------

export function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export async function createApiKey(q: Query, userId: number, label: string): Promise<string> {
  const key = `pbp_${randomBytes(32).toString("base64url")}`;
  const rows = await q(`insert into api_keys (user_id, label, key_hash, key_prefix)
       select id, $2, $3, $4 from users where id = $1 and disabled_at is null for share
       returning id`, [
    userId,
    label.trim().slice(0, 60) || "MCP key",
    hashKey(key),
    key.slice(0, 10),
  ]);
  if (!rows.length) throw new Error("No such person.");
  return key;
}

/** Looks the key up by hash and returns its user with the role as stored in the database right now. */
export async function userForApiKey(q: Query, key: string | undefined): Promise<User | null> {
  if (!key || !key.startsWith("pbp_")) return null;
  const rows = await q(
    `update api_keys k set last_used_at = now()
       from users u
      where k.key_hash = $1 and k.revoked_at is null and u.id = k.user_id and u.disabled_at is null
      returning ${USER_COLS}`,
    [hashKey(key)],
  );
  return (rows[0] as User) ?? null;
}
