import { redirect } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { addUserAction, issueKeyAction, removePersonAction } from "../actions";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function UsersPage() {
  const user = await requireUser();
  if (user.role !== "owner") redirect("/");
  const q = await db();
  const [people, accounts] = await Promise.all([
    q(`select id, email, name, role, account_id, created_at from users where disabled_at is null order by id`),
    q(`select id, name from accounts order by id`),
  ]);
  return (
    <>
      <h1>People</h1>
      <p className="sub">Owner: sees and controls every account. Mirror: sees and controls only its own account. Viewer: read-only, own account.</p>
      <table>
        <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Account</th><th>Added</th><th>MCP key for this person</th><th></th></tr></thead>
        <tbody>
          {people.map((p) => (
            <tr key={p.id}><td>{p.name}</td><td>{p.email}</td><td>{p.role}</td><td>{p.account_id}</td><td>{new Date(p.created_at).toLocaleDateString()}</td>
              <td>
                <ActionForm action={issueKeyAction} className="inline">
                  <input type="hidden" name="user_id" value={p.id} />
                  <input name="label" placeholder="label" style={{ width: 120 }} />
                  <button className="ghost">Issue key</button>
                </ActionForm>
              </td>
              <td>
                {p.id !== user.id && (
                  <ActionForm action={removePersonAction}>
                    <input type="hidden" name="user_id" value={p.id} />
                    <button className="danger">Remove</button>
                  </ActionForm>
                )}
              </td></tr>
          ))}
        </tbody>
      </table>
      <h2>Add a person</h2>
      <section className="card">
        <ActionForm action={addUserAction} className="stack">
          <label>Name<input name="name" required /></label>
          <label>Email<input name="email" type="email" required /></label>
          <label>Role
            <select name="role" defaultValue="viewer">
              <option value="viewer">viewer</option><option value="mirror">mirror</option><option value="owner">owner</option>
            </select>
          </label>
          <label>Account
            <select name="account">{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          </label>
          <label>Starting password (10+ characters; they type it, you don&apos;t send it)<input name="password" type="password" minLength={10} required /></label>
          <button>Add</button>
        </ActionForm>
      </section>
    </>
  );
}
