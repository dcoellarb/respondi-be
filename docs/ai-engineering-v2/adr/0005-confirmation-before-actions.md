# ADR 0005: Nothing is created without confirmation

**Status:** Proposed

## Context

With skills, the agent can create orders and appointments, and cancel or change them. A model can misunderstand a message, and a customer can say "ok" to something they didn't read. A wrong order or booking costs the business money and trust.

## Decision

Write tools that create, cancel or change something follow **propose → confirm → commit**:

1. The agent shows a clear summary and asks for a yes.
2. The customer confirms in their next message.
3. The code only accepts the commit if a matching pending proposal exists.

Reversible steps that expire on their own (adding to a cart, holding a slot for a few minutes) don't need confirmation. Orders also need the owner's confirmation before charging.

## Consequences

- One more message per action for the customer.
- An action without confirmation becomes a zero-tolerance metric in evals and an alert in production.
- Ambiguous answers ("ok", "dale" after a long message) make the agent ask again instead of committing.

## Alternatives considered

- **Let the model decide when it's confirmed:** fewer messages, but the model can't be the only guarantee for actions with real consequences.
- **Owner approval for everything:** safest, but too slow for bookings, which customers expect to be immediate.
