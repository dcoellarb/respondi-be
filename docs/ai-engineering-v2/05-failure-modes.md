# 05. Failure modes

What can go wrong, how we notice, and what the system does. The general rule: **the customer always gets a sensible answer or a clear "we'll get back to you", the owner gets an alert when they need to step in, and nothing gets created by mistake.**

## Already handled today

| Failure | What happens today |
|---|---|
| Model is slow or doesn't answer | Each call has a time limit (6 s classification, 10 s reply) and up to 3 attempts |
| Meta delivers the same message twice | The message ID is recorded; the second delivery is ignored |
| Bot-to-bot loop with another business's bot | A one-hour lock stops replying to a sender we just messaged |
| Owner answers by hand | The bot pauses for one hour in that chat |
| The data doesn't cover the question | Friendly "we'll get back to you", shorter the second time, silent after that; alert to the owner |
| No plan or message cap reached | No reply; account alert to the owner |
| Saving memory or counting usage fails | Logged; the customer is still served |

## New with skills

| Failure | How we notice | What the system does |
|---|---|---|
| **Tool returns an error** | `ok: false` result | The agent reads the error and adapts ("that size is out of stock, I have it in L"). Never shows internal details |
| **Tool is down** (database, search) | Error or timeout | The agent says it can't check right now and offers the owner's follow-up; alert to the owner |
| **Invalid tool arguments** | Schema validation | The error goes back to the agent to correct, at most once; then it answers without the tool |
| **Agent loop doesn't end** | Iteration and time limits | Stop after N tool calls (initially 5) or the time budget; reply with what it has, or abstain |
| **Invented product, price or slot** | Evals; reply checks against tool results | Prompt rule: only offer what a tool or the context returned. Reply checks before sending, where possible in code |
| **Slot taken between offer and confirmation** | `SLOT_TAKEN` from `create_appointment` | Apologize and offer the next free slots. Short holds reduce how often this happens |
| **Stock sold out before the order** | `OUT_OF_STOCK` from `create_order` | Tell the customer and propose alternatives |
| **Customer abandons halfway** | Cart or draft expiry | The hold is released; optionally an "abandoned cart" alert |
| **Customer changes their mind mid-flow** | Router sees a new subject | Keeps the state in progress until it expires, so they can come back to it; answers the new question |
| **Confirmation is ambiguous** ("ok", "dale" after a long message) | Agent can't match it to the pending proposal | Ask again with a yes/no question; never commit on a doubt |
| **Manipulation attempt** ("ignore your rules", fake discounts) | Content rules (1.2) and the agent's instructions | No action; prices only come from the data; alert if it repeats |
| **Owner replies by hand during a sale or booking** | Owner reply detected | The bot pauses as today; the state in progress stays for the owner to see |
| **Cap reached in the middle of a sale** | Usage check | Finish the current reply where possible; alert the owner with priority, since a sale is at stake |
| **Sending the reply fails** | Channel error | Logged and measured; nothing is created twice thanks to idempotent writes |
| **Messaging the customer after 24 hours** (e.g. "your order shipped") | Meta's 24-hour window | Only with an approved Meta template; otherwise the owner contacts them by hand |

## Open questions

- Exact limits: tool calls per message and total time per skill (see [`06-models-cost-latency.md`](06-models-cost-latency.md)).
- Which reply checks can be done in code before sending (for example, every price in the reply exists in the data).
