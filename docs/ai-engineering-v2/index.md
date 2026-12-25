# Respondí AI Engineering v2

**Status:** draft for review.

## Overview

Today Respondí is a receptionist: it answers customer questions on WhatsApp, Messenger and Instagram with the information each business loaded. v2 turns it into an assistant that can also **sell**, **book** and **take care of after-sales**, without becoming several bots.

The solution rests on three concepts:

- **Skill:** what the assistant knows how to do. Each one is a package of instructions, data and tools: Reception, Sales, Booking and After-sales.
- **Agent:** the one that runs the skill. The customer always talks to a single voice, whichever skill is active.
- **State:** what's in progress or got created: a cart, a booking draft, an order, an appointment. Structured records, never the chat text.

Every message goes through the same four steps:

```
Message ──► 1. Input Guardrails ──► 2. Routing ──► 3. Agent execution ──► 4. Post-processing
            rules in code          memory + state   runs the skill         delivery, memory,
            (no LLM)               picks the skill  (context, tools,       state, metering,
                                                    actions, reply)        escalation
```

Reception is the simplest skill: it loads its context and writes the reply, which is exactly what Respondí does today. The other skills add an agent loop with tools and actions on top of it.

Principles that don't change:

- **We don't store conversations.** The conversation memory lasts one hour after the last message. State keeps only structured data.
- **Respondí never charges on behalf of the business.** The owner sends their own payment link or bank details.
- **One source of truth.** Each piece of business data lives in one place.
- **The owner is in control.** The agent never promises what the business didn't load, and nothing is created without confirmation.

## Reading order

| # | Document | What it answers |
|---|---|---|
| 1 | [`01-architecture.md`](01-architecture.md) | How a message flows, what data is used at each step, and what each skill is |
| 2 | [`skills/`](skills/) | Per skill: when it runs, its context, tools, actions, state, behavior rules and evals. Read in order: [reception](skills/reception.md), [sales](skills/sales.md), [booking](skills/booking.md), [after-sales](skills/after-sales.md) |
| 3 | [`02-state-model.md`](02-state-model.md) | The life cycle of carts, booking drafts, orders and appointments |
| 4 | [`03-tool-contracts.md`](03-tool-contracts.md) | What each tool receives and returns, and how it fails: the boundary between the model and the code |
| 5 | [`04-evals.md`](04-evals.md) | How we measure that each skill works before and after shipping it |
| 6 | [`05-failure-modes.md`](05-failure-modes.md) | What can go wrong and what the system does about it |
| 7 | [`06-models-cost-latency.md`](06-models-cost-latency.md) | Which model runs each step, and the time and cost budgets |
| 8 | [`07-observability.md`](07-observability.md) | What we measure in production, without personal data |
| 9 | [`adr/`](adr/) | Why we decided what we decided. See the list below |

## Decisions (ADRs)

| ADR | Decision | Status |
|---|---|---|
| [0001](adr/0001-single-agent-with-skills.md) | A single agent with skills, not multiple agents with handoffs | Accepted |
| [0002](adr/0002-retrieval-inside-agent-execution.md) | Retrieval and generation live inside Agent execution | Accepted |
| [0003](adr/0003-no-conversation-storage.md) | Conversations aren't stored; state is structured only | Accepted |
| [0004](adr/0004-respondi-does-not-charge.md) | Respondí doesn't charge on behalf of the business | Accepted |
| [0005](adr/0005-confirmation-before-actions.md) | Nothing is created without confirmation | Proposed |

## Related documents

- Current flow (v1): [`../architecture/ai-flow.md`](../architecture/ai-flow.md)
- Implementation plan: [`../ai-v2-implementation-plan/0_plan-general.md`](../ai-v2-implementation-plan/0_plan-general.md) and [`../ai-v2-implementation-plan/1_avisos.md`](../ai-v2-implementation-plan/1_avisos.md)

## Open questions across documents

- Which skill ships first: Sales (needs inventory and search) or Booking (needs an availability model). Booking may be quicker, given current customers are gyms and service businesses.
- Which skills go in which plan, and how skills count against usage.
- Retention periods for carts, orders and appointments.
- Which model runs the agent loop, to be decided with evals.
