// Opt-in smoke test. Uses a short fictional exchange, never a saved player campaign.
import assert from "node:assert/strict";
import { narrate, nameCampaign } from "../lib/dungeon-master";
import { defaultModel, isModel, models, type Model } from "../lib/models";
import type { Usage } from "../lib/usage";
import type { Message, Roll } from "../lib/types";
import { testRulesets } from "./live-rulesets";

async function main() {
  if (process.argv.includes("--compare")) {
    // A fictional transcript long enough for the dice follow-up to reuse the prefix.
    const campaign = crypto.randomUUID();
    const messages: Message[] = [];
    for (const place of [
      "quay",
      "market",
      "foundry",
      "pier",
      "road",
      "orchard",
      "windmill",
      "chapel",
      "stables",
      "wall",
      "gate",
      "keep",
    ]) {
      const turn_id = crypto.randomUUID();
      messages.push(
        {
          turn_id,
          role: "user",
          content:
            "I follow the trail to the " + place + ". What signs of my missing brother do I see?",
          rolls: [],
          status: "complete",
        },
        {
          turn_id,
          role: "assistant",
          content:
            "At the " +
            place +
            " you find another fresh chalk mark. It points east, towards the red tower. Your brother left his signature three dots beneath it.",
          rolls: [],
          status: "complete",
        },
      );
    }
    messages.push({
      turn_id: crypto.randomUUID(),
      role: "user",
      content:
        "I climb the red tower. Roll one d20 with roll_dice for Athletics, +3 against DC 12. Show the check, then give me just one short sentence.",
      rolls: [],
      status: "complete",
    });
    for (const model of Object.keys(models) as Model[]) {
      let chunks = 0;
      let dice = 0;
      try {
        const content = await narrate({
          model,
          campaign,
          messages,
          saved: [],
          signal: AbortSignal.timeout(45000),
          reserve: async () => (item) => console.log(JSON.stringify(item)),
          saveRolls: async (r) => {
            dice = r.length;
          },
          emit: (e) => {
            if (e.type === "text") chunks++;
          },
        });
        console.log(model, chunks, "chunks", dice, "rolls", content.slice(0, 150));
        assert.ok(chunks && dice);
      } catch (error) {
        const e = error as { status?: number; code?: string; param?: string; name?: string };
        console.error(model, e.status, e.code, e.param, e.name);
        process.exitCode = 1;
      }
    }
    return;
  }
  const model = process.env.TEST_MODEL ?? defaultModel;
  if (!isModel(model)) throw new Error("Unknown test model");
  if (process.argv.includes("--rulesets")) {
    return testRulesets(model, process.argv.slice(process.argv.indexOf("--rulesets") + 1));
  }
  const options = {
    model,
    campaign: crypto.randomUUID(),
    reserve: async () => (usage: Usage) => console.log(usage),
  };
  const messages: Message[] = [];
  let persisted: Roll[] = [];
  for (const action of [
    "Let's play a spooky harbor mystery. I'm Mara, a smuggler returning for my brother's funeral. Open at the quay, under 90 words.",
    "I try to get past the night watch. Resolve it with a d20 Stealth check, +4, DC 13. Use the dice tool. Keep it brief.",
  ]) {
    const turn_id = crypto.randomUUID();
    messages.push({ turn_id, role: "user", content: action, status: "complete", rolls: [] });
    let chunks = 0;
    const content = await narrate({
      ...options,
      messages,
      saved: [],
      signal: AbortSignal.timeout(60000),
      saveRolls: async (rolls) => {
        persisted = structuredClone(rolls);
      },
      emit: (event) => {
        if (event.type === "text") chunks++;
        if (event.type === "roll") assert.deepEqual(event.roll, persisted.at(-1));
      },
    });
    assert.ok(chunks > 1);
    console.log(chunks, "chunks", content);
    messages.push({ turn_id, role: "assistant", content, status: "complete", rolls: persisted });
    if (messages.length === 2) {
      const title = await nameCampaign(action, content, options.reserve);
      assert.ok(title, "missing title");
      console.log("Title", title);
    }
  }
  assert.ok(persisted.some((r) => r.sides === 20));
  console.log("Saved rolls", persisted);
  // Simulate reopening a campaign where only the dice survived an interrupted stream.
  const replay = await narrate({
    ...options,
    messages: messages.slice(0, -1),
    saved: persisted,
    signal: AbortSignal.timeout(60000),
    saveRolls: async () => assert.fail("rerolled"),
    emit: () => {},
  });
  console.log("Recovery", replay);
  assert.ok(replay.includes(String(persisted[0].values[0])));
}
main().catch((e) => {
  console.error(e.status, e.code, e.type, e.name, e.param);
  process.exitCode = 1;
});
