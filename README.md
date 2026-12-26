# Mistlock

A private solo RPG in a single Next.js application. Choose Open d20, pure storytelling or custom rules and create your hero in chat with a streaming OpenAI Dungeon Master. Each campaign saves the conversation and its own rules. The server handles dice when the rules call for them.

## Local setup

1. Use Node 26 and run `npm ci`. If you use fnm on Windows, run `fnm use 26` in the repo.
2. Copy `.env.example` to `.env.local` and set the Supabase URL, publishable key and OpenAI key. Keep them on the server.
3. Apply outstanding SQL files in [supabase/migrations](supabase/migrations/) once in filename order. Apply the [journal migration](supabase/migrations/20261226195000_campaign_journal.sql) before the application update. It adds the message fields for endings and new heroes, creates the safe point storage and supplies a private server credential. In the project’s private SQL editor run `select key from mistlock.server_key` and put the result in `MISTLOCK_JOURNAL_KEY` on the server. Keep it out of browser settings, source control and logs. Each database has its own key. Without it the story can continue from the transcript, but journal requests will fail. See [storage and permissions](docs/architecture.md#journal-storage).
4. In Supabase Auth, disable public signup, anonymous users and other login providers. Add approved, verified accounts manually. Enable email login with a numeric code in the [email template](https://supabase.com/docs/guides/auth/auth-email-passwordless#with-otp) using `{{ .Token }}`. Use [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) for anyone outside the Supabase project team.
5. Run `npm run dev` and open [Mistlock](http://127.0.0.1:3000). Sign in with an invited email address and [start your first campaign](docs/README.md).

## Project wiki

[Play a campaign](docs/README.md) · [Architecture and storage](docs/architecture.md) · [Gameplay and retries](docs/gameplay.md) · [AI costs and caching](docs/ai-costs.md)

When changing Mistlock, follow the [documentation workflow](AGENTS.md) so the explanation and its tests stay together.

## Verification

The [branch ruleset](https://github.com/lggarrison/llm-rpg/rules/30525309) requires pull requests to be up to date with `main` and pass **Test and build** before merging. This applies to administrators too. If you rename the job, update the required check in the ruleset so GitHub can match it to the workflow.

[GitHub Actions](.github/workflows/ci.yml) runs **Test and build** when a pull request opens, reopens or receives a new commit. It uses the Node version in [`.node-version`](.node-version), installs dependencies with `npm ci`, checks types, runs the automated tests, builds the production app and runs the [browser suite](tests/browser.mjs) against it. The job uses an isolated database and simulated game API responses. It needs no project secrets and skips paid live tests. If a browser check fails, look for the `browser-screenshots` artifact on the workflow run. Available screenshots are kept for seven days.

- `npm test` runs the Postgres ownership and retry checks in an isolated database plus streaming and dice tests.
- `npm run typecheck` and `npm run build` check the Next.js app.
- For a local browser test install Chromium with `npx playwright install chromium` or set `CHROMIUM_PATH`. Run `npm run start -- --hostname 127.0.0.1 --port 3219` after a build, then `npm run test:browser` in another shell. Browser API responses are simulated. Screenshots go to `.test-output`.
- `npm run test:journal` runs [four fictional journal checks](tests/live-journal.ts) with GPT-6 Luna. It incurs API charges, prints latency, cost and counts, and leaves the hosted database alone. For a preview, introduce two healing potions, give one to the keeper, open the journal and reload. Check the counts, correct an entry and ask the DM about it.
- `npm run test:live` sends a short fictional scene to OpenAI using the local key and incurs API usage. It tests the [default DM](lib/models.ts) or `TEST_MODEL`, the Luna title and a recovered roll. Use `npm run test:live -- --compare` to stream one dice turn with each DM and inspect cache usage.
- `npm run test:live -- --rulesets` runs [paid scenarios for all five modes](tests/live-rulesets.ts) with the default DM or `TEST_MODEL`. To repeat selected scenarios, append any of `d20`, `story`, `player`, `suggest` or `dm`. Check the printed replies alongside the rules and rolls. All live tests keep fictional campaigns in memory and leave the hosted usage table alone.

For a live playtest, start with a one-line pitch. Play an hour, make a promise midway through, spend a spell slot, then close the tab after a roll. Return the next day. Check the exact roll appears once and the next scene honors the promise and the spent spell slot. Check that an uninvited visitor cannot play and a second player cannot open the first player's campaign or copy its rules.

Try the same pitch in each [ruleset](docs/gameplay.md#choose-a-ruleset). Check a first-level fighter's Second Wind, override one rule, decline a custom suggestion, and request a roll in No rules. Inspect the prose for invented mechanics. Try switching with a spent potion and check the rules recovered from a long fictional pre-upgrade conversation. The regular CI checks simulate model replies.

## Hosting

Use the Next.js preset on Vercel with Node 26. Keep `engines.node` in [package.json](package.json) on the same major version as [`.node-version`](.node-version). Vercel uses the package range to select the runtime, so an open-ended range can move deployments ahead of CI.

Set the same environment variables in the target environment before deploying. Use the journal credential for that environment’s own migrated database. The server needs access to the official versioned SRD PDF for uncached Open d20 lookups. Never upload `.env.local`. Verify the sign-in code, campaign privacy, dice, streaming and reload on the hosted site.
