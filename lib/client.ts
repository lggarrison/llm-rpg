import type { StreamEvent } from "./types";

export class RequestError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export async function request(
  path: string,
  payload?: object,
  method: "POST" | "PATCH" | "DELETE" = "POST",
) {
  const res = await fetch("/api/" + path, {
    cache: "no-store",
    ...(payload
      ? {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      : {}),
  }).catch(() => {
    throw new RequestError("Connection lost. Please try again.", 0);
  });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new RequestError(data?.error || "This request failed. Please retry.", res.status);
  }
  return res;
}

export async function api<T>(path: string, payload?: object): Promise<T> {
  return (await request(path, payload)).json();
}

async function* streamEvents(res: Response): AsyncGenerator<StreamEvent, void> {
  if (!res.body) throw new Error("No response.");
  const stream = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await stream.read();
    if (done) break;
    buffer += value;
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const line of lines) yield JSON.parse(line);
  }
}

async function receiveTitle(
  events: AsyncGenerator<StreamEvent, void>,
  onTitle?: (title: string) => void,
) {
  for await (const event of events) {
    if (event.type === "title") onTitle?.(event.title);
  }
}

export async function readTurn(
  res: Response,
  receive: (e: StreamEvent) => void,
  onTitle?: (title: string) => void,
  onUsageSaved?: () => void,
) {
  if (res.headers.get("Content-Type")?.startsWith("application/json")) {
    onUsageSaved?.();
    return "reload";
  }
  const events = streamEvents(res);
  let terminal = false;
  try {
    for (;;) {
      const { done, value: event } = await events.next();
      if (done) break;
      if (event.type === "paused") return "reload";
      if (event.type === "done" || event.type === "error") {
        terminal = true;
        // A title request can still add a charge after the first reply.
        void receiveTitle(events, onTitle)
          .catch(() => {})
          .finally(onUsageSaved);
        if (event.type === "error") throw new RequestError(event.message, 502);
        return "saved";
      }
      receive(event);
    }
    throw new RequestError("The reply was interrupted. Retry to resume.", 502);
  } finally {
    if (!terminal) onUsageSaved?.();
  }
}
export const explain = (error: unknown) =>
  error instanceof RequestError ? error.message : "Connection lost. Please try again.";
