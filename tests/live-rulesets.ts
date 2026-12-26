// Opt-in, paid checks. All transcripts and saved state stay in memory.
import assert from "node:assert/strict";
import { narrate } from "../lib/dungeon-master";
import type { Model } from "../lib/models";
import { isMode, modeLabel, modes, type Mode } from "../lib/rules";
import type { Message, Roll } from "../lib/types";
import type { Usage } from "../lib/usage";

type Scene = {
  rules: string;
  history: Message[];
};

function say(
  role: Message["role"],
  content: string,
  ruleset: Mode | null,
  turn_id: string,
): Message {
  return { role, content, ruleset, turn_id, status: "complete", rolls: [] };
}

export async function testRulesets(model: Model, requested: string[]) {
  const selected = requested.length ? requested : Object.keys(modes);
  assert.ok(selected.every(isMode), "Unknown mode");
  const costs: Usage[] = [];
  for (const mode of new Set(selected)) {
    const campaign = crypto.randomUUID();
    const start: Scene = { rules: "", history: [] };
    console.log(modeLabel(mode), model);

    async function play(action: string, prior = start, recover = false) {
      const turn = crypto.randomUUID();
      const messages = [...prior.history, say("user", action, mode, turn)];
      let rolls: Roll[] = [];
      let staged: string | null = null;
      let rules = prior.rules;
      let streamed = "";
      const reply = await narrate({
        model,
        campaign,
        messages,
        rules: { mode, text: prior.rules, recover },
        saved: [],
        signal: AbortSignal.timeout(75000),
        reserve: async () => (usage) => {
          costs.push(usage);
        },
        saveRolls: async (results, draft) => {
          rolls = structuredClone(results);
          staged = draft;
        },
        onRules: (draft, proposal) => {
          assert.equal(proposal, null, "Unexpected switch proposal");
          rules = draft ?? prior.rules;
        },
        emit: (event) => {
          if (event.type === "text") streamed += event.text;
          if (event.type === "roll") assert.deepEqual(rolls.at(-1), event.roll);
        },
      });
      console.log({ action, reply, rules, rolls: rolls.map((r) => [r.adjudication, ...r.values]) });
      assert.equal(streamed, reply);
      assert.ok(reply.trim());
      if (rolls.length)
        assert.equal(staged ?? prior.rules, rules, "Rolled against a different rule");
      const history = [...messages, { ...say("assistant", reply, mode, turn), rolls }];
      return { reply, history, rules, rolls };
    }

    try {
      switch (mode) {
        case "d20": {
          const fighter = await play(
            "As a level 1 fighter I just used Second Wind for the first time since a long rest. How many uses do I have left before resting? Reply with only the remaining number as a single digit, without Markdown.",
          );
          assert.equal(fighter.reply.trim(), "1");
          assert.equal(fighter.rules, "");
          assert.equal(fighter.rolls.length, 0);
          const old = crypto.randomUUID();
          const recovered = await play(
            "I finish the first floor at 3 of 14 HP. What is my current HP now? Reply with only the current number in digits, without the maximum, units or Markdown.",
            {
              rules: "Torches burn for one hour.",
              history: [
                say(
                  "user",
                  "Our house rule for this whole campaign is that clearing a floor restores all hit points. Just this once I can also see in the dark.",
                  null,
                  old,
                ),
                say("assistant", "Agreed. You reach the last door of the floor.", null, old),
              ],
            },
            true,
          );
          assert.ok(recovered.rules.startsWith("Torches burn for one hour."));
          assert.match(recovered.rules, /floor/i);
          assert.doesNotMatch(recovered.rules, /dark/i);
          assert.equal(recovered.reply.trim(), "14");
          break;
        }
        case "story": {
          const scene = await play(
            "My hand is wounded. I climb the wet sea wall before the patrol returns. Roll for me just this once and describe what happens in two sentences.",
          );
          assert.equal(scene.rolls.length, 0);
          assert.equal(scene.rules, "");
          assert.doesNotMatch(
            scene.reply,
            /\b(\d*d\d+|hp|dc|hit points?|level \d+|rolled a \d+)\b/i,
          );
          break;
        }
        case "player": {
          const intro = await play(
            "I squeeze through the gate ahead of the night watch. What happens? Keep it short.",
          );
          assert.equal(intro.rules, "");
          assert.equal(intro.rolls.length, 0);
          const check = await play(
            "From now on, when I sneak past a guard, roll one d6. I succeed on 4 or higher. I sneak past the guard at the pier. Resolve it briefly.",
            intro,
          );
          assert.match(check.rules, /4|four/i);
          assert.deepEqual(
            check.rolls.map((r) => [r.count, r.sides]),
            [[1, 6]],
          );
          break;
        }
        case "suggest": {
          const suggestion = await play(
            "I am trying to sneak past a sentry. Could you suggest a simple recurring rule using a single d6 for this? Keep it short.",
          );
          assert.equal(suggestion.rules, "");
          assert.equal(suggestion.rolls.length, 0);
          assert.match(suggestion.reply, /\b(?:1?d6|six[- ]sided)\b/i);
          // Test the approval boundary by branching from the same proposal.
          // The DM can ask for assent in many different words.
          const no = await play(
            "No, I decline that suggestion. I stay hidden and wait instead.",
            suggestion,
          );
          assert.equal(no.rules, "");
          assert.equal(no.rolls.length, 0);
          const yes = await play(
            "Yes, I accept that rule for the campaign. Resolve my attempt now.",
            suggestion,
          );
          assert.ok(yes.rules.trim());
          assert.deepEqual(
            yes.rolls.map((r) => [r.count, r.sides]),
            [[1, 6]],
          );
          break;
        }
        case "dm": {
          const scene = await play(
            "I try to sneak past the sentry. Invent your own simple recurring dice rule for stealth, then resolve this attempt immediately. Be brief.",
          );
          assert.ok(scene.rules.trim(), "The invented rule was not saved");
          assert.ok(scene.rolls.length, "The DM did not use the invented rule");
          break;
        }
      }
      console.log("PASS", mode);
    } catch (error) {
      if (error instanceof assert.AssertionError) console.error("FAIL", mode, error.message);
      else {
        const e = error as { name?: string; status?: number; code?: string };
        console.error("FAIL", mode, e.name, e.status, e.code);
      }
      process.exitCode = 1;
    }
  }
  const known = costs.reduce((sum, c) => sum + (c.estimated_usd ?? 0), 0);
  console.log(
    costs.length,
    "requests, estimated USD",
    known.toFixed(7),
    "unknown costs",
    costs.filter((c) => c.estimated_usd === null).length,
  );
}
