# Mistlock project wiki

[PR #1](https://github.com/lggarrison/llm-rpg/pull/1) introduces a solo D&D campaign you can leave and resume. You create a character and play in the same conversation. The Dungeon Master (DM) narrates the adventure, and the server rolls the dice.

## Play your first scene

1. Sign in with an invited email address and its one-time code. Choose **New campaign**.
2. Edit a suggested opening or write your own. For example, _I’m a lighthouse keeper’s apprentice. Tonight the lamp is burning underwater. I want a mystery with very little combat._
3. Send the message to save the campaign. Describe your hero as the DM asks questions, or start with an action. Try _I tie a rope around my waist and follow the light._ The reply streams into the chat.
4. Close the tab. When you return, select the campaign in the sidebar to read the saved conversation and rolls. Reopening it makes no model calls.

On a keyboard, Enter sends and Shift+Enter adds a line break. On a touch screen, use the send arrow. Unsent drafts live in the current tab and can disappear on reload.

## Manage a campaign

Use the gear in the chat header to choose the DM and check spending. The **…** menu beside a campaign in the sidebar lets you rename or delete it.

- **Rename** accepts a single line of up to 96 characters. Your name takes precedence even if the automatic title arrives later.
- **Delete** asks for confirmation. It permanently removes the conversation and dice. If a turn or title is still saving, try again shortly. Deleting the active campaign opens a fresh draft. [Export your cost log](ai-costs.md#read-the-cost-log) first if you need a copy.

## How it works

| Question                                                  | Read                                        |
| --------------------------------------------------------- | ------------------------------------------- |
| Where is the story saved and who can read it?             | [Architecture and storage](architecture.md) |
| What does the DM remember? What if a roll is interrupted? | [Gameplay and retries](gameplay.md)         |
| Why does the cost estimate change as I play?              | [AI costs and caching](ai-costs.md)         |

## What still needs playtesting

The [browser test](../tests/browser.mjs) simulates the game API on desktop and mobile. It checks the controls and recovery flows. A full hour of live play, continuity on the next day and the hosted sign-in flow still need a human playtest. See [local setup](../README.md#local-setup) and the [playtest checklist](../README.md#verification).
