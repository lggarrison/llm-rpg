import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AuthApiError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
} from "@supabase/supabase-js";
import { body, checkSignInService, requirePlayer } from "../lib/request";
import { allRows } from "../lib/pages";

test("a verification outage or rate limit is distinct from an invalid code", () => {
  assert.doesNotThrow(() => checkSignInService(null));
  assert.doesNotThrow(() => checkSignInService({ status: 403 }));
  assert.throws(() => checkSignInService({ status: 429 }), { status: 429 });
  for (const status of [0, undefined, 500, 502])
    assert.throws(() => checkSignInService({ status }), { status: 503 });
});

for (const [error, status] of [
  [new AuthRetryableFetchError("Offline", 0), 503],
  [new AuthRetryableFetchError("Gateway timeout", 504), 503],
  [new AuthApiError("Too many requests", 429, "over_request_rate_limit"), 429],
  [new AuthSessionMissingError(), 401],
  [new AuthApiError("Expired", 401, "bad_jwt"), 401],
] as const) {
  test(`session check maps ${error.name} (${error.status}) to ${status}`, () => {
    assert.throws(() => requirePlayer({ data: { user: null }, error }), { status });
  });
}

test("libraries and transcripts include every page even under a lower database cap", async () => {
  const records = Array.from({ length: 1003 }, (_, i) => i);
  const rows = await allRows<number>(async (after) => {
    const rest = records.filter((n) => after === undefined || n > after);
    return { data: rest.slice(0, 73), count: rest.length, error: null };
  });
  assert.deepEqual(rows, records);
  await assert.rejects(
    allRows(async () => ({ data: [], count: 1, error: null })),
    /Inconsistent/,
  );
});

test("inserts and deletions before the cursor cannot skip or duplicate campaigns", async () => {
  for (const change of ["insert", "delete"]) {
    const ids = ["b", "c", "d", "e"];
    const rows = await allRows<string>(async (after) => {
      if (after === "c") {
        if (change === "insert") ids.unshift("a");
        else ids.shift();
      }
      const rest = ids.filter((id) => !after || id > after);
      return { data: rest.slice(0, 2), count: rest.length, error: null };
    });
    assert.deepEqual(rows, ["b", "c", "d", "e"]);
  }
});

function upload(chunks: Uint8Array[], length?: string, cancel?: () => void) {
  const headers = new Headers({
    origin: "https://example.test",
    host: "example.test",
    "content-type": "application/json; charset=utf-8",
  });
  if (length) headers.set("content-length", length);
  const init: RequestInit & { duplex: "half" } = {
    method: "POST",
    headers,
    duplex: "half",
    body: new ReadableStream({
      pull(controller) {
        const chunk = chunks.shift();
        if (chunk) controller.enqueue(chunk);
        else controller.close();
      },
      cancel,
    }),
  };
  return new Request("https://example.test/api/session", init);
}

test("the JSON reader counts bytes even without a trustworthy length", async () => {
  const encoder = new TextEncoder();
  const exactly = encoder.encode(JSON.stringify({ x: "é".repeat(24996) }));
  assert.equal(exactly.byteLength, 50000);
  assert.equal((await body(upload([exactly.slice(0, 7), exactly.slice(7)]))).x, "é".repeat(24996));
  for (const length of [undefined, "1"]) {
    let cancelled = false;
    await assert.rejects(
      body(
        upload([exactly, encoder.encode(" "), exactly, exactly], length, () => {
          cancelled = true;
        }),
      ),
      { status: 413 },
    );
    assert.equal(cancelled, true);
  }
  await assert.rejects(body(upload([exactly], "50001")), { status: 413 });
  await assert.rejects(body(upload([encoder.encode("[]")])), { status: 400 });
  await assert.rejects(body(upload([encoder.encode("{")])), { status: 400 });
});
