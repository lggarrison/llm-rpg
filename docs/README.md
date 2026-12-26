# Mistlock project wiki

Mistlock saves a solo adventure you can leave and resume. You create your hero and play in the same conversation with the Dungeon Master (DM).

## Play your first scene

1. Sign in with an invited email address and its one-time code. Choose **New campaign**.
2. Check the [ruleset](gameplay.md#choose-a-ruleset) above the opening message. It starts at **Open d20**. Choose the label to change it without losing your pitch. Try _I’m a lighthouse keeper’s apprentice. Tonight the lamp is burning underwater. I want a mystery with very little combat._
3. Send the message to save the campaign. Describe your hero as the DM asks questions, or start with an action. Try _I tie a rope around my waist and follow the light._ The reply streams into the chat.
4. Close the tab. When you return, select the campaign in the sidebar to read the saved conversation and rolls. Reopening it makes no model calls.

On a keyboard, Enter sends and Shift+Enter adds a line break. On a touch screen, use the send arrow. Unsent drafts live in the current tab and can disappear on reload.

## Manage a campaign

Open [Campaign settings](../components/campaign-settings.tsx) from the gear to choose the DM or check spending. Under **RPG ruleset**, use **This campaign** for the current adventure and **Account default** for new ones. You can [edit or copy rules](gameplay.md#edit-and-reuse-rules) between turns. The **…** menu beside a campaign in the sidebar lets you rename or delete it.

- **Rename** accepts a single line of up to 96 characters. Your name takes precedence even if the automatic title arrives later.
- During combat, use [Continue combat and the ending choices](gameplay.md#combat-and-campaign-endings) if the DM stops on another character’s turn or the last hero dies.
- Open **Journal** in a saved campaign to [review discoveries, correct a quantity or build from past turns](gameplay.md#campaign-journal). Reading and editing are free. Scanning past turns uses paid calls.
- **Delete** asks for confirmation. It permanently removes that campaign's conversation, journal, rules and dice. Reusable designs in the account library stay available. If a turn, journal check or title is still saving, try again shortly. Deleting the active campaign opens a fresh draft. [Export your cost log](ai-costs.md#read-the-cost-log) first if you need a copy.

## How it works

| Question                                                  | Read                                        |
| --------------------------------------------------------- | ------------------------------------------- |
| Where is the story saved and who can read it?             | [Architecture and storage](architecture.md) |
| What does the DM remember? What if a roll is interrupted? | [Gameplay and retries](gameplay.md)         |
| Why does the cost estimate change as I play?              | [AI costs and caching](ai-costs.md)         |

## What still needs playtesting

The [browser test](../tests/browser.mjs) simulates the game API on desktop and mobile. It checks the controls and recovery flows. A full hour of live play, continuity on the next day and the hosted sign-in flow still need a human playtest. See [local setup](../README.md#local-setup) and the [playtest checklist](../README.md#verification).
