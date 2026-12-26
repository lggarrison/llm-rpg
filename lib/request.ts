import type { UserResponse } from "@supabase/supabase-js";

export class Problem extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function checkSignInService(error: { status?: number } | null) {
  if (error?.status === 429)
    throw new Problem(429, "Too many attempts. Please wait a minute and try again.");
  if (error && (!error.status || error.status >= 500))
    throw new Problem(503, "Sign-in is temporarily unavailable. Please try again.");
}

export function requirePlayer({ data: { user }, error }: UserResponse) {
  checkSignInService(error);
  if (!user?.email || !user.email_confirmed_at || user.is_anonymous)
    throw new Problem(401, "Sign in to continue.");
  return user;
}

const maxBytes = 50_000;

export async function body(request: Request) {
  const origin = request.headers.get("origin");
  if (
    !origin ||
    !URL.canParse(origin) ||
    new URL(origin).host !== request.headers.get("host") ||
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json"
  ) {
    throw new Problem(403, "Request denied.");
  }
  if (Number(request.headers.get("content-length")) > maxBytes)
    throw new Problem(413, "Message too long.");
  if (!request.body) throw new Problem(400, "Invalid request.");

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        void reader.cancel().catch(() => {});
        throw new Problem(413, "Message too long.");
      }
      text += decoder.decode(value, { stream: true });
    }
    const value = JSON.parse(text + decoder.decode());
    if (value && typeof value === "object" && !Array.isArray(value))
      return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof Problem) throw error;
  } finally {
    reader.releaseLock();
  }
  throw new Problem(400, "Invalid request.");
}
