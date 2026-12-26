[Project wiki](README.md) / Gameplay

# How a turn works

A turn starts with a player action and ends with a saved DM reply. A single action can require several model calls, especially when the DM asks for dice.

## Choose a ruleset

Use the button above the opening message or choose **Campaign settings → RPG ruleset**. The [picker](../components/rule-panel.tsx) separates **This campaign** from **Account default**. A new adventure inherits your preferred mode, initially Open d20, with empty lists. A campaign override leaves the default alone. You can choose a mode for the draft even if the preference fails to load.

| Mode | Who decides how an action works? |
| --- | --- |
| Open d20 | The DM follows SRD 5.2.1 unless you establish a house rule. For example, you can say that clearing a floor restores spell slots. |
| No rules | The DM tells the story without rolls, levels or stats. An injured hand might make climbing harder. Even a one-off dice request leaves the dice tool disabled. |
| Custom · You decide | You introduce rules. The DM narrates where no rule applies. |
| Custom · DM suggests | You can introduce a rule or accept a suggestion in chat. Reply **Approve** or **✓** to adopt the suggestion and resume the action. You can decline it or propose changes instead. |
| Custom · DM decides | The DM can invent and apply a rule immediately. You can still add your own. |

Change the mode between completed turns. If you request something incompatible, the [DM instructions](../lib/play-rules.ts) call for a question before resolving the action. Choose **Switch** or **Keep** under the latest question to continue the original request. A chat message alone cannot change the setting. If you see **Retry turn** or **Continue reply**, finish that reply first.

The DM reconciles progression across modes. Suppose you drink a potion in No rules. The wound closes in the story. When you return to Open d20, the DM should account for healing and keep the potion spent. The [simulated turn tests](../tests/turn.test.ts) verify what the model receives. The [live scenarios](../tests/live-rulesets.ts) check sample rulings, rule changes and dice across all five modes. Actual rulings can vary.

## Edit and reuse rules

Under **This campaign**, open **Open d20 house rules** or **Custom rules**. The three Custom choices share a list. No rules pauses both lists. The DM can record ongoing rules as you play. Check the wording, especially after agreeing to a suggestion. Edit or remove rules and choose **Save rules**. The saved wording takes precedence over older chat for future turns.

Use **Copy from campaign** to preview the same list in another adventure you own. **Add to draft** appends the text. For example, copy a rule for sneaking past a guard on a 4 or higher on a d6, then change the target to 5 here. Save to keep your version or choose **Discard**. Each group holds 4,000 characters. Changes stay separate, and the source keeps its original target. The [browser tests](../tests/browser.mjs) also cover missing sources and reviewing a changed list alongside your draft.

Campaigns from before the upgrade start in Open d20 regardless of your account default. Finish any interrupted turn under its original instructions. On the next new Open d20 action the DM looks for lasting player exceptions in the older conversation. Switching to Custom first postpones recovery. Review the result for omissions. Clearing the saved text after recovery leaves it cleared. Only saved text is available to copy.

## Choose a Dungeon Master

New campaigns start with **GPT-6.2 Sol**. Open [Campaign settings](../components/campaign-settings.tsx) with the gear to choose GPT-6 Luna, GPT-5.4 mini, GPT-6.1 Terra, GPT-6.2 Sol or GPT-6.3 Astra. The [browser test](../tests/browser.mjs) checks the [default DM](../lib/models.ts) and choosing a different DM before play.

Before the first send, the choice belongs to the draft. After that, each campaign has its own setting. The [database default](../supabase/migrations/20261226174404_default_dm_sol.sql) leaves existing campaigns and interrupted turns alone, as the [storage test](../tests/storage.test.ts) checks. A change in settings applies to the **next new action**. The selected DM handles character creation, narration, characters, locations and rules questions.

After the first reply, you can keep playing while GPT-6 Luna suggests a title from the opening exchange. If that request fails, the campaign keeps its [short title from the pitch](../lib/types.ts). A manual rename always wins. The [title tests](../tests/models.test.ts) cover the fallback and the timing.

## What the DM remembers

The [DM instructions](../lib/dungeon-master.ts) invite the player to shape a hero through conversation. The server sends the full saved conversation with each new action. That keeps small details such as a promise to an NPC available while we [measure cache reuse](ai-costs.md#measure-cache-reuse). A summary could omit a clue the player later needs.

The [journal service](../lib/journal-service.ts) adds relevant facts and compatible personal templates to the DM’s context. A matching bell zombie can reappear with the same traits and fresh health in another adventure. Individual possessions, injuries and discoveries stay local. A unique sword can change hands within a campaign. Templates cannot award a second copy. The DM and the checker can still miss details. The entire chat remains in the DM request, so very long adventures can still reach the context limit.

## Campaign journal

In the chat header, open the [journal](../components/journal.tsx). Choose Hero, Items, People, Creatures, Places or Rules, or search your discoveries. **View source turn** returns to the exchange. Open a place to see visits in story time. A week away from your browser takes no game time. A five-hour wait can change who is on duty. A last sighting records what you saw then.

In Open d20, the journal shows seconds and the current combat round. When a round begins, the clock counts its [six seconds](https://media.dndbeyond.com/compendium-images/srd/5.2/SRD_CC_v5.2.1.pdf#page=13) once across all participants. A different duration can come from a house rule. The [journal](../lib/world.ts) looks for a quoted headcount before expanding a pack. A score after a name, like “Sentry 12”, cannot create twelve sentries. Each creature has its own wounds. The headcount check recognizes digits and English number words alongside a matching creature name. If you fire a bow and the DM gives an explicit remaining arrow count, the [inventory update](../lib/world.ts) can reconcile a single stack without spending the same arrow twice. The journal records a last known place, so a sighting in the same room alone cannot establish melee reach.

Look under **Items** for confirmed weapons, armor and ammunition. Drawing or pocketing a potion keeps it in the same inventory. A handoff changes the holder. Drinking it removes one. [Journal tests](../tests/world.test.ts) cover these changes and a round split across several replies.

Outside combat, the [story clock](../lib/story-time.ts) can use an explicit arrival time in the narration to correct a travel estimate. For example, leaving at 8:45 AM and arriving at 9:00 AM takes fifteen minutes. The clock can match a repeated time to AM or PM in your opening description. Ambiguous times still depend on the journal checker. [World tests](../tests/world.test.ts) cover arrivals, midnight and combat.

Between turns, use the pencil to correct an entry. An empty item count means unknown. Zero removes a holding. The next action uses saved corrections. If a transfer fails because the starting count was wrong, enter the counts for both holders **after** the transfer. If the recipient is new and missing from the list, enter the sender’s remaining count. Mistlock credits the new recipient during the retry. When several turns are waiting, choose **Apply this edit after the oldest unchecked turn** for a repair to that turn. Save and retry the check. [Inventory tests](../tests/world.test.ts) cover partial repairs and later edits. If another tab changed the entry, compare your draft with the latest version before saving. Use **Manage rules** to change the active rules. [Browser scenarios](../tests/browser.mjs) exercise the journal on desktop and mobile.

A [separate model request](../lib/journal-check.ts) checks each completed exchange. An interrupted reply waits for completion. If **Journal catching up** appears, you can continue. The game retries during play or you can select **Retry check**. Reopening alone never starts a model request. [Inventory tests](../tests/world.test.ts) cover a late update after a correction.

For older adventures, **Build from past turns** checks each earlier exchange in order, with [a charge for each request](ai-costs.md#read-the-cost-log). Pause between turns and resume from the last successful check. Review the draft before saving. Newer records take precedence. **Build as I play** skips the scan permanently for this campaign. Existing chat stays available either way.

### Looking up rules

In Open d20 the DM can [look up a topic](../lib/srd.ts) in the campaign’s SRD 5.2.1 PDF. A matching passage gives the DM a page to consult. A match alone cannot guarantee a correct interpretation. After 90 days the next lookup attempts a fresh check. If the source is unavailable, keep the earlier passage or make a temporary ruling for this game. A house rule takes precedence over published defaults. [Reference tests](../tests/journal-rules.test.ts) cover outages, different rules and cost estimates.

## How much the DM writes

The [DM instructions](../lib/dungeon-master.ts) ask for about 20–50 words for a quick answer, 70–150 for a scene, 50–100 for combat or loot and 150–250 for detail on request. These are flexible targets for the whole reply across all five modes. Each model call still has a limit of 2,400 output tokens, including reasoning. The [turn tests](../tests/turn.test.ts) check the instructions and limit. Actual replies vary.

The DM can take more room when a reveal needs context or a quiet moment matters. A small detail can explain a character’s choice. For example, “The guard lowers her spear. Tied around her wrist is the blue ribbon you gave her daughter on the night of the flood.”

If you read an entire lighthouse manual, expect a summary you can act on right away. If you search the keeper’s desk, the DM should keep the two potions, the brass key and the warning that turning it sounds an alarm. You can ask about any detail.

## Finish an interrupted reply

The [game](../components/game.tsx) checks the saved turn after an interruption. Reopening the campaign costs nothing. Each choice below can start a [paid request](ai-costs.md#read-the-cost-log) with the same DM, action, rules and recorded rolls.

- **Continue reply** picks up from saved narration. The [turn route](../app/api/campaigns/%5Bid%5D/route.ts) saves partial text only when the model confirms a length cutoff and the final narration matches the stream. Continuing appends to the same reply and cannot roll again or change rules. If it stops again, you can continue from the last successful save.
- **Retry turn** asks for another answer when there is no saved narration. **Retry with a shorter reply** asks for the essentials in about 60 words or fewer for this attempt only. Both work on older interrupted turns, even when the cause is unknown.

If another tab has already saved more narration, the game loads the latest text for you to read before you continue. Clicking an outdated retry or continuation button costs nothing. The [turn tests](../tests/turn.test.ts) check that the [DM](../lib/dungeon-master.ts) skips the model call in that case.

Unsaved text can disappear after a disconnect. If the answer already finished, the [game](../components/game.tsx) loads it and sends the usual reply notification to screen readers. If the server is unreachable, choose **Reconnect** to check again. The [browser test](../tests/browser.mjs) checks the notification after a delayed response confirms the save.

## Recover an interrupted roll

Imagine you try to vault a gate. The server saves a **19**, then your connection drops before the DM describes the landing. You switch DMs and select **Retry turn**.

- The original DM uses the saved 19 with the same rules. New rolls also save the criteria for judging the result and any rule changes they depend on. The wording can change.
- If the server already finished, the app loads the saved reply without another generation. Otherwise, a disconnected attempt can hold the turn for up to 110 seconds.
- Your new DM takes over when you send the next action.

The [dice tool](../lib/dungeon-master.ts) rolls on the server. When a turn already has saved dice, the server supplies those rolls to the DM and disables new rolls for that reply. The [chat client](../components/game.tsx) reuses the turn ID and reloads the saved messages after a retry, even if the first response never reached the browser.

For a fresh Open d20 attack, the [DM receives earlier dice as past results](../lib/play-rules.ts). If it claims the roller is unavailable on a recognized English combat command, the server can hold back that answer and request a roll once before completing the turn. This can add a paid DM request. A question about a missing modifier can still pause play. The player can always check the actual dice in the conversation.

[Turn tests](../tests/turn.test.ts) check that rolls are saved before display and cannot be replaced on recovery. The [storage test](../tests/storage.test.ts) checks model selection across retries. The [browser test](../tests/browser.mjs) checks the recovered 19 appears without a manual refresh.

## Combat and campaign endings

An ally can act while your hero is down. In Open d20 the [DM](../lib/play-rules.ts) should play through other combatants and mandatory saves in initiative order until you can decide something. Reactions, missing information and explicit pauses can still interrupt play. If a fresh reply hands the turn to someone else, the server can resume up to twice within the same exchange, subject to the usual roll and request limits. These follow-ups can add [DM charges](ai-costs.md#read-the-cost-log).

If an ally starts giving your unconscious hero a potion, the DM should resolve the healing before handing control back. After nine tool rounds or sixteen dice requests, the server can make one last paid request to narrate the saved results without rolling again. If the DM still has forced actions to play, it can signal “Combat continues.” On an older save or at the limit, **Continue combat** requests the next stretch of play. You can also ask a question. The [fallback](../lib/combat.ts) recognizes some explicit English handoffs and can miss others. Opening the game alone never requests narration. [Turn tests](../tests/turn.test.ts) cover intervening combatants, player choices and the limit.

Zero HP can leave a hero unconscious. When the DM confirms the **last player character has died**, the [ending tool](../lib/dungeon-master.ts) generates a short epilogue. The DM judges the outcome using the campaign rules. Mistlock saves the ending with the reply and closes play in that campaign. A journal check that cannot verify every final change can still mark an established hero **Deceased**. If you see a review notice, compare the recorded stats and inventory with the last reply. [Ending tests](../tests/world.test.ts) cover a transfer with an unknown recipient. You can still read it, see its journal and choose any of three paths in the [game](../components/game.tsx).

- **Start a new campaign** opens the usual pitch screen.
- **Continue with a new hero** opens a copy with the same history and consequences. Describe the next hero. The fallen hero moves to People with their belongings once the journal reaches the ending.
- **Return to last safe point** opens a copy through the latest safe scene recorded by the journal checker. A scene in combat cannot qualify. If there is no recorded safe point, the copy starts with the original pitch ready to edit and replay.

The branches leave the ending intact. Opening a copy makes no model request. The [browser scenarios](../tests/browser.mjs) exercise all three paths. [Storage tests](../tests/storage.test.ts) check that another tab cannot play past the ending.

## Open d20 attribution

This work includes material from the System Reference Document 5.2.1 (“SRD 5.2.1”) by Wizards of the Coast LLC, available at [D&D Beyond](https://www.dndbeyond.com/srd). The SRD 5.2.1 is licensed under the [Creative Commons Attribution 4.0 International License](https://creativecommons.org/licenses/by/4.0/legalcode). Mistlock summarizes selected mechanics and adapts them for solo play.
