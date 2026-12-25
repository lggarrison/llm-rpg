import "server-only";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Message } from "./types";

export class Problem extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

export function failure(e: unknown) {
  return e instanceof Problem
    ? json({ error: e.message }, e.status)
    : json({ error: "Mistlock couldn’t connect. Please try again." }, 503);
}

export async function body(request: Request) {
  const origin = request.headers.get("origin");
  if (
    !origin ||
    new URL(origin).host !== request.headers.get("host") ||
    !request.headers.get("content-type")?.startsWith("application/json")
  ) {
    throw new Problem(403, "Request denied.");
  }
  if (Number(request.headers.get("content-length")) > 50000)
    throw new Problem(413, "Message too long.");
  const value = await request.json().catch(() => null);
  if (!value || typeof value !== "object") throw new Problem(400, "Invalid request.");
  return value as Record<string, unknown>;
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
  const {
    data: { user },
    error,
  } = await db.auth.getUser();
  if (error && error.status && error.status >= 500) throw error;
  if (!user?.email || !user.email_confirmed_at || user.is_anonymous)
    throw new Problem(401, "Sign in to continue.");
  return { db, user };
}

export async function history(db: SupabaseClient, id: string) {
  const all: Message[] = [];
  for (;;) {
    const { data, error } = await db
      .from("messages")
      .select("turn_id,role,content,status,rolls,dm_model")
      .eq("campaign_id", id)
      .order("position")
      .range(all.length, all.length + 499);
    if (error) throw error;
    all.push(...(data as Message[]));
    if (data.length < 500) return all;
  }
}
