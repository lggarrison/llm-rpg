import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("journal protects hidden facts and commits a completed turn only once", async () => {
  const db = new PGlite();
  const owner = randomUUID(),
    stranger = randomUUID(),
    game = randomUUID(),
    turn = randomUUID();
  const legacy = randomUUID(),
    declined = randomUUID();
  try {
    await db.exec(`create role authenticated; create role anon; create schema auth;
create table auth.users(id uuid primary key);
insert into auth.users values ('${owner}'),('${stranger}');
create function auth.uid() returns uuid language sql stable as $$ select current_setting('app.uid')::uuid $$;
grant usage on schema auth to authenticated;`);
    for (const name of (await readdir("supabase/migrations"))
      .filter((x) => x.endsWith(".sql"))
      .sort()) {
      if (name.endsWith("_campaign_journal.sql")) {
        await db.exec(`set role authenticated; set app.uid='${owner}';
 insert into campaigns(id,title) values ('${legacy}','Earlier'),('${declined}','Island');
 insert into messages(campaign_id,turn_id,role,content)
 select id,gen_random_uuid(),'assistant','The gate opens.' from campaigns;
 reset role`);
      }
      await db.exec(await readFile("supabase/migrations/" + name, "utf8"));
    }
    const secret = (await db.query<{ key: string }>("select key from mistlock.server_key")).rows[0]
      .key;
    await db.exec(`set role authenticated; set app.uid='${owner}'; insert into campaigns(id,title) values ('${game}','Lantern');
select mistlock_begin('${game}','${turn}','Search','${randomUUID()}',null,0,null)`);
    const call = async (op: string, data: object = {}, key = secret) =>
      (
        await db.query<{ v: any }>("select mistlock_journal($1,$2,$3,$4::jsonb) v", [
          game,
          key,
          op,
          JSON.stringify(data),
        ])
      ).rows[0].v;
    const previous = async (id: string, op: string, data: object = {}) =>
      (
        await db.query<{ v: any }>("select mistlock_journal($1,$2,$3,$4::jsonb) v", [
          id,
          secret,
          op,
          JSON.stringify(data),
        ])
      ).rows[0].v;
    assert.equal((await previous(legacy, "read")).choice, "offer");
    await previous(declined, "decision", { revision: 0, scan: false });
    assert.equal(await previous(declined, "claim", { scan: true }), null);
    assert.equal(await previous(declined, "claim", { scan: false }), null);
    assert.equal((await previous(declined, "read")).choice, "live");
    const empty = { clock: 0, entries: [], visits: [] };
    await previous(legacy, "decision", { revision: 0, scan: true, world: empty });
    const scan = await previous(legacy, "claim", { scan: true });
    await previous(legacy, "finish", {
      revision: scan.revision,
      token: scan.token,
      world: { ...empty, clock: 100 },
    });
    const review = await previous(legacy, "read");
    assert.equal(review.choice, "review");
    assert.equal(review.world.clock, 0);
    assert.equal(review.draft.clock, 100);
    await previous(legacy, "accept", {
      revision: review.revision,
      latest: review.latest,
      world: review.draft,
    });
    assert.equal((await previous(legacy, "read")).world.clock, 100);
    await assert.rejects(db.query("select * from mistlock.places"), /permission denied/);
    await assert.rejects(call("read", {}, "wrong"), /unavailable/);
    assert.equal((await call("read")).behind, false);
    const attempt = (
      await db.query<{ attempt: string }>("select attempt from messages where status='pending'")
    ).rows[0].attempt;
    assert.deepEqual((await call("pin", { turn, attempt, context: { count: 2 } })).context, {
      count: 2,
    });
    assert.deepEqual((await call("pin", { turn, attempt, context: { count: 1 } })).context, {
      count: 2,
    });
    assert.equal((await call("reference", { topic: "second wind", entry: { page: 47 } })).page, 47);
    assert.equal(await call("claim", { scan: false }), null);
    await db.exec(
      `update messages set status='complete',attempt=null,content='There is a desk.' where campaign_id='${game}' and role='assistant'`,
    );
    assert.equal((await call("read")).behind, true);
    const job = await call("claim", { scan: false });
    assert.equal(job.reply.turn_id, turn);
    await assert.rejects(db.query("delete from campaigns where id=$1", [game]), /finishing a turn/);
    assert.equal(await call("claim", { scan: false }), null);
    const templates = [
      { key: "bell", name: "Bell Zombie", family: "d20", terms: ["bell", "zombie"] },
    ];
    const entries = [
      { id: "room", kind: "place", name: "Library", detail: "A desk", secret: "Hidden latch" },
      { id: "hero", kind: "hero", name: "Finch" },
      { id: "sword", kind: "item", unique: true, holdings: { hero: 1 } },
    ];
    const payload = {
      token: job.token,
      revision: job.revision,
      world: {
        clock: 10,
        combatRound: 2,
        entries,
        visits: [{ source: turn, arrival: 10, place: "room", observation: "Desk" }],
      },
      templates: [...templates, ...templates],
    };
    await call("finish", payload);
    await assert.rejects(call("finish", payload), /changed/);
    const book = await call("read");
    assert.equal(book.behind, false);
    assert.equal(
      book.world.entries.find((e: { id: string }) => e.id === "room").secret,
      "Hidden latch",
    );
    assert.deepEqual(book.world.entries.find((e: { id: string }) => e.id === "sword").holdings, {
      hero: 1,
    });
    assert.equal(book.world.visits[0].source, turn);
    const search = { family: "d20", terms: ["zombie"] };
    assert.deepEqual(await call("templates", search), templates);
    assert.deepEqual(await previous(legacy, "templates", search), templates);
    assert.deepEqual(await previous(legacy, "templates", { ...search, family: "story" }), []);
    assert.deepEqual((await previous(legacy, "read")).world.entries, []);
    await assert.rejects(
      call("edit", {
        revision: book.revision,
        latest: book.latest,
        world: {
          ...payload.world,
          entries: [...entries.slice(0, 2), { ...entries[2], holdings: { room: 1, hero: 1 } }],
        },
      }),
      /Duplicate unique/,
    );
    assert.equal((await call("read")).revision, book.revision);
    assert.equal(book.world.clock, 10);
    assert.equal(book.world.combatRound, 2);
    await call("edit", {
      revision: book.revision,
      latest: book.latest,
      world: {
        ...payload.world,
        clock: 110,
        visits: [{ ...payload.world.visits[0], arrival: 110 }],
      },
    });
    assert.equal((await call("read")).world.visits[0].arrival, 110);
    const second = randomUUID();
    await db.exec(`select mistlock_begin('${game}','${second}','Look','${randomUUID()}','${turn}',0,null);
      update messages set status='complete',attempt=null,content='The desk creaks.' where turn_id='${second}' and role='assistant'`);
    const pending = await call("claim", { scan: false });
    const beforeEdit = await call("read");
    await call("edit", {
      revision: beforeEdit.revision,
      latest: beforeEdit.latest,
      world: beforeEdit.world,
    });
    await assert.rejects(
      call("finish", { ...payload, token: pending.token, revision: pending.revision }),
      /changed/,
    );
    await assert.rejects(db.query("delete from campaigns where id=$1", [game]), /finishing a turn/);
    assert.equal(await call("claim", { scan: false }), null);
    await call("release", { token: pending.token });
    assert.deepEqual(beforeEdit.unchecked, [pending.reply.position]);
    await db.exec(`set app.uid='${stranger}'`);
    await assert.rejects(call("read"), /unavailable/);
    const other = randomUUID();
    await db.query("insert into campaigns(id,title) values ($1,'Haven')", [other]);
    assert.deepEqual(await previous(other, "templates", search), []);
    await db.exec(`set app.uid='${owner}'`);
    await assert.rejects(call("edit", { revision: 0, world: payload.world }), /changed/);
    await db.exec("delete from campaigns; reset role");
    assert.equal((await db.query("select * from mistlock.places")).rows.length, 0);
  } finally {
    await db.close();
  }
});
