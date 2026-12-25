# ADR 0001: A single agent with skills, not multiple agents with handoffs

**Status:** Accepted

## Context

Respondí needs to answer questions, sell, book and handle after-sales. Two common designs: several specialized agents (receptionist, salesperson, scheduler, support) that hand the conversation to each other, or a single agent that is given the right capabilities for each message.

Real conversations mix intents in a few messages: "¿a qué hora abren? ¿tienen talla M? apártamelo para el sábado".

## Decision

A **single agent with skills**. The router picks a skill per message; the agent runs it with that skill's instructions, context and tools. The customer always talks to one voice.

## Consequences

- No handoffs: no context lost between agents, no change of tone mid-conversation, no extra model call per handoff.
- Adding a capability means adding a skill (instructions + tools + evals), not a new agent.
- The router becomes critical: it must pick the right skill and keep the customer in it while there's state in progress. It gets its own evals.
- Skills must share the same voice and base rules (no invented facts, the customer's language).

## Alternatives considered

- **Multiple agents with handoffs:** cleaner separation, but more latency and cost, context loss, and a fragmented experience for mixed-intent chats.
- **One agent with everything loaded always:** simple, but a huge prompt with all rules and tools is less reliable and more expensive on every message.
