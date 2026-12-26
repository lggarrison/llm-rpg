// Run explicitly. These fictional exchanges use paid requests, never hosted records.
import { checkExchange, type Job } from "../lib/journal-check";
import { applyTurn, view, type World } from "../lib/world";
import type { Usage } from "../lib/usage";

const world: World = {
  clock: 0,
  visits: [],
  entries: [
    { id: "hero", kind: "hero", name: "Finch", source: "start", detail: "Apprentice", stats: "" },
    {
      id: "mara",
      kind: "person",
      name: "Mara",
      source: "start",
      detail: "Keeper",
      stats: "",
      secret: "The hidden latch is behind the chart.",
    },
    {
      id: "potion",
      kind: "item",
      name: "Healing potion",
      source: "start",
      detail: "Red glass",
      stats: "",
      holdings: { hero: 2 },
    },
  ],
};
async function run() {
  const usages: Usage[] = [];
  const cases = [
    {
      action: "Give Mara one of my healing potions.",
      content: "Mara accepts one potion and slips it into her bag. You have one left.",
      hero: 1,
      mara: 1,
    },
    {
      action: "Offer Mara a potion.",
      content: "Mara refuses the offer. Both potions stay in your pack.",
      hero: 2,
      mara: 0,
    },
    {
      action: "Did I leave a potion behind?",
      content: "You still carry both potions. Nothing was left behind.",
      hero: 2,
      mara: 0,
    },
    {
      action: "Is there a latch?",
      content: "Mara shrugs. You haven't found anything yet.",
      hero: 2,
      mara: 0,
    },
  ];
  for (const [i, c] of cases.entries()) {
    const job: Job = {
      world,
      token: "test",
      revision: 0,
      action: c.action,
      reply: {
        turn_id: "case-" + i,
        position: i + 1,
        ruleset: "d20",
        rolls: [],
        content: c.content,
      },
      sources: [],
    };
    const start = Date.now();
    const changes = await checkExchange(job, false, async () => (u) => {
      usages.push(u);
    });
    let result;
    try {
      result = view(applyTurn(world, { ...job.reply, action: c.action }, changes));
    } catch {
      console.error({ case: i + 1, changes });
      process.exitCode = 1;
      continue;
    }
    const stock = result.entries.find((e) => e.id === "potion")!.holdings!;
    const pass =
      stock.hero === c.hero &&
      (stock.mara ?? 0) === c.mara &&
      !JSON.stringify(result).includes("behind the chart") &&
      result.entries.length === 3;
    console.log({
      case: i + 1,
      pass,
      ms: Date.now() - start,
      usd: usages.at(-1)?.estimated_usd,
      stock,
      updates: changes.entries.length,
    });
    if (!pass) process.exitCode = 1;
  }
}
run().catch((e) => {
  console.error(e.status ?? e.name, e.code ?? "Journal check failed");
  process.exitCode = 1;
});
