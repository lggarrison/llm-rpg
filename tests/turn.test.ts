import assert from "node:assert/strict";
import { test } from "node:test";
import OpenAI from "openai";
import { narrate, rollDice } from "../lib/dungeon-master";
import { readTurn } from "../lib/client";
import { usageLog } from "../lib/usage-log";
import { createClient } from "@supabase/supabase-js";
import type { Message } from "../lib/types";

const action: Message = {
  turn_id: crypto.randomUUID(),
  role: "user",
  content: "I climb.",
  status: "complete",
  rolls: [],
};
const options = {
  model: "gpt-5.4-mini" as const,
  campaign: crypto.randomUUID(),
  reserve: async () => () => {},
  messages: [action],
  signal: new AbortController().signal,
  saved: [],
  saveRolls: async () => {},
  emit: () => {},
};
const args = { reason: "Climb", sides: 20, count: 1 };
const complete = (output: object[]) => ({ type: "response.completed", response: { output } });
const text = { type: "response.output_text.delta", delta: "You climb." };
const call = {
  type: "function_call",
  name: "roll_dice",
  arguments: JSON.stringify(args),
  call_id: "call_climb",
};
function dm(...responses: object[][]) {
  return new OpenAI({
    apiKey: "testing",
    maxRetries: 0,
    fetch: async () => {
      const batch = responses.shift();
      assert.ok(batch);
      return new Response(batch.map((e) => "data: " + JSON.stringify(e) + "\n\n").join(""), {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
}
test("realistic dice groups and limits", () => {
  assert.deepEqual(rollDice(JSON.stringify({ ...args, count: 2 }), (s) => s).values, [20, 20]);
  for (const value of [{ count: 0 }, { sides: 99 }, { count: 1.5 }, { count: 41 }, { reason: "" }])
    assert.throws(() => rollDice(JSON.stringify({ ...args, ...value })));
});
test("dice are committed before display and a narration is streamed", async () => {
  const events: string[] = [];
  const result = await narrate(
    {
      ...options,
      saveRolls: async (rolls) => {
        assert.equal(rolls.length, 1);
        assert.ok(rolls[0].values[0] >= 1 && rolls[0].values[0] <= 20);
        events.push("saved");
      },
      emit: (event) => events.push(event.type),
    },
    dm([complete([call])], [text, complete([])]),
  );
  assert.deepEqual(events, ["saved", "roll", "text"]);
  assert.equal(result, text.delta);
});
test("a database write failure never displays an unsaved roll", async () => {
  await assert.rejects(
    narrate(
      {
        ...options,
        saveRolls: async () => {
          throw new Error("write failed");
        },
        emit: () => assert.fail(),
      },
      dm([complete([call])]),
    ),
    /write failed/,
  );
});
test("partial streams never finish the turn", async () => {
  await assert.rejects(narrate(options, dm([text])), /Interrupted/);
  await assert.rejects(
    readTurn(new Response(JSON.stringify({ type: "text", text: "You" }) + "\n"), () => {}),
    /interrupted/,
  );
});
test("a lost stream requests a cost refresh on EOF and on read errors", async () => {
  for (const stream of [
    new Response(""),
    new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new Error("offline"));
        },
      }),
    ),
  ]) {
    let refreshed = 0;
    await assert.rejects(
      readTurn(
        stream,
        () => assert.fail(),
        undefined,
        () => refreshed++,
      ),
    );
    assert.equal(refreshed, 1);
  }
});

test("each paid call gets a durable entry and only the cost update is retried", async () => {
  const calls: string[] = [];
  let id = 0;
  const db = createClient("https://example.test", "test", {
    global: {
      fetch: async (url, init) => {
        if (init?.method === "POST") {
          calls.push("reserve " + ++id);
          return Response.json({ id });
        }
        calls.push("finish " + new URL(String(url)).searchParams.get("id"));
        if (calls.length === 2) return Response.json({ message: "try again" }, { status: 503 });
        return Response.json({ id });
      },
    },
  });
  const reserve = usageLog(db, options.campaign, action.turn_id);
  const priced = (output: object[]) => ({
    type: "response.completed",
    response: { output, usage: { input_tokens: 30, output_tokens: 20 } },
  });
  const result = await narrate({ ...options, reserve }, dm([priced([call])], [text, priced([])]));
  assert.equal(result, text.delta);
  assert.deepEqual(calls, ["reserve 1", "finish eq.1", "finish eq.1", "reserve 2", "finish eq.2"]);
  await assert.rejects(
    narrate(
      {
        ...options,
        reserve: async () => {
          throw new Error("no log");
        },
      },
      dm(),
    ),
    /no log/,
  );
});
test("pre-roll prose cannot stand in for an empty or refused final answer", async () => {
  await assert.rejects(
    narrate(options, dm([text, complete([call])], [complete([])])),
    /Unfinished/,
  );
  const refusal = { type: "message", content: [{ type: "refusal", refusal: "Declined" }] };
  await assert.rejects(
    narrate(options, dm([text, complete([call])], [text, complete([refusal])])),
    /declined/,
  );
  assert.equal(
    await narrate(options, dm([text, complete([call])], [text, complete([])])),
    text.delta + "\n\n" + text.delta,
  );
});

test("retrying an already saved turn refreshes costs without re-streaming it", async () => {
  let refreshes = 0;
  const status = await readTurn(
    Response.json({ saved: true }),
    () => assert.fail(),
    undefined,
    () => refreshes++,
  );
  assert.equal(status, "reload");
  assert.equal(refreshes, 1);
});
test("a resumed reply has the original dice and cannot request replacements", async () => {
  const roll = rollDice(JSON.stringify(args), () => 12);
  const client = new OpenAI({
    apiKey: "testing",
    maxRetries: 0,
    fetch: async (_url, init) => {
      const payload = JSON.parse(String(init?.body));
      assert.equal(payload.tool_choice, "none");
      assert.deepEqual(JSON.parse(payload.input.at(-1).output), roll);
      return new Response(
        [text, complete([])].map((e) => "data: " + JSON.stringify(e) + "\n\n").join(""),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  assert.equal(
    await narrate({ ...options, saved: [roll], saveRolls: async () => assert.fail() }, client),
    text.delta,
  );
});
test("wire format handles split Unicode and separate events", async () => {
  const bytes = new TextEncoder().encode('{"type":"text","text":"⚔"}\n{"type":"done"}\n');
  const stream = new ReadableStream({
    start(c) {
      for (const b of bytes) c.enqueue(Uint8Array.of(b));
      c.close();
    },
  });
  const got: string[] = [];
  assert.equal(
    await readTurn(new Response(stream), (e) => {
      if (e.type === "text") got.push(e.text);
    }),
    "saved",
  );
  assert.deepEqual(got, ["⚔"]);
});
