# Mistlock

A private solo D&D game in a single Next.js application. Create your hero in chat and play with a streaming OpenAI Dungeon Master. A server tool rolls the dice. The campaign transcript is the only long-term memory.

## Local setup

1. Use Node 24 and run `npm ci`. If you use fnm on Windows, run `fnm use 24` in the repo.
2. Copy `.env.example` to `.env.local` and set the Supabase URL, publishable key and OpenAI key. Keep them on the server.
3. On a **new** Supabase project, apply the SQL in `supabase/migrations` once in filename order. The development project already has the Mistlock migrations.
4. In Supabase Auth, disable public signup, anonymous users and other login providers. Add approved, verified accounts manually. Enable email login with a numeric code in the [email template](https://supabase.com/docs/guides/auth/auth-email-passwordless#with-otp) using `{{ .Token }}`. Use [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) for anyone outside the Supabase project team.
5. Run `npm run dev` and open [Mistlock](http://127.0.0.1:3000). Sign in with an invited email address. Pick an opening to edit or start with your own idea. Your first send saves the campaign. Use Enter to send or Shift+Enter for a line break. On touch devices the arrow sends the message.

## Managing campaigns

Open **…** beside a campaign in the sidebar to rename or delete it. A name can have up to 96 characters. Your choice takes precedence if the automatic title is still being generated.

Confirming deletion permanently removes the campaign, its conversation and saved dice. If a turn or its title is still saving, wait briefly and try again. Deleting the current campaign opens the new campaign screen. The project spending log retains the usage records with the campaign ID cleared, so deleting a campaign does not erase past spending. Download the campaign CSV before deleting if you need a personal copy.

## How a turn works

Open the gear in the chat header to select a Dungeon Master. All invited players can choose Luna, Mini (default), Terra, Sol or Astra. Before the opening message, this choice stays with the draft. After that, each campaign saves its own choice. The server reads the model when it reserves a new turn. A change during a reply applies to the next new action, even if the current reply needs a retry. All gameplay and rules questions go to the selected DM.

The server verifies the player, takes a short database lock to reserve an ordered turn, and streams text from OpenAI. Only one turn can be pending per campaign. Each random roll is written to the pending reply before the player sees it. A retry uses the same turn ID and supplies those rolls to the DM. The wording of an interrupted reply can change. A completed turn stays saved. After a hard disconnect, the previous request can hold the turn for up to 110 seconds.

The DM uses the whole conversation, including character creation. Long campaigns cost more to send and can reach the model's context limit. The DM handles modifiers and continuity, so it can make mistakes. There is no separate character sheet, rules engine or summary process.

After saving the first reply, Mistlock unlocks the composer and asks GPT-6 Luna once for a short title from the opening exchange. If that fails, the first line of the player's pitch supplies the title. Reopening a campaign makes no model calls.

## Measuring cost

The DM picker measures your pace within the current campaign. It uses the original player submission times for the ten most recent completed turns. A gap of ten minutes or more counts as a break. After two usable intervals, Mistlock divides the number of intervals by the active hours they span, then multiplies that pace by each model’s average cost per turn. The pace shown is rounded. The calculation uses the full value.

Until there is enough timing data, the picker shows estimated costs per turn. With no recorded usage it shows an example using 5,000 uncached input tokens and 250 output tokens. All models are compared using the same play pattern. Dice follow-ups, retries and cache activity affect cost without adding player turns. Turns with missing usage are skipped for pricing. The one-time title contributes to the campaign total only.

Open **Campaign settings** to see the estimated total for the active campaign. Expand **Cost log** for the five most recent requests and **Download full CSV** for the complete log. The total refreshes when the server finishes recording the turn, including any title request. Opening the panel and exporting the log make no OpenAI calls.

The CSV lists requests in the order they were logged. Group by `turn_id` to include retries and dice follow-ups in the cost of an action. For cache reuse, divide the sum of `cached_tokens` by the sum of `input_tokens` across DM requests. Blank costs indicate missing usage. The running total only includes known costs. Earlier turns without usage records cannot be reconstructed.

Mistlock keeps the developer message, tool definitions and transcript prefix stable. A campaign ID is the [prompt cache key](https://developers.openai.com/api/docs/guides/prompt-caching/). Before each model call, including title generation, dice follow-ups and retries, the server reserves an entry in the cost log. If it cannot reserve one, it skips the call. A missing usage report or a failed cost update leaves the estimate incomplete, even after a successful retry. The log contains no story text. Each player can access only their own rows.

The estimates use [standard text rates](https://developers.openai.com/api/docs/pricing/) and default cache retention. Keep `lib/models.ts` and `lib/usage.ts` current when pricing changes. Missing usage leaves the cost unknown. The shared $25 budget is a reference for playtesting. Check the OpenAI billing dashboard for actual charges, including usage outside Mistlock. The app does not enforce a spending cap.

Run this query as the project owner in the Supabase SQL editor. It shows combined spending and groups each campaign's requests by turn, task and model. Compare early and late turns, then check the first turn after changing models or coming back the next day. A cache miss still sends the complete story.

```sql
select campaign_id, turn_id, task, model, min(created_at) as first_request,
       count(*) as requests, sum(input_tokens) as input, sum(cached_tokens) as reads,
       sum(cache_write_tokens) as writes, sum(output_tokens) as output,
       count(*) filter (where estimated_usd is null) as unknown_costs,
       sum(estimated_usd) as estimated_usd,
       25 - sum(sum(estimated_usd)) over () as estimated_budget_left
from public.ai_usage
group by campaign_id, turn_id, task, model
order by first_request;
```

## Verification

- `npm test` runs the Postgres ownership and retry checks in an isolated database plus streaming and dice tests.
- `npm run typecheck` and `npm run build` check the Next.js app.
- For a local browser test install Chromium with `npx playwright install chromium` or set `CHROMIUM_PATH`. Run `npm run start -- --hostname 127.0.0.1 --port 3219` after a build, then `npm run test:browser` in another shell. Browser API responses are simulated. Screenshots go to `.test-output`.
- `npm run test:live` sends a short fictional scene to OpenAI using the local key and incurs API usage. It tests Mini, the Luna title and a recovered roll. Use `npm run test:live -- --compare` to stream one dice turn with each DM and inspect cache usage. Neither command touches player campaigns or the usage table.

For a live playtest, start with a one-line pitch. Play an hour, make a promise midway through, spend a spell slot, then close the tab after a roll. Return the next day. Check the exact roll appears once and the next scene honors the promise and the spent spell slot. Check that an uninvited visitor cannot play and a second player cannot open the first player's campaign.

## Hosting

Use the Next.js preset on Vercel with Node 24. Set the same environment variables in the target environment before deploying. Never upload `.env.local`. Verify the sign-in code, campaign privacy, dice, streaming and reload on the hosted site.
