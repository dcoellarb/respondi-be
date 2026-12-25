# ADR 0003: Conversations aren't stored; state is structured only

**Status:** Accepted

## Context

Respondí publicly promises it doesn't keep a history of conversations. The memory of each chat lasts one hour after the last message. Selling and booking need to keep information longer: carts, orders, appointments.

## Decision

- The conversation memory stays at **one hour**. It isn't extended for any skill.
- Everything that lives longer is **structured state**: specific fields (product, size, date, name, address), never message text or conversation summaries.
- Alerts follow the same rule: identifier, name, reasons, topic and catalog items for seven days.

## Consequences

- The public claim stays true and unchanged.
- The agent can't rely on "what the customer said last week"; it relies on their orders and appointments.
- Orders and appointments still hold personal data: the privacy policy and terms must say what, why and for how long before they exist.

## Alternatives considered

- **Store conversations or summaries:** more context for the agent, but it breaks a public promise and increases privacy risk.
