import assert from "node:assert/strict";
import { test } from "node:test";
import { body } from "../lib/request";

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
