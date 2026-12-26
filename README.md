# Mistlock

A private solo D&D game in a single Next.js application. Create your hero in chat and play with a streaming OpenAI Dungeon Master. A server tool rolls the dice. The campaign transcript is the only long-term memory.

## Local setup

1. Use Node 26 and run `npm ci`. If you use fnm on Windows, run `fnm use 26` in the repo.
2. Copy `.env.example` to `.env.local` and set the Supabase URL, publishable key and OpenAI key. Keep them on the server.
3. On a **new** Supabase project, apply the SQL in `supabase/migrations` once in filename order. The development project already has the Mistlock migrations.
4. In Supabase Auth, disable public signup, anonymous users and other login providers. Add approved, verified accounts manually. Enable email login with a numeric code in the [email template](https://supabase.com/docs/guides/auth/auth-email-passwordless#with-otp) using `{{ .Token }}`. Use [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) for anyone outside the Supabase project team.
5. Run `npm run dev` and open [Mistlock](http://127.0.0.1:3000). Sign in with an invited email address and [start your first campaign](docs/README.md).

## Project wiki

[What PR #1 built](docs/README.md) · [Architecture and storage](docs/architecture.md) · [Gameplay and retries](docs/gameplay.md) · [AI costs and caching](docs/ai-costs.md)

When changing Mistlock, follow the [documentation workflow](AGENTS.md) so the explanation and its tests stay together.

## Verification

The [branch ruleset](https://github.com/lggarrison/llm-rpg/rules/30525309) requires pull requests to be up to date with `main` and pass **Test and build** before merging. This applies to administrators too. If you rename the job, update the required check in the ruleset so GitHub can match it to the workflow.

[GitHub Actions](.github/workflows/ci.yml) runs **Test and build** when a pull request opens, reopens or receives a new commit. It uses the Node version in [`.node-version`](.node-version), installs dependencies with `npm ci`, checks types, runs the automated tests, builds the production app and runs the [browser suite](tests/browser.mjs) against it. The job uses an isolated database and simulated game API responses. It needs no project secrets and skips paid live tests. If a browser check fails, look for the `browser-screenshots` artifact on the workflow run. Available screenshots are kept for seven days.

- `npm test` runs the Postgres ownership and retry checks in an isolated database plus streaming and dice tests.
- `npm run typecheck` and `npm run build` check the Next.js app.
- For a local browser test install Chromium with `npx playwright install chromium` or set `CHROMIUM_PATH`. Run `npm run start -- --hostname 127.0.0.1 --port 3219` after a build, then `npm run test:browser` in another shell. Browser API responses are simulated. Screenshots go to `.test-output`.
- `npm run test:live` sends a short fictional scene to OpenAI using the local key and incurs API usage. It tests Mini, the Luna title and a recovered roll. Use `npm run test:live -- --compare` to stream one dice turn with each DM and inspect cache usage. Neither command touches player campaigns or the usage table.

For a live playtest, start with a one-line pitch. Play an hour, make a promise midway through, spend a spell slot, then close the tab after a roll. Return the next day. Check the exact roll appears once and the next scene honors the promise and the spent spell slot. Check that an uninvited visitor cannot play and a second player cannot open the first player's campaign.

## Hosting

Use the Next.js preset on Vercel with Node 26. Keep `engines.node` in [package.json](package.json) on the same major version as [`.node-version`](.node-version). Vercel uses the package range to select the runtime, so an open-ended range can move deployments ahead of CI.

Set the same environment variables in the target environment before deploying. Never upload `.env.local`. Verify the sign-in code, campaign privacy, dice, streaming and reload on the hosted site.
