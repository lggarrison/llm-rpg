[Project wiki](README.md) / AI costs

# What does it cost to play?

Open the gear in the chat header. **Estimated campaign cost** adds up the known charges for this campaign. The prices beside the models estimate what the same style of play would cost with each DM. Changing models leaves past charges intact. When you [continue after an ending](gameplay.md#combat-and-campaign-endings), spending starts at zero in the new copy. Inherited turns stay out of its [pace estimate](../app/api/campaigns/%5Bid%5D/cost/route.ts). [Storage tests](../tests/storage.test.ts) verify that only new requests count toward the total.

Choosing a mode, editing or [copying rules](../components/rule-panel.tsx) and reopening a campaign make no model calls. The [browser tests](../tests/browser.mjs) check copying before the first send. The first new Open d20 action in an older campaign includes a [legacy review](../lib/play-rules.ts) even when there are no house rules to import. Recording a rule in chat and rolling under it can each add a model request to a turn. The [live scenarios](../tests/live-rulesets.ts) report estimated costs separately. Continuing after a switch question starts a new turn. No rules still uses the DM for narration.

The shared $25 playtest budget is a reference. Mistlock does not enforce a spending cap. Check the OpenAI billing dashboard for actual charges, including calls outside the game.

## How the hourly estimate works

The [cost route](../app/api/campaigns/%5Bid%5D/cost/route.ts) looks at the last ten completed turns in the current campaign. The [estimator](../lib/costs.ts) answers two questions.

1. **How fast are you playing?** Measure the gaps between original player submissions. Ignore invalid or nonpositive gaps and breaks of ten minutes or more. Divide the number of usable gaps by the hours they span. The display rounds the pace, but the calculation uses the full value.
2. **What does a turn cost?** Apply each model's rates to the same recorded token counts and cache activity. Group all DM requests for a turn, including retries and dice follow-ups. Skip a turn for pricing if any DM charge or token count is unknown. [Routine journal checks](../lib/costs.ts) add their recorded price to every DM option. Missing charges exclude the affected turn. The title and one-time reconstruction affect the campaign total only. [Cost tests](../tests/journal-rules.test.ts) compare estimates across DMs.

Multiply the average DM cost per priced turn by the measured pace. Until there are two usable gaps, the picker shows cost per turn. With no usable sample it shows an example based on 5,000 uncached input tokens and 250 output tokens.

**Worked example.** In the [hourly rate test](../tests/models.test.ts), four actions arrive three minutes apart. Three gaps in nine minutes give 20 turns per hour. One turn has incomplete costs, so four priced DM requests across the other three turns determine the average. At the test's Astra rates the result rounds to **$0.07/hr**. This is a test fixture. A longer conversation or a different cache hit rate can change the next hour's cost.

## Read the cost log

Expand **Cost log** for the five latest requests or choose **Download full CSV** for the campaign’s complete spending log. The export contains usage counts, IDs and estimates without the story text. Neither action calls OpenAI. Group the CSV by `turn_id` to see how many requests an action took. Filter `task` by `dm`, `title`, `journal` or `reconstruction`. Each completed exchange triggers a separate GPT-6 Luna journal check during play. Retries and reconstruction can add paid calls. When a new Open d20 pitch gives current and maximum HP but the first check finds no records, the [checker](../lib/journal-check.ts) can make one focused follow-up for the opening sheet. [Tests](../tests/journal-rules.test.ts) check that both calls are metered. A long combat exchange may also include a [closing narration](gameplay.md#combat-and-campaign-endings) after the last roll. Generating reusable designs is part of that check. A rule lookup can cause another DM round.

The [cost calculation and CSV export](../lib/costs.ts) accept decimal prices returned as numbers or strings. [Regression tests](../tests/journal-rules.test.ts) cover multiple charges for one turn and the running CSV total.

The server [reserves an entry](../lib/usage-log.ts) before each model call. If it cannot reserve one, it skips the call. Missing usage or a failed update leaves a blank price. A later successful retry does not erase that gap. The [campaign total](../supabase/migrations/20261225202045_campaign_cost.sql) and CSV running total include known costs only. Earlier turns with no usage records cannot be reconstructed.

## Measure cache reuse

The [DM request](../lib/dungeon-master.ts) uses the campaign ID as the [prompt cache key](https://developers.openai.com/api/docs/guides/prompt-caching/) and sends the full conversation. The active rules and available tools can change the request prefix and reduce reuse. Divide total `cached_tokens` by total `input_tokens` across DM requests with known counts. Compare early and late turns, then check after a rule edit, a model change or an overnight break.

[Model rates](../lib/models.ts) and [per-request pricing](../lib/usage.ts) use [standard text pricing](https://developers.openai.com/api/docs/pricing/) and default cache retention. Check both files and the [pricing tests](../tests/models.test.ts) when rates change.

### Project spending query

The project owner can run this read-only query in Supabase. It groups requests by campaign, turn, task and model. The budget estimate uses known charges across the whole project, including rows detached from deleted campaigns. Unknown charges can make the balance look too high.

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
