# ADR 0002: Retrieval and generation live inside Agent execution

**Status:** Accepted

## Context

In v1, Retrieval (load the data sections the router picked) and Generation (write the reply) are separate steps of the flow. With skills, each one needs data differently: Reception loads whole sections, Sales searches the catalog, Booking checks free slots that change all the time.

## Decision

A single **Agent execution** step runs the selected skill, and contains:

1. Context loading (data the skill always needs, loaded up front)
2. Agent loop (tools for live or specific data)
3. Actions (tools that create or change state)
4. Response generation

## Consequences

- Each skill decides what data it needs and how to get it.
- Reception keeps working exactly as today: context loading + response generation, with no loop.
- Up-front loading stays for stable, small data (cheaper and faster); tools are used for live data (stock, slots, orders).

## Alternatives considered

- **Keep Retrieval as a separate step for all skills:** forces every skill to preload data, which doesn't work for live data or large catalogs.
- **Only tools, no up-front loading:** flexible, but slower and more expensive for simple questions, which are most messages.
