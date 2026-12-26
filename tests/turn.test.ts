import assert from "node:assert/strict";
import { test } from "node:test";
import OpenAI from "openai";
import { narrate, rollDice } from "../lib/dungeon-master";
import { readTurn } from "../lib/client";
import { usageLog } from "../lib/usage-log";
import { createClient } from "@supabase/supabase-js";
import type { Message } from "../lib/types";
import { editRule } from "../lib/play-rules";
import { validRules } from "../lib/rules";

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
const args = { reason: "Climb", sides: 20, count: 1, adjudication: "DC 12, +2 to climb" };
const complete = (output: object[]) => ({ type: "response.completed", response: { output } });
const text = { type: "response.output_text.delta", delta: "You climb." };
const call = {
  type: "function_call",
  name: "roll_dice",
  arguments: JSON.stringify(args),
  call_id: "call_climb",
};
function dm(...responses: object[][]) {
  return inspecting(() => {}, ...responses);
}
type Payload = {
  input: { role: string; content: string; output?: string }[];
  tools: { name: string }[];
  tool_choice: string;
};
function inspecting(inspect: (payload: Payload) => void, ...responses: object[][]) {
  return new OpenAI({
    apiKey: "testing",
    maxRetries: 0,
    fetch: async (_url, init) => {
      inspect(JSON.parse(String(init?.body)));
      const batch = responses.shift();
      assert.ok(batch);
      return new Response(batch.map((e) => "data: " + JSON.stringify(e) + "\n\n").join(""), {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
}
test("No rules refuses a dice call before saving or emitting a result", async () => {
  await assert.rejects(
    narrate(
      {
        ...options,
        rules: { mode: "story", text: "" },
        saveRolls: async () => assert.fail(),
        emit: () => assert.fail(),
      },
      dm([complete([call])]),
    ),
    /Dice unavailable/,
  );
});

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

test("the same pitch receives only the active system and tools, with a legacy path for interrupted play", async () => {
  const messages = [{ ...action, content: "I explore an abandoned tower." }];
  const inspect = (pattern: RegExp, names: string[]) =>
    inspecting(
      ({ input, tools }) => {
        assert.match(input[0].content, pattern);
        if (!names.includes("roll_dice"))
          assert.doesNotMatch(input[0].content, /5e|fifth edition|SRD|Second Wind/i);
        assert.deepEqual(
          tools.map((t) => t.name),
          names,
        );
        assert.equal(input.at(-1)?.content, messages[0].content);
      },
      [text, complete([])],
    );
  await narrate(
    { ...options, messages },
    inspect(/SRD 5.2.1[\s\S]*two uses of Second Wind/, [
      "propose_ruleset",
      "update_rule",
      "roll_dice",
    ]),
  );
  await narrate(
    { ...options, messages, rules: { mode: "story", text: "" } },
    inspect(/Pure storytelling/, ["propose_ruleset"]),
  );
  await narrate(
    { ...options, messages, rules: { mode: "player", text: "" } },
    inspect(/Only the player/, ["propose_ruleset", "update_rule"]),
  );
  await narrate({ ...options, messages, rules: null }, inspect(/familiar 5e/, ["roll_dice"]));
});

const stealth = "Stealth succeeds on 4+ on a d6.";
const edit = (basis: string, quote = "", after = stealth, before = "", roll_now = false) => ({
  ...call,
  call_id: "call_edit",
  name: "update_rule",
  arguments: JSON.stringify({ basis, quote, before, after, roll_now }),
});

test("a refused or invented rule cannot authorize dice, but accepted suggestions update one rule", async () => {
  const suggestion: Message = {
    ...action,
    role: "assistant",
    ruleset: "suggest",
    content: "Use 4+ on a d6?",
  };
  const accept: Message = { ...action, ruleset: "suggest", content: "Yes, use it." };
  const refuse: Message = { ...accept, content: "No, skip that rule." };
  const rules = { mode: "suggest" as const, text: "A candle lasts one scene." };
  const approved = edit("approved", accept.content);
  for (const mode of ["player", "suggest", "d20"] as const) {
    assert.throws(() => editRule({ ...rules, mode }, [action], edit("dm").arguments));
  }
  assert.throws(() => editRule(rules, [action, suggestion, refuse], approved.arguments));
  const misread = edit("approved", refuse.content, stealth, "", true);
  assert.throws(() => editRule(rules, [action, suggestion, refuse], misread.arguments));
  assert.throws(() =>
    editRule(
      rules,
      [action, suggestion, { ...accept, content: "Yes, but don't use that rule." }],
      edit("approved", "Yes").arguments,
    ),
  );
  assert.throws(() =>
    editRule(
      rules,
      [action, { ...suggestion, proposed_ruleset: "story" }, accept],
      approved.arguments,
    ),
  );
  assert.throws(() => editRule(rules, [action], approved.arguments));
  const updates: (string | null)[] = [];
  const turn = {
    ...options,
    rules,
    onRules: (draft: string | null) => updates.push(draft),
    saveRolls: async () => assert.fail(),
  };
  await narrate(turn, dm([{ ...text, delta: suggestion.content }, complete([])]));
  await narrate(
    { ...turn, messages: [action, suggestion, refuse] },
    dm([complete([call, misread])], [text, complete([])]),
  );
  await narrate(
    { ...turn, messages: [action, suggestion, accept] },
    dm([complete([approved])], [text, complete([])]),
  );
  assert.deepEqual(updates, [null, null, rules.text + "\n" + stealth]);
  const saved = { ...rules, text: updates.at(-1)! };
  const change = edit("player", "Change stealth", "5+", "4+");
  assert.equal(
    editRule(saved, [{ ...action, content: "Change stealth to 5+" }], change.arguments),
    saved.text.replace("4+", "5+"),
  );
  assert.throws(() =>
    editRule(
      { ...saved, text: "4+ and 4+" },
      [{ ...action, content: "Change stealth" }],
      change.arguments,
    ),
  );
});

test("a staged rule and its exact target survive an interruption, later edits apply to new rolls", async () => {
  const rules = { mode: "dm" as const, text: "" };
  const check = (target: number) => ({
    ...call,
    arguments: JSON.stringify({
      reason: "Stealth",
      sides: 6,
      count: 1,
      adjudication: "Sneak on " + target + "+, no modifier",
    }),
  });
  const saved: Message["rolls"] = [];
  let staged = "";
  const turn = {
    ...options,
    rules,
    draw: () => 4,
    saveRolls: async (rolls: Message["rolls"], draft: string | null) => {
      staged = draft!;
      saved.push(...rolls);
    },
    emit: (event: { type: string }) => {
      if (event.type === "roll") assert.equal(staged, stealth);
    },
  };
  await assert.rejects(
    narrate(
      turn,
      inspecting(
        ({ tools, tool_choice }) => {
          if (tools.length === 1 && tools[0].name === "roll_dice" && !saved.length)
            assert.equal(tool_choice, "required");
        },
        [complete([edit("dm", "Invent one", stealth, "", true)])],
        [complete([check(4)])],
        [text],
      ),
    ),
    /Interrupted/,
  );
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].values, [4]);
  assert.match(saved[0].adjudication!, /4\+/);
  await narrate(
    { ...options, rules: { ...rules, text: staged }, saved, draw: () => assert.fail() },
    inspecting(
      ({ input, tool_choice }) => {
        assert.equal(tool_choice, "none");
        assert.ok(input[0].content.includes(stealth));
        assert.deepEqual(JSON.parse(input.at(-1)!.output!), saved[0]);
      },
      [{ ...text, delta: "Success." }, complete([])],
    ),
  );
  await narrate(
    {
      ...options,
      rules: { ...rules, text: stealth.replace("4+", "5+") },
      draw: () => 4,
      saveRolls: async (rolls) => {
        assert.deepEqual(rolls[0].values, [4]);
        assert.match(rolls[0].adjudication!, /5\+/);
      },
    },
    inspecting(
      ({ input }) => {
        assert.match(input[0].content, /5\+/);
        assert.doesNotMatch(input[0].content, /4\+/);
      },
      [complete([check(5)])],
      [{ ...text, delta: "Failure." }, complete([])],
    ),
  );
});

test("a proposed switch pauses before dice and a continuation keeps the pitch and spent potion", async () => {
  const proposal = {
    ...call,
    name: "propose_ruleset",
    arguments: JSON.stringify({ target: "story", question: "Switch to No rules?" }),
  };
  const pitch: Message = {
    ...action,
    ruleset: "d20",
    content: "I have 6 of 14 HP. I drink my potion. No stats now.",
  };
  const ask = { ...options, messages: [pitch], saveRolls: async () => assert.fail() };
  const content = await narrate(
    {
      ...ask,
      onRules: (draft, mode) => {
        assert.equal(draft, null);
        assert.equal(mode, "story");
      },
    },
    dm([complete([proposal])]),
  );
  assert.equal(content, "Switch to No rules?");
  await assert.rejects(narrate(ask, dm([complete([call, proposal])])), /Invalid switch/);
  const messages: Message[] = [
    pitch,
    { ...pitch, role: "assistant", content },
    { ...action, ruleset: "story", content: "Switch to No rules and continue" },
  ];
  await narrate(
    { ...options, messages, rules: { mode: "story", text: "", decision: "switch" } },
    inspecting(
      ({ input, tools }) => {
        assert.equal(tools.length, 0);
        assert.match(input[0].content, /exactly once/);
        assert.equal(input.filter((m) => m.content === pitch.content).length, 1);
      },
      [text, complete([])],
    ),
  );
  messages.push(
    {
      ...action,
      role: "assistant",
      ruleset: "story",
      content: "Your potion is spent. The wound closes.",
    },
    { ...action, ruleset: "d20" },
  );
  await narrate(
    { ...options, messages },
    inspecting(
      ({ input }) => {
        assert.match(input[0].content, /reconcile progression/);
        assert.match(input.at(-3)!.content, /potion is spent/);
        assert.match(input.at(-2)!.content, /Open d20/);
      },
      [text, complete([])],
    ),
  );
});

test("legacy review precedes narration and preserves prior edits even when nothing qualifies", async () => {
  const quote = "Every floor restores our spell slots.";
  const messages: Message[] = [
    { ...action, ruleset: null, content: quote },
    { ...action, ruleset: null, role: "assistant", content: "Agreed." },
    { ...action, ruleset: "d20" },
  ];
  const rules = { mode: "d20" as const, text: "Keep my edits.", recover: true };
  for (const entries of [
    [],
    [
      { quote, scope: "standing", rule: quote },
      { quote: "Just this once", scope: "one_off", rule: "Free climbing." },
      { quote: "We stopped this", scope: "inactive", rule: "Full health after each action." },
    ],
  ]) {
    const review = {
      ...call,
      name: "review_legacy_rules",
      arguments: JSON.stringify({ rules: entries }),
    };
    const drafts: (string | null)[] = [];
    const choices: string[] = [];
    const reply = await narrate(
      { ...options, rules, messages, onRules: (draft) => drafts.push(draft) },
      inspecting(
        ({ tools, tool_choice }) => {
          choices.push(tool_choice);
          if (choices.length === 1)
            assert.deepEqual(
              tools.map((t) => t.name),
              ["propose_ruleset", "review_legacy_rules"],
            );
          else assert.ok(!tools.some((t) => t.name === "review_legacy_rules"));
        },
        [complete([review])],
        [text, complete([])],
      ),
    );
    assert.deepEqual(choices, ["required", "auto"]);
    assert.equal(reply, text.delta);
    assert.deepEqual(drafts, [entries.length ? rules.text + "\n" + quote : null]);
  }
  await assert.rejects(
    narrate({ ...options, rules, messages }, dm([text, complete([])])),
    /Missing required tool/,
  );
});

test("when a new rule calls for dice, narration alone cannot complete the action", async () => {
  const update = edit("dm", "", stealth, "", true);
  await assert.rejects(
    narrate(
      { ...options, rules: { mode: "dm", text: "" }, emit: () => assert.fail() },
      dm([complete([update])], [text, complete([])]),
    ),
    /Missing required tool/,
  );
});

test("recovery accepts only legacy player evidence, appends once and respects the editor limit", () => {
  const rules = { mode: "d20" as const, recover: true, text: "Keep this edit." };
  const content = "Every floor restores our spell slots.";
  const messages: Message[] = [
    { ...action, ruleset: null, content },
    { ...action, ruleset: "dm", content: stealth },
    { ...action, ruleset: "d20" },
  ];
  const request = edit("recovery", content, content).arguments;
  const recovered = editRule(rules, messages, request);
  assert.equal(recovered, rules.text + "\n" + content);
  assert.equal(editRule({ ...rules, text: recovered }, messages, request), recovered);
  assert.throws(() => editRule({ ...rules, recover: false }, messages, request));
  assert.throws(() => editRule(rules, messages, edit("recovery", stealth).arguments));
  assert.throws(() =>
    editRule(rules, messages, edit("recovery", content, "New", rules.text).arguments),
  );
  assert.ok(validRules("🎲".repeat(4000)));
  assert.ok(!validRules("x".repeat(4001)));
  assert.throws(() => editRule({ ...rules, text: "x".repeat(4000) }, messages, request));
});
