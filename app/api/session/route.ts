import { authenticated, body, connection, failure, json, Problem } from "@/lib/server";

export async function GET() {
  try {
    const { user } = await authenticated();
    return json({ email: user.email });
  } catch (error) {
    if (error instanceof Problem && error.status === 401) return json({ email: null });
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    const { action, email, code } = await body(request);
    const db = await connection();
    if (action === "logout") {
      const { error } = await db.auth.signOut({ scope: "local" });
      if (error) throw error;
      return json({ ok: true });
    }
    if (typeof email !== "string" || email.length > 254 || !/^\S+@\S+\.\S+$/.test(email))
      throw new Problem(400, "Enter a valid email address.");
    if (action === "request") {
      const { error } = await db.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: false },
      });
      if (error?.status === 429)
        throw new Problem(429, "Please wait a minute before requesting another code.");
      if (error && (!error.status || error.status >= 500)) throw error;
      // An unknown email gets the same reply as an invited one.
      return json({ ok: true });
    }
    if (action === "verify" && typeof code === "string" && /^\d{6,10}$/.test(code)) {
      const { data, error } = await db.auth.verifyOtp({ type: "email", email, token: code });
      if (error || !data.user?.email_confirmed_at || !data.user.email || data.user.is_anonymous)
        throw new Problem(400, "That code is invalid or expired. Try again or request a new code.");
      return json({ email: data.user.email });
    }
    throw new Problem(400, "Check your sign-in code.");
  } catch (e) {
    return failure(e);
  }
}
