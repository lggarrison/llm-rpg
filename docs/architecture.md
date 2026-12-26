[Project wiki](README.md) / Architecture

# Where a campaign lives

Mistlock runs as one Next.js application. The browser handles the conversation. Next.js routes use the player's Supabase session to read and write the campaign. Only the server calls OpenAI.

The sign-in page and [page description](../app/layout.tsx) share a [tagline](../app/tagline.ts) so neither the public page nor its link previews describe the game. The [browser test](../tests/browser.mjs) checks both.

## From sign-in to a saved turn

1. **Sign in.** The [sign-in page](../app/page.tsx) requests an email code through the [session route](../app/api/session/route.ts). The route disables account creation for this request. Invite-only access also depends on the [Supabase setup](../README.md#local-setup). The [server client](../lib/server.ts) keeps the session in HTTP-only cookies and checks for a confirmed, non-anonymous user.
2. **Create the campaign.** The [client](../components/game.tsx) starts with a [private preference](../app/api/preferences/route.ts) or a draft override. The first send supplies an ID, provisional title, DM, mode and both rule groups. The [campaign route](../app/api/campaigns/route.ts) returns the saved choices even if it already created that ID. After a lost response, the client saves later draft edits before sending the first action. If the revision changed, the player can compare and choose which rules to keep. Opening that saved campaign from the sidebar retires the retry ID so the next draft gets its own campaign. The [browser test](../tests/browser.mjs) covers retries, conflicts and reopening after reconnecting. The URL fragment lets a reload reopen the campaign.
3. **Reserve the turn.** The [turn route](../app/api/campaigns/%5Bid%5D/route.ts) calls [`mistlock_begin`](../supabase/migrations/20261226024742_campaign_rules.sql). A short campaign lock protects the previous turn, rules revision and any confirmation of the latest switch proposal. The transaction saves the action, applies an accepted switch and records the model, mode and active text on the pending reply. The lock ends before generation. A stale tab refreshes the story and settings while keeping its draft.
4. **Stream and save.** The [DM](../lib/dungeon-master.ts) sends the ordered conversation, changes of mode and [active instructions](../lib/play-rules.ts) to OpenAI. The server streams newline-delimited JSON to the [client](../lib/client.ts). It saves each roll with its criteria and any staged rule edits before showing it. Completing the reply publishes the staged text in the same transaction. Writes must match the current attempt so a late response cannot overwrite a retry.
5. **Recover.** A confirmed output cutoff can leave a pending reply with saved narration. The [turn route](../app/api/campaigns/%5Bid%5D/route.ts) saves that text and any staged rule edit together and releases the attempt for [player recovery](gameplay.md#finish-an-interrupted-reply). The [storage test](../tests/storage.test.ts) checks that a new attempt retains the text and rolls, rejects an older attempt’s write and publishes the edit only on completion.
6. **Return.** The server loads the library and messages from Supabase. It [fetches pages](../lib/pages.ts) by campaign ID or message position so changes to library ordering cannot shift an offset. The library displays the most recently played campaigns first.

### If a session check fails

During play, a missing or expired session sends the player back to sign-in. A connection failure or rate limit keeps the game open so the player can retry without losing an unsent draft. The [session check](../lib/request.ts) distinguishes these cases before the server grants access to campaign data. The [request tests](../tests/request.test.ts) cover the Supabase error responses.

## Who can read what?

Supabase row-level security limits players to their own preferences and campaigns. The [rules route](../app/api/campaigns/%5Bid%5D/rules/route.ts) reads a single matching group for copy previews. The [rules migration](../supabase/migrations/20261226024742_campaign_rules.sql) blocks changes while a reply is pending, including after an attempt times out. An independent recovery flag tracks the one-time import of older house rules, so an empty list can be intentional.

| Table       | Contents                                                                          | On campaign deletion                                                              |
| ----------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `player_preferences` | Owner and default ruleset for new campaigns | Unchanged |
| `campaigns` | Owner, title, rename flag, DM, mode, rule groups, revision, recovery flag and activity | Removed |
| `messages`  | Ordered actions and replies, turn status, DM, dice, rule snapshots, proposals and decisions | Removed with the campaign |
| `ai_usage`  | Request and turn IDs, task, model, token counts and [estimated cost](ai-costs.md) | Retained for project reporting with the campaign ID cleared. Players lose access. |

The [original policies](../supabase/migrations/20261225191823_mistlock_campaigns.sql) and [usage policy](../supabase/migrations/20261225201137_campaign_models.sql) define ownership. The [deletion guard](../supabase/migrations/20261225205757_protect_turn_usage.sql) briefly blocks removal while a turn or title is saving. The [deletion migration](../supabase/migrations/20261225203607_manage_campaigns.sql) preserves detached charges.

## Verify a change

The [storage tests](../tests/storage.test.ts) apply migrations in an isolated database and switch users to check privacy, retries, stale confirmations, upgrades and deletion. The [request tests](../tests/request.test.ts) cover pagination and request limits. For player-visible recovery, follow the [interrupted roll example](gameplay.md#recover-an-interrupted-roll).
