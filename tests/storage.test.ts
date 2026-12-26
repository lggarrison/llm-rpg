import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

async function setup(db: PGlite, owner: string, other: string, beforeUpgrade = "") {
  const migrations = (await readdir("supabase/migrations"))
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const sql = (
    await Promise.all(
      migrations.map(
        async (f) =>
          (f.endsWith("_campaign_rules.sql") ? beforeUpgrade : "") +
          (await readFile("supabase/migrations/" + f, "utf8")),
      ),
    )
  ).join("\n");
  await db.exec(`
      create role authenticated;
      create role anon;
      create schema auth;
      create table auth.users(id uuid primary key);
      insert into auth.users values ('${owner}'), ('${other}');
      create function auth.uid() returns uuid language sql stable as
        $$ select current_setting('app.uid')::uuid $$;
      grant usage on schema auth to authenticated;
      ${sql}
      set role authenticated;
      set app.uid = '${owner}';
    `);
}

test("private transcripts, exclusive turns, durable dice and safe retries", async () => {
  const db = new PGlite();
  const owner = randomUUID(),
    other = randomUUID(),
    game = randomUUID(),
    turn = randomUUID();
  try {
    await setup(db, owner, other);
    await db.exec(
      `insert into public.campaigns(id,title,dm_model) values ('${game}', 'Saltwatch', 'gpt-5.4-mini');`,
    );
    const cost = async (id = game) =>
      (
        await db.query<{
          estimated_usd: string | null;
          request_count: number;
          incomplete: boolean;
          recent: { task: string }[];
        }>("select * from public.mistlock_cost($1)", [id])
      ).rows[0];
    assert.deepEqual(await cost(), {
      estimated_usd: null,
      request_count: 0,
      incomplete: false,
      recent: [],
    });
    const begin = async (id: string, previous: string | null = null) => {
      const result = await db.query<{ state: string }>(
        "select public.mistlock_begin($1,$2,'Climb',$3,$4) as state",
        [game, id, randomUUID(), previous],
      );
      return result.rows[0].state;
    };
    assert.equal(await begin(turn), "ready");
    const remove = () => db.query("delete from campaigns where id=$1 returning id", [game]);
    await assert.rejects(remove(), /finishing a turn/);
    assert.equal(await begin(turn), "busy");
    assert.equal(await begin(randomUUID()), "stale");
    await assert.rejects(db.exec("update campaigns set dm_model='not-a-model'"), /invalid input/);
    await db.exec("update campaigns set dm_model='gpt-6.3-astra', title='Saltwatch at Midnight'");
    await assert.rejects(
      db.exec("update messages set dm_model='gpt-6.3-astra'"),
      /permission denied/,
    );
    await db.exec(
      `update messages set rolls='[{"values":[12]},{"values":[3]}]', started_at='epoch' where status='pending'`,
    );
    assert.equal(await begin(turn), "ready");
    const history = await db.query("select role,rolls,dm_model from messages order by position");
    assert.deepEqual(history.rows, [
      { role: "user", rolls: [], dm_model: null },
      { role: "assistant", rolls: [{ values: [12] }, { values: [3] }], dm_model: "gpt-5.4-mini" },
    ]);
    await db.exec(
      "update messages set content='On the parapet',status='complete',attempt=null,title_pending_until=now()+interval '2 minutes' where status='pending'",
    );
    await assert.rejects(remove(), /finishing a turn/);
    assert.equal(await begin(turn), "complete");
    assert.equal((await cost()).incomplete, true);
    await db.exec(`
      insert into ai_usage(campaign_id,turn_id,task,model,estimated_usd)
      values ('${game}','${turn}', 'dm','gpt-5.4-mini',0.0012),
             ('${game}','${turn}', 'dm','gpt-5.4-mini',0.0025),
             ('${game}','${turn}', 'title','gpt-6-luna',null)
    `);
    assert.equal((await cost()).incomplete, true);
    assert.equal(Number((await cost()).estimated_usd), 0.0037);
    const finishTitle = () =>
      db.query("update ai_usage set estimated_usd=0.000025 where task='title' returning id");
    await db.exec(`set app.uid = '${other}'`);
    assert.equal((await finishTitle()).rows.length, 0);
    await db.exec(`set app.uid = '${owner}'`);
    assert.equal((await finishTitle()).rows.length, 1);
    assert.equal((await finishTitle()).rows.length, 0);
    await assert.rejects(db.exec("update ai_usage set task='dm'"), /permission denied/);
    const summary = await cost();
    assert.equal(Number(summary.estimated_usd), 0.003725);
    assert.equal(summary.incomplete, false);
    assert.equal(summary.request_count, 3);
    assert.equal(summary.recent[0].task, "title");
    assert.equal(await begin(randomUUID()), "stale");
    assert.equal(await begin(randomUUID(), turn), "ready");
    await db.exec("update messages set started_at='epoch' where status='pending'");
    await assert.rejects(remove(), /finishing a turn/);
    await db.exec("update messages set title_pending_until=null where status='complete'");
    assert.deepEqual(
      (await db.query("select dm_model from messages where status = 'pending'")).rows,
      [{ dm_model: "gpt-6.3-astra" }],
    );
    const addUsage = () =>
      db.query(
        "insert into ai_usage(campaign_id,turn_id,task,model) values ($1,$2,'dm','gpt-5.4-mini')",
        [game, turn],
      );
    await addUsage();
    assert.equal((await cost()).incomplete, true);
    assert.equal(Number((await cost()).estimated_usd), 0.003725);
    await db.exec(`insert into ai_usage(campaign_id,turn_id,task,model,estimated_usd)
      select '${game}', '${turn}', 'dm', 'gpt-6.3-astra', 0.01 from generate_series(1,1001)`);
    const many = await cost();
    assert.equal(many.incomplete, true);
    assert.equal(many.request_count, 1005);
    assert.equal(many.recent.length, 5);
    assert.equal(Number(many.estimated_usd), 10.013725);
    const second = randomUUID();
    const created = await db.query(
      "insert into campaigns(id,title) values ($1,'The Grove') returning dm_model",
      [second],
    );
    assert.deepEqual(created.rows, [{ dm_model: "gpt-6.2-sol" }]);
    assert.equal((await cost(second)).request_count, 0);
    await db.query("update campaigns set title='The Lighthouse',manual_title=true where id=$1", [
      game,
    ]);
    const lateTitle = await db.query(
      "update campaigns set title='Automatic title' where id=$1 and manual_title=false returning id",
      [game],
    );
    assert.equal(lateTitle.rows.length, 0);
    assert.deepEqual(
      (await db.query("select title,dm_model from campaigns where id=$1", [game])).rows,
      [{ title: "The Lighthouse", dm_model: "gpt-6.3-astra" }],
    );
    await db.exec(`set app.uid = '${other}'`);
    assert.equal((await remove()).rows.length, 0);
    assert.equal(await cost(), undefined);
    assert.equal(await begin(turn), "missing");
    assert.equal((await db.query("select * from campaigns")).rows.length, 0);
    assert.equal((await db.query("select * from messages")).rows.length, 0);
    assert.equal((await db.query("select * from ai_usage")).rows.length, 0);
    assert.equal(
      (await db.query("update campaigns set dm_model='gpt-6-luna', title='changed' returning *"))
        .rows.length,
      0,
    );
    await assert.rejects(addUsage(), /row-level security/);
    assert.equal(
      (await db.query("update messages set content='changed' returning *")).rows.length,
      0,
    );
    await assert.rejects(
      db.query("insert into messages(campaign_id,turn_id,role,content) values($1,$2,'user','x')", [
        game,
        randomUUID(),
      ]),
      /row-level security/,
    );
    await db.exec("set role anon");
    await assert.rejects(remove(), /permission denied/);
    await assert.rejects(cost(), /permission denied/);
    await assert.rejects(db.query("select * from campaigns"), /permission denied/);
    await assert.rejects(db.query("select * from ai_usage"), /permission denied/);
    await db.exec(`set role authenticated; set app.uid='${owner}'`);
    assert.deepEqual((await remove()).rows, [{ id: game }]);
    assert.deepEqual((await db.query("select id from campaigns")).rows, [{ id: second }]);
    assert.equal((await db.query("select * from messages")).rows.length, 0);
    assert.equal((await db.query("select * from ai_usage")).rows.length, 0);
    assert.equal(await cost(), undefined);
    await db.exec("reset role");
    assert.equal(
      (await db.query("select * from ai_usage where campaign_id is null")).rows.length,
      1005,
    );
  } finally {
    await db.close();
  }
});

test("rules upgrade, private choices, atomic switching and staged edits across retries", async () => {
  const db = new PGlite();
  const owner = randomUUID(),
    other = randomUUID(),
    game = randomUUID(),
    old = randomUUID();
  try {
    await setup(
      db,
      owner,
      other,
      `
     set role authenticated;
     set app.uid='${owner}';
     insert into campaigns(id,title) values ('${game}','The Copper Gate');
     select mistlock_begin('${game}','${old}','Explore','${randomUUID()}',null);
     update messages set rolls='[{"values":[4]}]',started_at='epoch' where status='pending';
     reset role;
   `,
    );
    const first = async (sql: string) => (await db.query<Record<string, unknown>>(sql)).rows[0];
    // Upgrading the default must leave the existing campaign and its interrupted turn alone.
    assert.deepEqual(await first("select dm_model from campaigns"), { dm_model: "gpt-5.4-mini" });
    assert.deepEqual(await first("select dm_model from messages where status='pending'"), {
      dm_model: "gpt-5.4-mini",
    });
    const settings = () =>
      first("select ruleset,rules_revision,house_rules,custom_rules,recover_rules from campaigns");
    const pending = () =>
      first(
        "select ruleset,rules_revision,active_rules,recover_rules,rule_draft,rolls from messages where status='pending'",
      );
    let previous = old;
    let turn = old;
    const begin = async (revision: number, choice: string | null = null, id = turn) =>
      (
        await db.query<{ state: string }>(
          "select mistlock_begin($1,$2,'Continue',$3,$4,$5,$6) as state",
          [game, id, randomUUID(), previous, revision, choice],
        )
      ).rows[0].state;
    const finish = async (proposal: string | null = null) => {
      await db.query(
        "update messages set content='The gate opens',proposed_ruleset=$1,attempt=null,status='complete' where status='pending'",
        [proposal],
      );
      previous = turn;
      turn = randomUUID();
    };
    const updatePreference = (mode: string) =>
      db.query(
        "insert into player_preferences(default_ruleset) values ($1) on conflict(owner_id) do update set default_ruleset=excluded.default_ruleset",
        [mode],
      );
    await updatePreference("story");
    await updatePreference("dm");
    assert.deepEqual(await first("select default_ruleset from player_preferences"), {
      default_ruleset: "dm",
    });
    assert.deepEqual(await settings(), {
      ruleset: "d20",
      rules_revision: 0,
      house_rules: "",
      custom_rules: "",
      recover_rules: true,
    });
    assert.equal(await begin(0), "ready");
    assert.deepEqual(await pending(), {
      ruleset: null,
      rules_revision: null,
      active_rules: null,
      recover_rules: false,
      rule_draft: null,
      rolls: [{ values: [4] }],
    });
    await finish();
    await db.exec("update campaigns set ruleset='dm',house_rules='Keep my edit.'");
    assert.equal(await begin(0), "stale");
    assert.equal(await begin(1), "ready");
    assert.deepEqual(await pending(), {
      ruleset: "dm",
      rules_revision: 1,
      active_rules: "",
      recover_rules: false,
      rule_draft: null,
      rolls: [],
    });
    const firstAttempt = (await first("select attempt from messages where status='pending'"))
      .attempt;
    await db.exec(
      `update messages set content='The gate',rule_draft='Sneak on 4+',rolls='[{"values":[4],"adjudication":"4+"}]',started_at='epoch' where status='pending'`,
    );
    await assert.rejects(db.exec("update campaigns set ruleset='story'"), /Finish this turn/);
    await assert.rejects(db.exec("update campaigns set custom_rules='5+'"), /Finish this turn/);
    assert.equal((await settings()).custom_rules, "");
    assert.equal(await begin(1), "ready");
    assert.equal(await begin(1), "busy");
    const late = await db.query(
      "update messages set content='Stale ending' where attempt=$1 and status='pending' returning content",
      [firstAttempt],
    );
    assert.deepEqual(late.rows, []);
    assert.deepEqual(await first("select content from messages where status='pending'"), {
      content: "The gate",
    });
    assert.deepEqual(await pending(), {
      ruleset: "dm",
      rules_revision: 1,
      active_rules: "",
      recover_rules: false,
      rule_draft: "Sneak on 4+",
      rolls: [{ values: [4], adjudication: "4+" }],
    });
    await finish();
    assert.equal(await begin(1, null, previous), "complete");
    assert.deepEqual(await settings(), {
      ruleset: "dm",
      rules_revision: 2,
      house_rules: "Keep my edit.",
      custom_rules: "Sneak on 4+",
      recover_rules: true,
    });
    await db.exec("update campaigns set ruleset='d20'");
    assert.equal(await begin(3), "ready");
    assert.equal((await pending()).recover_rules, true);
    assert.equal((await pending()).active_rules, "Keep my edit.");
    await db.exec(
      "update messages set rule_draft='Keep my edit. Recover at camp.' where status='pending'",
    );
    await finish();
    assert.equal((await settings()).recover_rules, false);
    await db.exec("update campaigns set house_rules=''");
    assert.equal(await begin(5), "ready");
    assert.equal((await pending()).recover_rules, false);
    await finish("story");
    assert.equal(await begin(5, "keep"), "ready");
    assert.equal((await pending()).ruleset, "d20");
    assert.equal(await begin(5, "switch", randomUUID()), "stale");
    await finish("story");
    await db.exec("update campaigns set house_rules='Edited'");
    assert.equal(await begin(6, "switch"), "stale");
    assert.equal(await begin(6), "ready");
    await finish("story");
    assert.equal(await begin(6, "switch"), "ready");
    assert.equal((await pending()).active_rules, "");
    await assert.rejects(
      db.exec(`update messages set rolls='[{"values":[1]}]' where status='pending'`),
      /story_only/,
    );
    await finish();
    assert.equal(await begin(6, "switch", previous), "complete");
    assert.equal(await begin(7, "switch"), "stale");
    assert.deepEqual(await settings(), {
      ruleset: "story",
      rules_revision: 7,
      house_rules: "Edited",
      custom_rules: "Sneak on 4+",
      recover_rules: false,
    });
    await db.exec(`set app.uid='${other}'`);
    assert.equal(await first("select * from player_preferences"), undefined);
    assert.equal(await settings(), undefined);
    assert.equal(await begin(7), "missing");
    await updatePreference("player");
    await assert.rejects(
      db.exec(`insert into player_preferences(owner_id) values ('${owner}')`),
      /row-level security/,
    );
  } finally {
    await db.close();
  }
});
