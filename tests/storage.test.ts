import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("private transcripts, exclusive turns, durable dice and safe retries", async () => {
  const db = new PGlite();
  const owner = randomUUID(),
    other = randomUUID(),
    game = randomUUID(),
    turn = randomUUID();
  const migrations = (await readdir("supabase/migrations"))
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const sql = (
    await Promise.all(migrations.map((f) => readFile("supabase/migrations/" + f, "utf8")))
  ).join("\n");
  try {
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
      insert into public.campaigns(id,title) values ('${game}', 'Saltwatch');
    `);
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
    await db.exec(`insert into campaigns(id,title) values ('${second}', 'The Grove')`);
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
