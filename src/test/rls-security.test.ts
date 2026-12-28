import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { LIST_TABLES } from "@/lib/types";

const migrationPath = resolve(process.cwd(), "supabase/migrations/20261228193000_clientrank_schema.sql");
const sql = readFileSync(migrationPath, "utf8");

describe("RLS migration policy guarantees", () => {
  it("enables RLS on workspaces, members, and every workspace-scoped table", () => {
    expect(sql).toMatch(/alter table public\.workspaces enable row level security;/i);
    expect(sql).toMatch(/alter table public\.members enable row level security;/i);
    for (const table of LIST_TABLES) {
      expect(sql).toContain(`'${table}'`);
    }
    expect(sql).toMatch(/execute format\('alter table public\.%I enable row level security', t\);/i);
    expect(sql).toMatch(/execute format\('revoke all on public\.%I from anon', t\);/i);
    expect(sql).toMatch(/revoke all on public\.workspaces, public\.members from anon;/i);
  });

  it("scopes read, insert, update (USING + WITH CHECK), and delete to workspace membership", () => {
    expect(sql).toMatch(/for select to authenticated using \(\(select public\.is_workspace_member\(workspace_id\)\)\)/i);
    expect(sql).toMatch(/for insert to authenticated with check \(\(select public\.is_workspace_member\(workspace_id\)\)\)/i);
    expect(sql).toMatch(
      /for update to authenticated using \(\(select public\.is_workspace_member\(workspace_id\)\)\) with check \(\(select public\.is_workspace_member\(workspace_id\)\)\)/i,
    );
    expect(sql).toMatch(/for delete to authenticated using \(\(select public\.is_workspace_member\(workspace_id\)\)\)/i);
  });

  it("guards member role/workspace escalation with a trigger", () => {
    expect(sql).toMatch(/create trigger members_guard before update on public\.members/i);
    expect(sql).toMatch(/new\.role is distinct from old\.role/i);
    expect(sql).toMatch(/new\.workspace_id is distinct from old\.workspace_id/i);
  });

  it("restricts get_public_invoice to one sent/paid invoice with no private fields", () => {
    const fnMatch = sql.match(/create or replace function public\.get_public_invoice[\s\S]*?\$\$;/i);
    expect(fnMatch).not.toBeNull();
    const fn = fnMatch![0];

    expect(fn).toMatch(/set search_path = ''/i);
    expect(fn).toMatch(/where i\.public_token = p_token and i\.status in \('sent', 'paid'\)/i);

    // Check only the returned JSON object — never leak internal IDs, scores, or headache notes.
    const objMatch = fn.match(/jsonb_build_object\(([\s\S]*?)\)\s*from public\.invoices/i);
    expect(objMatch).not.toBeNull();
    const returnedJson = objMatch![1]!;
    expect(returnedJson).not.toMatch(/workspace_id|client_id|score|headache|interactions/i);
    expect(sql).toMatch(/revoke all on function public\.get_public_invoice\(uuid\) from public;/i);
    expect(sql).toMatch(/grant execute on function public\.get_public_invoice\(uuid\) to anon, authenticated;/i);
  });

  it("requires auth.uid() and revokes anon on mutating RPCs", () => {
    for (const fnName of ["create_workspace", "delete_my_account"]) {
      const re = new RegExp(`revoke all on function public\\.${fnName}\\([^)]*\\) from public, anon;`, "i");
      expect(sql).toMatch(re);
    }
    expect(sql).toMatch(/if uid is null then\s+raise exception 'Sign in first';/i);
  });
});

// Live two-user integration test. Runs when TEST_USER_A_* and TEST_USER_B_* are set in env.
const url = process.env["VITE_SUPABASE_URL"] ?? "";
const anonKey = process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] ?? "";
const userAEmail = process.env["TEST_USER_A_EMAIL"] ?? "";
const userAPassword = process.env["TEST_USER_A_PASSWORD"] ?? "";
const userBEmail = process.env["TEST_USER_B_EMAIL"] ?? "";
const userBPassword = process.env["TEST_USER_B_PASSWORD"] ?? "";
const hasLiveCreds = Boolean(url && anonKey && userAEmail && userAPassword && userBEmail && userBPassword);

describe.skipIf(!hasLiveCreds)("Live Supabase cross-workspace RLS isolation", () => {
  it("prevents User B from reading, updating, or deleting User A's data and exposes only sent/paid invoices publicly", async () => {
    const clientA = createClient(url, anonKey);
    const clientB = createClient(url, anonKey);
    const anon = createClient(url, anonKey);

    const { error: errA } = await clientA.auth.signInWithPassword({ email: userAEmail, password: userAPassword });
    expect(errA).toBeNull();
    const { error: errB } = await clientB.auth.signInWithPassword({ email: userBEmail, password: userBPassword });
    expect(errB).toBeNull();

    const { data: wsA, error: wsAErr } = await clientA.rpc("create_workspace", { p_name: "RLS Test A" });
    expect(wsAErr).toBeNull();
    await clientB.rpc("create_workspace", { p_name: "RLS Test B" });

    // User A creates a client + draft invoice + sent invoice
    const { data: cA, error: cAErr } = await clientA
      .from("clients")
      .insert({ workspace_id: wsA, name: "Secret Client A" })
      .select("id")
      .single();
    expect(cAErr).toBeNull();

    const { data: draftInv } = await clientA
      .from("invoices")
      .insert({ workspace_id: wsA, client_id: cA!.id, number: `DRAFT-${Date.now()}`, status: "draft", due_date: "2027-01-15" })
      .select("id, public_token")
      .single();

    const { data: sentInv } = await clientA
      .from("invoices")
      .insert({ workspace_id: wsA, client_id: cA!.id, number: `SENT-${Date.now()}`, status: "sent", due_date: "2027-01-15" })
      .select("id, public_token")
      .single();

    try {
      // User B cannot read User A's client
      const readB = await clientB.from("clients").select("*").eq("id", cA!.id);
      expect(readB.data ?? []).toHaveLength(0);

      // User B cannot update User A's client
      await clientB.from("clients").update({ name: "Hacked" }).eq("id", cA!.id);
      const verifyA = await clientA.from("clients").select("name").eq("id", cA!.id).single();
      expect(verifyA.data?.name).toBe("Secret Client A");

      // User B cannot delete User A's client
      await clientB.from("clients").delete().eq("id", cA!.id);
      const stillThere = await clientA.from("clients").select("id").eq("id", cA!.id).single();
      expect(stillThere.data?.id).toBe(cA!.id);

      // Public invoice RPC hides draft invoices
      const draftRes = await anon.rpc("get_public_invoice", { p_token: draftInv!.public_token });
      expect(draftRes.data).toBeNull();

      // Public invoice RPC returns only that one sent invoice, without internal fields
      const sentRes = await anon.rpc("get_public_invoice", { p_token: sentInv!.public_token });
      expect(sentRes.data?.client_name).toBe("Secret Client A");
      expect(sentRes.data).not.toHaveProperty("workspace_id");
      expect(sentRes.data).not.toHaveProperty("client_id");
    } finally {
      if (sentInv?.id) await clientA.from("invoices").delete().eq("id", sentInv.id);
      if (draftInv?.id) await clientA.from("invoices").delete().eq("id", draftInv.id);
      if (cA?.id) await clientA.from("clients").delete().eq("id", cA.id);
      await clientA.auth.signOut();
      await clientB.auth.signOut();
    }
  });
});
