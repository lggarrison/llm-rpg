// Only the browser's requests to the game API are stubbed.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";

await mkdir(".test-output", { recursive: true });
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM_PATH || undefined,
});
const base = process.env.TEST_URL || "http://127.0.0.1:3219";
let page;
try {
  page = await browser.newPage({ viewport: { width: 1360, height: 820 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const email = "traveler@example.com";
  let signedIn = false;
  let calls = 0;
  const games = [];
  const logs = new Map();
  let preference = "d20";
  let preferenceFailed = false;
  let missingSource = false;
  let loseCreation = true;
  let lostFirstRuleSave = false;
  let failSave = false;
  let costUpdated = false;
  let costUnavailable = false;
  const loginReady = Promise.withResolvers();
  let costReads = 0;
  const rolls = [{ count: 1, sides: 20, values: [12], reason: "Athletics" }];
  const answer =
    "**Athletics · 12 + 3 = 15 — success**\n\nYou pull yourself over the parapet. As you reach for Mara, the rope goes slack.\n\nBelow, she’s cut herself free. A moment later you see why. The guard at the foot of the wall has your father’s sword.\n\n*“Go,”* she mouths. *“I know him.”*";
  let stoppedTurn;
  let conflict;
  let unconfirmed;
  let historyGate;
  const manual = "Teach me the lighthouse signals.";
  const firstPart = "Two flashes mean";
  const nextPart = " a ship";
  const lastPart = " is approaching.";
  let continuationAttempts = 0;
  const journal = {
    world: {
      clock: 42912,
      combatRound: 2,
      scene: "gate",
      visits: [],
      entries: [
        {
          kind: "hero",
          id: "hero",
          name: "Finch",
          detail: "Keeper of the wall",
          stats: "HP 8/12",
          source: "turn",
        },
        {
          kind: "item",
          id: "potion",
          name: "Healing potion",
          detail: "Clear red glass",
          stats: "",
          holdings: { hero: 2 },
          source: "turn",
        },
        {
          kind: "place",
          id: "gate",
          name: "Sea gate",
          detail: "Broken lock",
          stats: "",
          source: "turn",
        },
      ],
    },
    latest: 2,
    checkpoint: 2,
    revision: 0,
    behind: false,
    choice: "live",
    edition: "5.2.1",
    draft: null,
  };
  let journalChecks = 0;
  await page.route("**/api/**", async (route) => {
    const req = route.request(),
      data = req.postDataJSON();
    const path = new URL(req.url()).pathname;
    if (path === "/api/session") {
      if (data?.action === "request") await loginReady.promise;
      if (data?.action === "verify") signedIn = true;
      if (data?.action === "logout") signedIn = false;
      return route.fulfill({ json: { email: signedIn ? email : null } });
    }
    assert.ok(signedIn);
    if (path === "/api/preferences") {
      if (preferenceFailed) return route.fulfill({ status: 503, json: { error: "Offline" } });
      if (data) preference = data.default_ruleset;
      return route.fulfill({ json: preference });
    }
    if (path.endsWith("/branch")) {
      const parent = games.find((g) => g.id === path.split("/").at(-2));
      assert.ok(logs.get(parent.id).at(-1).ending);
      const id = crypto.randomUUID();
      const hero = data.mode === "hero";
      games.unshift({ ...parent, id, title: hero ? "Next keeper" : "Earlier at the inn" });
      const copy = logs.get(parent.id).slice(0, hero ? undefined : 2);
      if (hero) copy[copy.length - 1] = { ...copy.at(-1), ending: false, successor: true };
      logs.set(id, copy);
      return route.fulfill({ json: { id, restart: false } });
    }
    if (path.endsWith("/journal")) {
      if (data?.action === "sync") journalChecks++;
      if (data?.action === "edit") {
        assert.equal(data.revision, journal.revision);
        if (journal.behind) assert.equal(data.repairAt, journal.nextCheck);
        Object.assign(
          journal.world.entries.find((e) => e.id === data.id),
          data.fields,
        );
        journal.revision++;
      }
      return route.fulfill({ json: journal });
    }
    if (path.endsWith("/rules")) {
      const current = games.find((c) => c.id === path.split("/").at(-2));
      const group = new URL(req.url()).searchParams.get("group");
      if (!current || (group && missingSource))
        return route.fulfill({ status: 404, json: { error: "Missing campaign" } });
      if (group) return route.fulfill({ json: { [group]: current[group] } });
      if (data) {
        if (data.rules_revision !== current.rules_revision)
          return route.fulfill({ status: 409, json: { error: "The campaign changed." } });
        Object.assign(current, data, { rules_revision: current.rules_revision + 1 });
        if (!calls && !lostFirstRuleSave) {
          lostFirstRuleSave = true;
          return route.fulfill({ status: 503, json: { error: "Lost rules response." } });
        }
      }
      const { ruleset, rules_revision, house_rules, custom_rules } = current;
      return route.fulfill({ json: { ruleset, rules_revision, house_rules, custom_rules } });
    }
    if (path === "/api/campaigns") {
      if (!data) return route.fulfill({ json: games });
      const existing = games.find((c) => c.id === data.id);
      if (existing) return route.fulfill({ json: existing });
      const game = { ...data, updated_at: new Date().toISOString() };
      games.unshift(game);
      logs.set(game.id, []);
      if (loseCreation) {
        loseCreation = false;
        return route.fulfill({ status: 503, json: { error: "Lost creation response." } });
      }
      return route.fulfill({ json: game });
    }
    if (path.endsWith("/cost")) {
      costReads++;
      if (costUnavailable) return route.fulfill({ status: 503, json: { error: "Unavailable" } });
      const current = games.find((c) => c.id === path.split("/").at(-2));
      assert.ok(current);
      if (current !== games.at(-1)) {
        return route.fulfill({
          json: { estimated_usd: null, incomplete: true, request_count: 0, recent: [] },
        });
      }
      const recent = [
        {
          id: 2,
          model: "gpt-6-luna",
          task: "title",
          estimated_usd: 0.000025,
          input_tokens: 202,
          cached_tokens: 0,
          output_tokens: 9,
        },
        {
          id: 1,
          model: "gpt-6.1-terra",
          task: "dm",
          estimated_usd: 0.0023,
          input_tokens: 1352,
          cached_tokens: 1289,
          output_tokens: 39,
        },
      ];
      return route.fulfill({
        json: {
          estimated_usd: costUpdated ? 0.031239 : 0.002325,
          incomplete: calls === 2,
          request_count: costUpdated ? 4 : 2,
          play: costUpdated
            ? {
                turnsPerHour: 20,
                perTurn: {
                  "gpt-6-luna": 0.00015,
                  "gpt-5.4-mini": 0.002,
                  "gpt-6.1-terra": 0.0035,
                  "gpt-6.2-sol": 0.007,
                  "gpt-6.3-astra": 0.028,
                },
              }
            : {
                turnsPerHour: null,
                perTurn: {
                  "gpt-6-luna": 0.00015,
                  "gpt-5.4-mini": 0.002,
                  "gpt-6.1-terra": 0.0035,
                  "gpt-6.2-sol": 0.007,
                  "gpt-6.3-astra": 0.028,
                },
              },
          recent,
        },
      });
    }
    const game = path.split("/").at(-1);
    const campaign = games.find((c) => c.id === game);
    if (req.method() === "DELETE") {
      assert.ok(campaign);
      if (failSave) return route.fulfill({ status: 503, json: { error: "Delete failed." } });
      games.splice(games.indexOf(campaign), 1);
      logs.delete(game);
      return route.fulfill({ json: { id: game } });
    }
    if (req.method() === "PATCH") {
      if (failSave) return route.fulfill({ status: 503, json: { error: "test save failed" } });
      if (data.title) {
        campaign.title = data.title;
        campaign.manual_title = true;
        return route.fulfill({ json: campaign });
      }
      campaign.dm_model = data.dm_model;
      return route.fulfill({ json: { dm_model: campaign.dm_model } });
    }
    const history = logs.get(game);
    if (!data) {
      await historyGate?.promise;
      return route.fulfill({ json: history });
    }
    if (data.turn === stoppedTurn && stoppedTurn) assert.equal(data.shorter, true);
    else assert.equal(data.shorter, undefined);
    assert.equal(data.rules_revision, campaign.rules_revision);
    if (data.action === "I check the door.") {
      if (!unconfirmed) {
        unconfirmed = data.turn;
        return route.fulfill({ status: 503, json: { error: "Not connected." } });
      }
      assert.equal(data.turn, unconfirmed);
    }
    calls++;
    const player = {
      role: "user",
      turn_id: data.turn,
      content: data.action,
      rolls: [],
      status: "complete",
    };
    const reply = {
      role: "assistant",
      dm_model: history.at(-1)?.status === "pending" ? history.at(-1).dm_model : campaign.dm_model,
      turn_id: data.turn,
      rolls,
      status: "complete",
      content: answer,
    };
    const send = (events) =>
      route.fulfill({
        contentType: "application/x-ndjson",
        body: events.map((e) => JSON.stringify(e) + "\n").join(""),
      });
    if (data.action === "Continue combat in initiative order until I can make a decision.") {
      Object.assign(reply, {
        ending: true,
        ruleset: "d20",
        content: "The last hero dies.\n\n## Epilogue\n\nThe lamp stays lit.",
      });
      history.push(player, reply);
      return send([
        { type: "started", model: reply.dm_model },
        { type: "text", text: reply.content },
        {
          type: "rules",
          mode: "d20",
          revision: campaign.rules_revision,
          proposal: null,
          text: null,
          ending: true,
        },
        { type: "done" },
      ]);
    }
    if (data.action === "Give me a mystery without stats." || data.decision) {
      if (data.decision) {
        assert.equal(history.at(-1).turn_id, data.previous);
        assert.equal(history.at(-1).proposed_ruleset, "story");
        if (data.decision === "switch") {
          campaign.ruleset = "story";
          campaign.rules_revision++;
        }
      }
      reply.content = data.decision ? "The gate creaks open." : "Switch to No rules?";
      reply.rolls = [];
      reply.proposed_ruleset = data.decision ? null : "story";
      reply.rules_revision = campaign.rules_revision;
      history.push(player, reply);
      return send([
        { type: "started", model: reply.dm_model },
        { type: "text", text: reply.content },
        {
          type: "rules",
          mode: campaign.ruleset,
          revision: campaign.rules_revision,
          proposal: reply.proposed_ruleset,
          text: null,
        },
        { type: "done" },
      ]);
    }
    if (data.action === manual) {
      const pending = history.at(-1);
      if (pending.status !== "pending") {
        assert.equal(data.continueFrom, undefined);
        history.push(player, { ...reply, rolls: [], content: firstPart, status: "pending" });
        return send([{ type: "text", text: firstPart }, { type: "paused" }]);
      }
      assert.equal(data.turn, pending.turn_id);
      assert.equal(data.continueFrom, pending.content.length);
      if (++continuationAttempts === 1) {
        // The browser saw more words, but the server still has only the first part.
        return send([{ type: "text", text: firstPart + " an unsaved ending." }]);
      }
      if (continuationAttempts === 2) {
        // Another tab already continued to a second pause before this click arrived.
        pending.content += nextPart;
        return send([{ type: "error", message: "The saved reply changed." }]);
      }
      Object.assign(pending, { content: pending.content + lastPart, status: "complete" });
      // The final save succeeds, but the stream breaks before the done event.
      return send([{ type: "text", text: pending.content }]);
    }
    if (data.action === "I dodge.") {
      if (history.at(-1)?.turn_id !== data.turn) {
        history.push(player, {
          ...reply,
          rolls: [{ ...rolls[0], values: [19] }],
          status: "pending",
          content: "",
        });
        return route.fulfill({ status: 503, json: { error: "Response lost." } });
      }
      Object.assign(history.at(-1), { status: "complete", content: "You dodge." });
      return send([
        { type: "started", model: reply.dm_model },
        { type: "text", text: "You dodge." },
        { type: "done" },
      ]);
    }
    if (data.action === "I check the door.") {
      conflict = crypto.randomUUID();
      history.push(
        { ...player, turn_id: conflict, content: "I look up." },
        { ...reply, turn_id: conflict, status: "pending", content: "" },
      );
      return route.fulfill({ status: 409, json: { error: "The campaign changed." } });
    }
    if (conflict && data.turn === conflict) {
      assert.equal(data.action, "I look up.");
      history.splice(-2);
    }
    if (calls === 2) {
      stoppedTurn = data.turn;
      history.push(player, { ...reply, status: "pending", content: "" });
      return send([
        { type: "started", model: reply.dm_model },
        { type: "roll", roll: rolls[0] },
        { type: "text", text: "You pull" },
        { type: "error", message: "Connection lost." },
      ]);
    }
    if (calls === 3) {
      assert.equal(data.turn, stoppedTurn);
      assert.equal(reply.dm_model, "gpt-6.1-terra");
      history.splice(-2);
    }
    history.push(player, reply);
    if (calls === 1) campaign.title = "The Saltwatch Wall";
    return send([
      { type: "started", model: reply.dm_model },
      { type: "roll", roll: rolls[0] },
      { type: "text", text: answer },
      { type: "done" },
      ...(calls === 1 ? [{ type: "title", title: campaign.title }] : []),
    ]);
  });
  const snap = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: ".test-output/" + name + ".png", animations: "disabled" });
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
  };
  const button = (name) => page.getByRole("button", { name, exact: true });
  const settings = button("Campaign settings");
  const announcement = page.getByText("A new reply from the Dungeon Master is ready.");
  const optionsFor = (title) => button("Campaign options for " + title);
  const total = page.getByRole("region", { name: "Campaign spending" }).locator("[aria-live]");
  const radio = (name) => page.getByRole("radio", { name, exact: true });
  await page.goto(base);
  await page.getByLabel("Email address").fill(email);
  const tagline = "Does every door have a key?";
  assert.ok(await page.getByText(tagline, { exact: true }).isVisible());
  assert.equal(await page.locator('meta[name="description"]').getAttribute("content"), tagline);
  await button("Send sign-in code").click();
  assert.equal(await page.getByLabel("Email address").isEditable(), false);
  loginReady.resolve();
  await page.getByLabel("Sign-in code", { exact: true }).fill("12345678");
  await button("Sign in").click();
  const editor = page.getByRole("textbox", { name: "Message the Dungeon Master" });
  const readyEditor = page.getByRole("textbox", {
    name: "Message the Dungeon Master",
    disabled: false,
  });
  await editor.waitFor();
  await snap("welcome");
  await button("Coastal mystery").click();
  assert.match(await editor.inputValue(), /Saltwatch/);
  await editor.fill("I climb the sea wall and haul my guide up after me.");
  const picker = page.getByRole("button", { name: /^RPG ruleset/ });
  const selectMode = async (name) => {
    await button(name).click();
    await button(name).and(page.locator('[aria-pressed="true"]')).waitFor();
  };
  const ruleText = page.getByRole("textbox", { name: "Custom rules", exact: true });
  const firstRule = "Stealth succeeds on a 4 or higher on a d6.";
  const houseRule = "Restore spell slots after each floor.";
  const houseText = page.getByRole("textbox", { name: "Open d20 house rules", exact: true });
  const startButton = button("Open d20");
  await startButton.press("Enter");
  await button("Edit Open d20 house rules").click();
  await houseText.fill(houseRule);
  await button("Save rules").click();
  await selectMode("Custom rules");
  await selectMode("DM suggests");
  await snap("grouped-rules");
  await button("Edit Custom rules").click();
  await ruleText.fill(firstRule);
  await button("Save rules").click();
  await button("Edit Custom rules").waitFor();
  await page.keyboard.press("Escape");
  const draftMode = button("Custom · DM suggests");
  await draftMode.waitFor();
  assert.ok(await draftMode.evaluate((el) => el === document.activeElement));
  await draftMode.click();
  assert.equal(await button("DM suggests").getAttribute("aria-pressed"), "true");
  await selectMode("You decide");
  await button("Edit Custom rules").click();
  await ruleText.fill("Original draft rule.");
  await button("Save rules").click();
  await button("Close settings").click();
  await settings.click();
  await page.getByText("$0.00", { exact: true }).waitFor();
  await page.getByText(/Example cost per turn/).waitFor();
  assert.deepEqual(await page.locator("fieldset small").allTextContents(), [
    "$0.0006/turn",
    "$0.0049/turn",
    "$0.0063/turn",
    "$0.0125/turn",
    "$0.05/turn",
  ]);
  assert.equal(await page.getByText(/per 1M tokens/).count(), 0);
  assert.equal(costReads, 0);
  assert.equal(await page.getByRole("radio").count(), 5);
  assert.ok(await radio("GPT-6.2 Sol").isChecked());
  await radio("GPT-6.1 Terra").check();
  await page.keyboard.press("Escape");
  assert.match(await editor.inputValue(), /sea wall/);
  await editor.press("Enter");
  await page.getByText("Lost creation response.", { exact: true }).waitFor();
  assert.equal(games[0].ruleset, "player");
  assert.equal(games[0].custom_rules, "Original draft rule.");
  await button("Custom · You decide").click();
  await selectMode("DM suggests");
  await button("Edit Custom rules").click();
  await ruleText.fill(firstRule);
  await button("Save rules").click();
  await button("Close settings").click();
  await draftMode.waitFor();
  assert.match(await editor.inputValue(), /sea wall/);
  await editor.press("Enter");
  await page.getByText("Lost rules response.", { exact: true }).waitFor();
  assert.equal(calls, 0);
  assert.equal(games[0].custom_rules, firstRule);
  assert.equal(games[0].ruleset, "suggest");
  games[0].custom_rules = "Other tab's edit";
  games[0].rules_revision++;
  await editor.press("Enter");
  await page.getByText(/Other tab's edit/).waitFor();
  assert.equal(calls, 0);
  assert.ok(await button("Send message").isDisabled());
  await button("Keep draft rules").click();
  assert.match(await editor.inputValue(), /sea wall/);
  await editor.press("Enter");
  await page.getByText(/she mouths/).waitFor();
  assert.equal(games.length, 1);
  await page.getByRole("heading", { name: "The Saltwatch Wall" }).waitFor();
  await announcement.waitFor({ state: "attached" });
  assert.equal(games[0].dm_model, "gpt-6.1-terra");
  assert.equal(games[0].ruleset, "suggest");
  assert.equal(games[0].custom_rules, firstRule);
  assert.equal(preference, "d20");
  await snap("conversation");
  await button("Campaign journal").click();
  await page.getByText("Day 1 · 11:55:12 AM", { exact: true }).waitFor();
  await page.getByText("Round 2", { exact: true }).waitFor();
  await page.getByText("Inventory · Healing potion × 2").waitFor();
  await button("Items").click();
  await button("Edit Healing potion").click();
  await page.getByRole("spinbutton", { name: "Finch" }).fill("3");
  await button("Save changes").click();
  await page.getByText("Finch × 3").waitFor();
  await snap("journal");
  await button("Close journal").click();
  assert.equal(journalChecks, 1);
  assert.equal(calls, 1);
  assert.equal(costReads, 0);
  await settings.click();
  await total.getByText("$0.0023", { exact: true }).waitFor();
  await page.getByText("$0.028/turn", { exact: true }).waitFor();
  await snap("campaign-settings");
  await page.getByText(/Cost log · 2 requests/).click();
  await page.getByText("1,352 in · 1,289 cached · 39 out").waitFor();
  await page.getByText("<$0.0001", { exact: true }).waitFor();
  assert.equal(
    await page.getByRole("link", { name: "Download full CSV" }).getAttribute("href"),
    "/api/campaigns/" + games[0].id + "/cost?format=csv",
  );
  await snap("campaign-cost-log");
  await page.getByText(/Cost log · 2 requests/).click();
  failSave = true;
  await radio("GPT-6 Luna").click();
  await page.getByRole("alert").filter({ hasText: "Couldn’t save" }).waitFor();
  await snap("settings-error");
  assert.ok(await radio("GPT-6.1 Terra").isChecked());
  failSave = false;
  await button("Close settings").click();
  costUnavailable = true;
  await settings.click();
  await page.getByText(/Couldn’t load estimates/).waitFor();
  assert.deepEqual(await page.locator("fieldset small").allTextContents(), Array(5).fill("—"));
  costUnavailable = false;
  await button("Close settings").click();
  await editor.fill("What do I see?");
  await optionsFor("The Saltwatch Wall").click();
  await button("Rename").waitFor();
  await snap("campaign-options");
  await button("Rename").click();
  const name = page.getByRole("textbox", { name: "Campaign name" });
  await name.waitFor();
  assert.equal(await name.inputValue(), "The Saltwatch Wall");
  await name.fill("   ");
  assert.ok(await button("Save").isDisabled());
  await name.fill("  The Last Watch  ");
  await snap("rename-campaign");
  failSave = true;
  await button("Save").click();
  await page.getByText("test save failed").waitFor();
  assert.equal(games[0].title, "The Saltwatch Wall");
  failSave = false;
  await name.press("Enter");
  await page.getByRole("heading", { name: "The Last Watch" }).waitFor();
  assert.equal(await editor.inputValue(), "What do I see?");
  assert.equal(games[0].dm_model, "gpt-6.1-terra");
  assert.equal(games[0].title, "The Last Watch");
  await button("Send message").click();
  await button("Retry turn").waitFor();
  const shorter = button("Retry with a shorter reply");
  await shorter.waitFor();
  assert.equal(await button("Continue reply").count(), 0);
  assert.equal(await page.getByText("You pull", { exact: true }).count(), 0);
  assert.equal(await announcement.count(), 0);
  await settings.click();
  await page.getByText(/Partial total/).waitFor();
  await picker.click();
  assert.equal(await button("No rules").isDisabled(), true);
  await button("Back to campaign settings").click();
  const initialReads = costReads;
  await page.waitForResponse((r) => r.url().endsWith("/cost") && costReads > initialReads);
  await radio("GPT-6.3 Astra").check();
  await page.getByText(/Retries keep/).waitFor();
  await button("Close settings").click();
  await page.reload();
  await page.getByText("This reply didn’t finish.", { exact: true }).waitFor();
  await button("Retry turn").waitFor();
  await shorter.waitFor();
  assert.equal(calls, 2);
  await settings.click();
  assert.ok(await radio("GPT-6.3 Astra").isChecked());
  await page.keyboard.press("Escape");
  await shorter.click();
  await page
    .getByText(/she mouths/)
    .nth(1)
    .waitFor();
  assert.equal(await page.locator("details").count(), 2);
  await announcement.waitFor({ state: "attached" });
  await button("New campaign").click();
  await button("Tavern intrigue").waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  await snap("welcome-mobile");
  await settings.click();
  assert.ok(await radio("GPT-6.2 Sol").isChecked());
  await radio("GPT-6 Luna").check();
  await snap("settings-mobile");
  await button("Close settings").click();
  await button("Open campaigns").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "The Last Watch", exact: true })
    .click();
  await page
    .getByText(/she mouths/)
    .nth(1)
    .waitFor();
  await snap("mobile-thread");
  await button("Campaign journal").click();
  await page.getByText("Round 2", { exact: true }).waitFor();
  await page.getByText("Inventory · Healing potion × 3").waitFor();
  await page.getByRole("searchbox", { name: "Search journal" }).fill("broken lock");
  await page.getByRole("heading", { name: "Sea gate" }).waitFor();
  await snap("journal-mobile");
  await button("Close journal").click();
  // Slow the next simulated response so the reader can scroll back during a turn.
  await page.evaluate(() => {
    const request = window.fetch;
    window.fetch = async (...args) => {
      const response = await request(...args);
      if (!response.headers.get("content-type")?.includes("ndjson")) return response;
      window.fetch = request;
      const text = await response.text();
      return new Response(
        new ReadableStream({
          start(controller) {
            const encoder = new TextEncoder();
            controller.enqueue(
              encoder.encode(
                JSON.stringify({ type: "started", model: "gpt-6.3-astra" }) +
                  "\n" +
                  JSON.stringify({ type: "text", text: "A bell rings." }) +
                  "\n",
              ),
            );
            window.releaseEnding = () => {
              controller.enqueue(encoder.encode(text));
              controller.close();
            };
          },
        }),
        { headers: response.headers },
      );
    };
  });
  await editor.fill("I wait.");
  await button("Send message").click();
  await page.getByText("A bell rings.").waitFor();
  assert.equal(await announcement.count(), 0);
  await page.locator(".thread").evaluate((el) => {
    el.scrollTop = 0;
  });
  await button("Jump to latest").waitFor();
  await settings.click();
  await total.getByText("$0.0023", { exact: true }).waitFor();
  await page.getByText(/Cost log · 2 requests/).click();
  await snap("cost-log-mobile");
  await page.getByText(/Cost log · 2 requests/).click();
  assert.ok(await radio("GPT-6.3 Astra").isChecked());
  await radio("GPT-6.2 Sol").check();
  await page.getByText("GPT-6.2 Sol will run the next turn.").waitFor();
  costUpdated = true;
  await page.evaluate(() => window.releaseEnding());
  await page.getByText("$0.0312", { exact: true }).waitFor();
  await announcement.waitFor({ state: "attached" });
  await page.getByText(/recent pace is about 20 turns per hour/).waitFor();
  assert.deepEqual(await page.locator("fieldset small").allTextContents(), [
    "<$0.01/hr",
    "$0.04/hr",
    "$0.07/hr",
    "$0.14/hr",
    "$0.56/hr",
  ]);
  await snap("hourly-estimates-mobile");
  await button("Close settings").click();
  await page
    .getByText(/she mouths/)
    .nth(2)
    .waitFor();
  assert.equal(await page.locator(".thread").evaluate((el) => el.scrollTop), 0);
  await button("Jump to latest").click();
  await button("Jump to latest").waitFor({ state: "hidden" });
  await button("New campaign").click();
  await button("Tavern intrigue").waitFor();
  await editor.fill("I step into the tavern.");
  const beforeCopy = calls;
  await startButton.click();
  await selectMode("Custom rules");
  await selectMode("DM decides");
  await button("Edit Custom rules").click();
  const source = page.getByLabel("Copy from campaign");
  await ruleText.fill("Bring a lantern.");
  missingSource = true;
  await source.selectOption(games[0].id);
  await page.getByText(/Couldn’t load these rules/).waitFor();
  assert.equal(await ruleText.inputValue(), "Bring a lantern.");
  missingSource = false;
  await source.selectOption("");
  await source.selectOption(games[0].id);
  await page.getByText(firstRule, { exact: true }).waitFor();
  await snap("copy-rules-mobile");
  await ruleText.fill("a".repeat(4000));
  assert.ok(await button("Add to draft").isDisabled());
  await ruleText.fill("Bring a lantern.");
  await button("Add to draft").click();
  assert.equal(await ruleText.inputValue(), "Bring a lantern.\n" + firstRule);
  await button("Discard").click();
  await button("Edit Custom rules").click();
  assert.equal(await ruleText.inputValue(), "");
  await source.selectOption(games[0].id);
  await button("Add to draft").click();
  const laterRule = firstRule.replace("4", "5");
  await ruleText.fill(laterRule);
  await button("Save rules").click();
  await button("Close settings").click();
  assert.equal(calls, beforeCopy);
  assert.equal(await editor.inputValue(), "I step into the tavern.");
  await button("Send message").click();
  await page.getByText(/she mouths/).waitFor();
  assert.equal(games[0].dm_model, "gpt-6-luna");
  assert.equal(games[0].custom_rules, laterRule);
  assert.equal(games[1].custom_rules, firstRule);
  assert.equal(games[1].dm_model, "gpt-6.2-sol");
  await page.reload();
  await settings.click();
  await page.getByText("No cost data for past requests.").waitFor();
  await page.getByText("$0.05/turn", { exact: true }).waitFor();
  assert.ok(await radio("GPT-6 Luna").isChecked());
  await picker.click();
  assert.equal(await button("DM decides").getAttribute("aria-pressed"), "true");
  await button("Edit Open d20 house rules").click();
  assert.equal(await houseText.inputValue(), "");
  await source.selectOption(games[1].id);
  await button("Add to draft").click();
  assert.equal(await houseText.inputValue(), houseRule);
  await button("Save rules").click();
  await button("Edit Custom rules").click();
  await ruleText.fill("My draft");
  games[0].rules_revision++;
  games[0].custom_rules = "New rule from another tab";
  await button("Save rules").click();
  await page.getByText("New rule from another tab", { exact: true }).waitFor();
  assert.equal(await ruleText.inputValue(), "My draft");
  assert.ok(await button("Save rules").isDisabled());
  await button("Keep my draft").click();
  await button("Save rules").click();
  await button("Edit Custom rules").waitFor();
  assert.equal(games[0].custom_rules, "My draft");
  await selectMode("Open d20");
  await selectMode("Account default");
  await selectMode("Custom rules");
  await selectMode("DM suggests");
  await button("Close settings").click();
  assert.equal(preference, "suggest");
  assert.equal(games[0].ruleset, "d20");
  const conflictPitch = "Give me a mystery without stats.";
  await editor.fill(conflictPitch);
  await button("Send message").click();
  await button("Keep Open d20 and continue").click();
  await page.getByText("The gate creaks open.", { exact: true }).waitFor();
  assert.equal(games[0].ruleset, "d20");
  await editor.fill(conflictPitch);
  await button("Send message").click();
  const accept = button("Switch to No rules and continue");
  await accept.waitFor();
  await page.reload();
  await accept.waitFor();
  await snap("switch-rules-mobile");
  await accept.click();
  await page.getByText("The gate creaks open.", { exact: true }).nth(1).waitFor();
  assert.equal(games[0].ruleset, "story");
  assert.equal(games[0].house_rules, houseRule);
  assert.equal(await accept.count(), 0);
  assert.equal(games[0].custom_rules, "My draft");
  await editor.fill("I listen closely.");
  const currentGame = games[0].id;
  const currentName = games[0].title;
  await button("Open campaigns").click();
  await optionsFor("The Last Watch").click();
  await button("Delete").waitFor();
  await snap("campaign-options-mobile");
  await button("Delete").click();
  await button("Delete campaign").waitFor();
  await snap("delete-campaign-mobile");
  await button("Cancel").click();
  assert.equal(games.length, 2);
  await optionsFor("The Last Watch").click();
  await button("Delete").click();
  failSave = true;
  await button("Delete campaign").click();
  await page.getByText("Delete failed.").waitFor();
  assert.equal(games.length, 2);
  failSave = false;
  await button("Delete campaign").click();
  await optionsFor("The Last Watch").waitFor({ state: "hidden" });
  assert.equal(games.length, 1);
  assert.equal(games[0].id, currentGame);
  await button("Close sidebar").click();
  assert.equal(await editor.inputValue(), "I listen closely.");
  await page.getByRole("heading", { name: currentName, exact: true }).waitFor();
  await button("Open campaigns").click();
  await optionsFor(currentName).click();
  await button("Rename").click();
  await name.fill("The Singing Crow");
  await button("Save").click();
  await optionsFor("The Singing Crow").waitFor();
  await button("Close sidebar").click();
  await page.getByRole("heading", { name: "The Singing Crow" }).waitFor();
  await editor.fill("I check the door.");
  historyGate = Promise.withResolvers();
  await button("Send message").click();
  await page.getByText("Not connected.", { exact: true }).waitFor();
  assert.ok(await editor.isDisabled());
  historyGate.resolve();
  await readyEditor.waitFor();
  assert.equal(await editor.inputValue(), "I check the door.");
  await button("Send message").click();
  await page.getByText("I look up.", { exact: true }).waitFor();
  await button("Retry turn").click();
  await readyEditor.waitFor();
  assert.equal(await editor.inputValue(), "I check the door.");
  await editor.fill("I dodge.");
  await button("Send message").click();
  await page.getByText("Response lost.", { exact: true }).waitFor();
  await shorter.waitFor();
  await snap("retry-mobile");
  await button("Retry turn").click();
  await page.getByText("You dodge.", { exact: true }).waitFor();
  await page.locator("details.rolls summary").getByText("1d20 · 19", { exact: true }).waitFor();

  const beforeManual = calls;
  await editor.fill(manual);
  await button("Send message").click();
  await button("Continue reply").waitFor();
  assert.equal(await announcement.count(), 0);
  assert.equal(await shorter.count(), 0);
  await snap("continue-mobile");
  await page.reload();
  await page.getByText(firstPart, { exact: true }).waitFor();
  assert.equal(calls, beforeManual + 1);
  await button("Continue reply").click();
  await page.getByText(/interrupted/).waitFor();
  await page.getByText(firstPart, { exact: true }).waitFor();
  assert.equal(await button("Retry turn").count(), 0);
  await button("Continue reply").click();
  await page.getByText(firstPart + nextPart, { exact: true }).waitFor();
  assert.equal(await announcement.count(), 0);
  historyGate = Promise.withResolvers();
  await button("Continue reply").click();
  await page.getByText(firstPart + nextPart + lastPart, { exact: true }).waitFor();
  await page.getByText(/interrupted/).waitFor();
  assert.ok(await editor.isDisabled());
  historyGate.resolve();
  await readyEditor.waitFor();
  assert.equal(await page.getByText(/interrupted/).count(), 0);
  assert.equal(await announcement.count(), 1);
  assert.equal(await page.getByText(manual, { exact: true }).count(), 1);
  assert.equal(calls, beforeManual + 4);

  // Reconnect refreshes the library and reveals a creation whose response was lost.
  await page.setViewportSize({ width: 1360, height: 820 });
  await button("New campaign").click();
  await draftMode.waitFor();
  loseCreation = true;
  await editor.fill("The Silent Bridge");
  await button("Send message").click();
  await page.getByText("Lost creation response.", { exact: true }).waitFor();
  const bridge = games[0];
  await page.route("**/api/campaigns/" + currentGame, (route) => route.abort(), { times: 1 });
  await button("The Singing Crow").click();
  await button("Reconnect").click();
  await button(bridge.title).click();
  await page.getByRole("heading", { name: bridge.title }).waitFor();
  await button("New campaign").click();
  await draftMode.click();
  await selectMode("Open d20");
  await button("Close settings").click();
  await editor.fill("The Copper Spire");
  await button("Send message").click();
  await page.getByText(/she mouths/).waitFor();
  assert.notEqual(games[0].id, bridge.id);
  assert.equal(games[0].dm_model, "gpt-6.2-sol");
  assert.equal(games[0].ruleset, "d20");
  assert.equal(bridge.ruleset, "suggest");
  assert.equal(logs.get(bridge.id).length, 0);
  for (const title of [bridge.title, "The Copper Spire"]) {
    await optionsFor(title).click();
    await button("Delete").click();
    await button("Delete campaign").click();
    await optionsFor(title).waitFor({ state: "hidden" });
  }
  await button("The Singing Crow").click();
  await page.getByText("You dodge.", { exact: true }).waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.reload();
  await button("Open campaigns").click();
  await optionsFor("The Singing Crow").click();
  await button("Delete").click();
  await button("Delete campaign").click();
  await button("Tavern intrigue").waitFor();
  assert.equal(new URL(page.url()).hash, "");
  assert.equal(await editor.inputValue(), "");
  assert.equal(logs.size, 0);
  await draftMode.waitFor();

  // Opening an old handoff costs nothing. The last hero is down but alive.
  const oldGame = crypto.randomUUID();
  games.push({
    id: oldGame,
    title: "The last light",
    updated_at: new Date().toISOString(),
    dm_model: "gpt-6.2-sol",
    ruleset: "d20",
    rules_revision: 0,
    house_rules: "",
    custom_rules: "",
  });
  const exchange = (action, content) => {
    const common = { turn_id: crypto.randomUUID(), ruleset: "d20", rolls: [], status: "complete" };
    return [
      { ...common, role: "user", content: action },
      { ...common, role: "assistant", content },
    ];
  };
  logs.set(oldGame, [
    ...exchange("Rest.", "You rest at the inn."),
    ...exchange(
      "Stand guard.",
      "**Round 3**\n\n0/12 HP, one death-save failure. The keeper is beside you, and up next.",
    ),
  ]);
  const beforeDeath = calls;
  const reopen = async () => {
    await page.goto(base + "/#" + oldGame);
    await page.reload();
  };
  await reopen();
  await button("Continue combat").waitFor();
  for (const ending of [
    "You fall unconscious at 0/12 HP. The keeper uncorks the potion and tips it between your lips.",
    "The foe closes in. Combat continues.",
  ]) {
    logs.get(oldGame).at(-1).content = ending;
    await page.reload();
    await button("Continue combat").waitFor();
  }
  assert.equal(calls, beforeDeath);
  assert.equal(await editor.getAttribute("placeholder"), "Ask the Dungeon Master…");
  await editor.fill("How many saves?");
  assert.equal(await button("Continue combat").count(), 0);
  await editor.fill("");
  await button("Continue combat").click();
  await button("Return to last safe point").waitFor();
  await page.getByText("The lamp stays lit.").waitFor();
  assert.equal(await editor.count(), 0);
  await page.reload();
  await button("Continue with a new hero").waitFor();
  await snap("epilogue-mobile");
  await button("Continue with a new hero").click();
  await page.getByPlaceholder("Who will take up the story?").waitFor();
  assert.notEqual(new URL(page.url()).hash, "#" + oldGame);
  await page.setViewportSize({ width: 1360, height: 820 });
  await reopen();
  await button("Return to last safe point").waitFor();
  await snap("epilogue");
  await button("Return to last safe point").click();
  await page.getByRole("heading", { name: "Earlier at the inn" }).waitFor();
  await editor.waitFor();
  assert.equal(await page.getByText("The lamp stays lit.").count(), 0);
  Object.assign(journal, { behind: true, latest: 8, nextCheck: 4 });
  await page.reload();
  await button("Campaign journal").click();
  await button("Items").click();
  await button("Edit Healing potion").click();
  await page.getByRole("checkbox", { name: /oldest unchecked turn/ }).check();
  await page.getByRole("spinbutton", { name: "Finch" }).fill("2");
  await button("Save changes").click();
  await page.getByText("Finch × 2").waitFor();
  await button("Close journal").click();
  journal.behind = false;
  await reopen();
  await button("Start a new campaign").click();
  await button("Tavern intrigue").waitFor();
  assert.equal(calls, beforeDeath + 1);
  assert.equal(logs.get(oldGame).at(-1).ending, true);
  games.length = 0;
  logs.clear();
  await page.setViewportSize({ width: 375, height: 812 });
  preferenceFailed = true;
  await page.reload();
  await editor.fill("An unsent adventure.");
  await button("Choose rules").click();
  assert.ok(await button("Send message").isDisabled());
  await page.setViewportSize({ width: 320, height: 660 });
  await snap("rules-preference-failure");
  preferenceFailed = false;
  await button("retry").click();
  await button("DM suggests").waitFor();
  await button("Close settings").click();
  await draftMode.waitFor();
  assert.equal(await editor.inputValue(), "An unsent adventure.");
  await button("Tavern intrigue").waitFor();
  await button("Open campaigns").click();
  await page.getByRole("dialog").getByText("Your adventures will appear here.").waitFor();
  await page.getByRole("dialog").getByRole("button", { name: "Sign out" }).click();
  await page.getByLabel("Email address").waitFor();
  assert.equal(games.length, 0);
  assert.deepEqual(errors, []);
  console.log(
    "Passed sign-in, ruleset preferences, campaign overrides, copy and edit, conflict recovery, switch confirmations, model choices, campaign costs, live refresh, cost log, failed save, automatic title, interruption, reload, retry, mid-turn model switch, independent campaigns, rename, cancel, delete, mobile navigation and sign-out",
  );
} catch (error) {
  await page
    ?.screenshot({ path: ".test-output/failure.png", timeout: 5000 })
    .catch((cause) => console.warn("Could not capture the failing page.", cause));
  throw error;
} finally {
  await browser.close();
}
