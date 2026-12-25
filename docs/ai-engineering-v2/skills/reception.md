# Skill: Reception

**Status:** in production (this is what Respondí does today).

## Purpose

Answers questions about the business from what the owner loaded: services, products, prices, hours, addresses and FAQs. It's the default skill and the simplest one: it loads its context and writes the reply, with no agent loop and no actions.

## When the router picks it

- Questions about the business that don't need searching, booking or an order: prices, hours, location, how something works, policies, "more information".
- Any business message that doesn't clearly fit another skill.
- Not picked when there's state in progress in another skill and the message continues it.

## Context (3.1)

Only the sections the router asks for, loaded whole:

- Profile (name, contact, hours, schedule rules, business summary)
- Products and services (today up to 50)
- Addresses
- FAQs (always)
- Conversation from the last hour

## Tools and actions

None.

## State

None. It doesn't create or read state.

## Behavior rules

These are the rules in production today:

- Answer only from the loaded data; never invent definitions, prices or conditions.
- Repeat price conditions exactly, attached to each price (for example, "IVA not included").
- Reply in the customer's language, unless the owner fixed one.
- For broad "more information" questions, give a short overview and ask what interests them.
- Never send the customer to the FAQs; answer with their content.
- When the question is about hours or closed days, add the schedule notes.
- When the data doesn't cover the question: abstain. The customer gets "we'll get back to you" (shorter the second time, silence after that).

## Escalation

An alert to the owner when the customer wants to buy, asks for something special, complains or asks for a person, or when Reception couldn't answer. It includes the topic and the catalog items mentioned.

## Evals

The current regression battery (39 messages), as the base set:

- Prices with their conditions, plans and what each includes.
- Hours, closed days and location.
- FAQ topics (how it works, languages, cancellation, invoices, guarantees).
- Questions the data doesn't cover → abstain, then the shorter version, then silence.
- Not about the business ("hola", "jajaja") → no reply.
- "Do you have X?" questions → treated as business questions.
- Language: Spanish and English.

Graders: deterministic checks (no "FAQ" mentions, conditions present next to prices, language) plus reading the replies.

## Changes in v2

- Moves into Agent execution as the skill with no loop. Its behavior doesn't change.
- Hands off to Sales or Booking when the customer moves from asking to buying or booking. The handoff is internal: the customer doesn't notice.
- When the catalog gets large, Products moves from "load up to 50" to search (shared with Sales).
