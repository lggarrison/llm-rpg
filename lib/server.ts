import "server-only";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Message } from "./types";
import { allRows } from "./pages";

import { Problem, requirePlayer } from "./request";
export { body, Problem } from "./request";

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

export function failure(e: unknown) {
  return e instanceof Problem
    ? json({ error: e.message }, e.status)
    : json({ error: "Mistlock couldn’t connect. Please try again." }, 503);
}

export async function connection() {
  const jar = await cookies();
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Problem(503, "Sign-in needs a Supabase connection.");
  return createServerClient(url, key, {
    cookieOptions: {
      name: "mistlock-session",
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    },
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (items) => {
        for (const { name, value, options } of items) jar.set(name, value, options);
      },
    },
    global: { fetch: (url, init) => fetch(url, { ...init, cache: "no-store" }) },
  });
}

export async function authenticated() {
  const db = await connection();
  const user = requirePlayer(await db.auth.getUser());
  return { db, user };
}

export async function history(db: SupabaseClient, id: string) {
  const rows = await allRows<Message & { position: number }>((after) => {
    const page = db
      .from("messages")
      .select(
        "position,turn_id,role,content,status,rolls,dm_model,ruleset,rules_revision,proposed_ruleset,decision,ending,successor",
        { count: "exact" },
      )
      .eq("campaign_id", id)
      .order("position")
      .limit(500);
    return after ? page.gt("position", after.position) : page;
  });
  return rows.map(({ position, ...message }) => message);
}
