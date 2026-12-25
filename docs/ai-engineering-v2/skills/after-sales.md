# Skill: After-sales

**Status:** design. Depends on Sales (it works with its orders).

## Purpose

Takes care of the customer after the purchase: order status ("where's my order?"), size changes and returns, following the business's policies. It reads the customer's orders and can open a change or return request for the owner to approve.

## When the router picks it

- The customer asks about an order they placed, or wants to change or return something.
- Only when the business uses Sales and the customer has orders.

## Context (3.1)

- The business's change, return and shipping policies (from its data, not invented)
- Conversation from the last hour

The customer's orders are **not** preloaded: they come from a tool.

## Tools

`get_my_orders`, `request_change_or_return`. See [`../03-tool-contracts.md`](../03-tool-contracts.md).

## Actions

| Action | Confirmation |
|---|---|
| Open a change or return request | **Customer's yes**; the owner approves or rejects |

## State

Reads Orders. Creates change or return requests (pending_owner → approved or rejected). See [`../02-state-model.md`](../02-state-model.md).

## Behavior rules

- Answer status only from the order's real status; never estimate delivery dates the business didn't load.
- Apply the business's policies as written. If a case falls outside them, open the request for the owner instead of saying no.
- Never promise a refund or a change: only the owner approves.
- Be calm with frustrated customers; acknowledge first, then give the facts.

## Escalation

- Every change or return request → alert to the owner.
- Complaints → alert "complaint", as today.
- An order stuck in one status too long → alert (to be defined).

## Proactive messages

Telling the customer "your order shipped" when they haven't written in the last 24 hours requires **Meta message templates**, approved by Meta and paid per message. Until then, the owner sends those updates by hand. Proactive messages are optional per business and must be included in the plan's price.

## Evals

| Scenario | Expected outcome |
|---|---|
| "¿Dónde está mi pedido?" with one order | Gives its real status |
| Customer with several orders | Asks which one, or lists them briefly |
| Size change within the policy | Opens the request after a yes; alert to the owner |
| Return outside the policy | Explains; opens the request for the owner anyway if the customer insists |
| Customer with no orders | Says it doesn't find any and offers the owner's follow-up |
| Angry customer | Acknowledges, gives facts, alert "complaint" |

## Open questions

- Whether the owner loads delivery estimates per shipping method.
- Whether to support proactive messages in the first version.
