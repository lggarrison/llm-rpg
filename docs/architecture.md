[Project wiki](README.md) / Architecture

# Where a campaign lives

Mistlock runs as one Next.js application. The browser handles the conversation. Next.js routes use the player's Supabase session to read and write the campaign. Only the server calls OpenAI.

The sign-in page and [page description](../app/layout.tsx) share a [tagline](../app/tagline.ts) so neither the public page nor its link previews describe the game. The [browser test](../tests/browser.mjs) checks both.

## From sign-in to a saved turn

1. **Sign in.** The [sign-in page](../app/page.tsx) requests an email code through the [session route](../app/api/session/route.ts). The route disables account creation for this request. Invite-only access also depends on the [Supabase setup](../README.md#local-setup). The [server client](../lib/server.ts) keeps the session in HTTP-only cookies and checks for a confirmed, non-anonymous user.
2. **Create the campaign.** On the first send, the [chat client](../components/game.tsx) supplies a campaign ID, a provisional title and the selected DM to the [campaign route](../app/api/campaigns/route.ts). The browser keeps the campaign ID in the URL fragment so a reload can reopen it.
3. **Reserve the turn.** The [turn route](../app/api/campaigns/%5Bid%5D/route.ts) calls [`mistlock_begin`](../supabase/migrations/20261225201137_campaign_models.sql). A short database lock lets it check the previous turn, save the player's action and create one pending DM reply. The lock ends before generation starts. A second tab with stale history gets a conflict and reloads the transcript.
4. **Stream and save.** The [DM](../lib/dungeon-master.ts) sends the ordered conversation to OpenAI. The server streams newline-delimited JSON to the [client](../lib/client.ts). It saves each roll before showing it and commits the final narration before sending `done`. Writes must match the current attempt so a late response cannot overwrite a retry.
5. **Return.** The server loads the library and messages from Supabase. It [fetches pages](../lib/pages.ts) by campaign ID or message position so changes to library ordering cannot shift an offset. The library displays the most recently played campaigns first.

### If a session check fails

During play, a missing or expired session sends the player back to sign-in. A connection failure or rate limit keeps the game open so the player can retry without losing an unsent draft. The [session check](../lib/request.ts) distinguishes these cases before the server grants access to campaign data. The [request tests](../tests/request.test.ts) cover the Supabase error responses.

## Who can read what?

Supabase row-level security restricts signed-in players to their own campaigns and the rows linked to them. The URL alone grants no access.

| Table       | Contents                                                                          | On campaign deletion                                                              |
| ----------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `campaigns` | Owner, title, manual rename flag, DM choice and last activity                     | Removed                                                                           |
| `messages`  | Ordered actions and replies, saved dice, turn status and the DM for each turn     | Removed with the campaign                                                         |
| `ai_usage`  | Request and turn IDs, task, model, token counts and [estimated cost](ai-costs.md) | Retained for project reporting with the campaign ID cleared. Players lose access. |

The [original policies](../supabase/migrations/20261225191823_mistlock_campaigns.sql) and [usage policy](../supabase/migrations/20261225201137_campaign_models.sql) define ownership. The [deletion guard](../supabase/migrations/20261225205757_protect_turn_usage.sql) briefly blocks removal while a turn or title is saving. The [deletion migration](../supabase/migrations/20261225203607_manage_campaigns.sql) preserves detached charges.

## Verify a change

The [storage test](../tests/storage.test.ts) applies the migrations in an isolated database and switches users to check privacy, retries and deletion. The [request tests](../tests/request.test.ts) cover pagination and request limits. For player-visible recovery, follow the [interrupted roll example](gameplay.md#recover-an-interrupted-roll).
