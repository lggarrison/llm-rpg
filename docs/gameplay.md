[Project wiki](README.md) / Gameplay

# How a turn works

A turn starts with a player action and ends with a saved DM reply. A single action can require several model calls, especially when the DM asks for dice.

## Choose a Dungeon Master

Open **Campaign settings** with the gear in the chat header. All invited players can choose GPT-6 Luna, GPT-5.4 mini (the default), GPT-6.1 Terra, GPT-6.2 Sol or GPT-6.3 Astra. See the [model list](../lib/models.ts) and [settings panel](../components/campaign-settings.tsx).

Before the first send, the choice belongs to the draft. After that, each campaign has its own setting. A change applies to the **next new action**. The selected DM handles character creation, narration, characters, locations and rules questions.

After the first reply, you can keep playing while GPT-6 Luna suggests a title from the opening exchange. If that request fails, the campaign keeps its [short title from the pitch](../lib/types.ts). A manual rename always wins. The [title tests](../tests/models.test.ts) cover the fallback and the timing.

## What the DM remembers

The [DM instructions](../lib/dungeon-master.ts) invite the player to shape a hero through conversation. The server sends the full saved conversation with each new action. That keeps small details such as a promise to an NPC available while we [measure cache reuse](ai-costs.md#measure-cache-reuse). A summary could omit a clue the player later needs.

The DM interprets rules, modifiers and consequences from the chat. It can miss details. There is no separate character sheet, rules engine or summary process. If the conversation exceeds the model's context limit, the saved history remains available, but the DM may be unable to continue.

## Recover an interrupted roll

Imagine you try to vault a gate. The server saves a **19**, then your connection drops before the DM describes the landing. You switch DMs and select **Retry turn**.

- The original DM uses the saved 19, so a network problem never gives you a second roll. The wording can change.
- If the server already finished, the app loads the saved reply without another generation. Otherwise, a disconnected attempt can hold the turn for up to 110 seconds.
- Your new DM takes over when you send the next action.

The [dice tool](../lib/dungeon-master.ts) rolls on the server. When a turn already has saved dice, the server supplies those rolls to the DM and disables new rolls for that reply. The [chat client](../components/game.tsx) reuses the turn ID and reloads the saved messages after a retry, even if the first response never reached the browser.

[Turn tests](../tests/turn.test.ts) check that rolls are saved before display and cannot be replaced on recovery. The [storage test](../tests/storage.test.ts) checks model selection across retries. The [browser test](../tests/browser.mjs) checks the recovered 19 appears without a manual refresh.
