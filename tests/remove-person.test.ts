// Owner can remove a person; nobody else can, and the owner can't remove themselves.
import { describe, it, expect, beforeEach } from "vitest";
import { freshDb } from "./helpers";
import { createApiKey, login, userById, userForApiKey, type User } from "@/lib/auth";
import { issueKeyFor, removePerson, Forbidden } from "@/lib/core";
import type { Query } from "@/lib/db";

let q: Query;
let users: Record<"owner" | "mirror" | "viewer", User>;
beforeEach(async () => ({ q, users } = await freshDb()));

describe("removing a person", () => {
  it("after the owner removes the viewer, their MCP key, login and session stop working", async () => {
    const key = await createApiKey(q, users.viewer.id, "viewer laptop");
    const secondKey = await createApiKey(q, users.viewer.id, "viewer desktop");
    expect(await userForApiKey(q, key)).toMatchObject({ id: users.viewer.id });
    expect(await login(q, "viewer@example.com", "viewer-password-1")).not.toBeNull();

    await removePerson(q, users.owner, users.viewer.id);

    expect(await userForApiKey(q, key)).toBeNull();
    expect(await userForApiKey(q, secondKey)).toBeNull();
    expect(await login(q, "viewer@example.com", "viewer-password-1")).toBeNull();
    expect(await userById(q, users.viewer.id)).toBeNull();
    const keys = await q(`select revoked_at from api_keys where user_id = $1`, [users.viewer.id]);
    expect(keys).toHaveLength(2);
    for (const row of keys) expect(row.revoked_at).not.toBeNull();
  });

  it("writes who removed whom to the audit log", async () => {
    await removePerson(q, users.owner, users.viewer.id);
    const log = await q(`select user_id, via, account_id, detail from audit_log where action = 'remove_person'`);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ user_id: users.owner.id, via: "web", account_id: "main" });
    expect(log[0].detail).toMatchObject({ for_user: users.viewer.id, role: "viewer" });
  });

  it("a mirror or viewer cannot remove anyone", async () => {
    await expect(removePerson(q, users.mirror, users.viewer.id)).rejects.toBeInstanceOf(Forbidden);
    await expect(removePerson(q, users.viewer, users.mirror.id)).rejects.toBeInstanceOf(Forbidden);
    expect(await userById(q, users.viewer.id)).not.toBeNull();
    expect(await userById(q, users.mirror.id)).not.toBeNull();
  });

  it("the owner cannot remove themselves", async () => {
    await expect(removePerson(q, users.owner, users.owner.id)).rejects.toBeInstanceOf(Forbidden);
    expect(await userById(q, users.owner.id)).not.toBeNull();
  });

  it("an unknown or already removed person gives a clear error", async () => {
    await expect(removePerson(q, users.owner, 9999)).rejects.toThrow(/No such person/);
    await removePerson(q, users.owner, users.viewer.id);
    await expect(removePerson(q, users.owner, users.viewer.id)).rejects.toThrow(/No such person/);
  });

  it("a removed person cannot be issued a new key", async () => {
    await removePerson(q, users.owner, users.viewer.id);
    await expect(issueKeyFor(q, users.owner, users.viewer.id, "x")).rejects.toThrow(/No such person/);
    await expect(createApiKey(q, users.viewer.id, "personal key")).rejects.toThrow(/No such person/);
  });

  it("keeps access intact if the removal cannot be recorded", async () => {
    const key = await createApiKey(q, users.viewer.id, "viewer laptop");
    await q(`alter table audit_log add check (action <> 'remove_person')`);
    await expect(removePerson(q, users.owner, users.viewer.id)).rejects.toThrow();
    expect(await userById(q, users.viewer.id)).not.toBeNull();
    expect(await userForApiKey(q, key)).not.toBeNull();
  });
});
