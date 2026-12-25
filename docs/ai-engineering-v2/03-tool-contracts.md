# 03. Tool contracts

Tools are the boundary between the model and the code. The model decides *which* tool to call and with what arguments; the code decides *whether* it's allowed and does the work. Most agent bugs happen at this boundary, so every tool is specified here before it's built.

## Conventions for every tool

- **The code scopes every call.** The account and the customer are added by the code from the message being handled, never passed by the model. A tool can't read or change another business's or another customer's data, whatever the model asks.
- **Validated input.** Arguments are checked against a schema before running. Invalid arguments return an error the model can read and correct.
- **Errors are results, not crashes.** A tool always returns `{ ok: true, ... }` or `{ ok: false, error: { code, message } }`. The message is written for the model ("that size is out of stock"), with no internal details.
- **Small outputs.** Tools return only what the agent needs to answer, capped in size (for example, at most 5 search results), to keep context short and cheap.
- **Read tools are free to call.** Write tools change state and follow the confirmation rule below.
- **Idempotent writes.** Each write carries an idempotency key, so a retry never creates a second order or appointment.
- **Logged without personal data.** Each call records tool name, outcome and duration for observability (see [`07-observability.md`](07-observability.md)).

## Confirmation rule for write tools

Write tools that create or cancel something follow **propose → confirm → commit**:

1. The agent proposes ("Vestido Lino talla M, 45 USD, envío a Quito. ¿Confirmas el pedido?"). The proposal is saved in the state in progress.
2. The customer confirms in their next message.
3. Only then can the agent call the commit tool, and the code checks that a matching proposal exists.

Adding to a cart or holding a slot don't need confirmation: they're reversible and expire on their own. See [ADR 0005](adr/0005-confirmation-before-actions.md).

## Tools by skill

Reception has no tools: it works with the context loaded in step 3.1.

### Sales

| Tool | Type | Input | Output | Main errors |
|---|---|---|---|---|
| `search_catalog` | Read | `query` (text), optional filters: `category`, `attributes` (e.g. size, color), `maxPrice`, `inStockOnly` | Up to 5 items: id, name, price, price conditions, short description, available variants | `NO_RESULTS` |
| `get_product` | Read | `productId` | Full item: variants with stock, price per variant, images | `NOT_FOUND` |
| `update_cart` | Write, no confirmation | `action` (`add`, `remove`, `set_quantity`), `productId`, `variant`, `quantity` | Cart: items, subtotal, price conditions (e.g. "IVA not included") | `OUT_OF_STOCK`, `NOT_FOUND`, `INVALID_VARIANT` |
| `propose_order` | Write, no confirmation | `delivery` (method, address, name) | Summary to show the customer, saved as the pending proposal | `EMPTY_CART`, `MISSING_DELIVERY_DATA` |
| `create_order` | Write, **after confirmation** | `proposalId` | Order: id, status `new`, total | `NO_PENDING_PROPOSAL`, `PROPOSAL_CHANGED`, `OUT_OF_STOCK` |

### Booking

| Tool | Type | Input | Output | Main errors |
|---|---|---|---|---|
| `find_free_slots` | Read | `serviceId`, `dateFrom`, `dateTo`, optional `timeOfDay` (morning, afternoon, evening) | Up to 5 slots: start, end, place, who attends | `NO_SLOTS`, `SERVICE_NOT_BOOKABLE` |
| `hold_slot` | Write, no confirmation | `serviceId`, `start`, customer `name` | Booking draft held, with expiry time | `SLOT_TAKEN` |
| `create_appointment` | Write, **after confirmation** | `draftId` | Appointment: id, status `booked`, date and place | `NO_HELD_DRAFT`, `HOLD_EXPIRED`, `SLOT_TAKEN` |
| `get_my_appointments` | Read | none (customer comes from the code) | Upcoming appointments: id, service, date, status | none |
| `reschedule_appointment` | Write, **after confirmation** | `appointmentId`, new `start` | Updated appointment | `NOT_FOUND`, `SLOT_TAKEN`, `TOO_LATE_TO_CHANGE` |
| `cancel_appointment` | Write, **after confirmation** | `appointmentId` | Cancelled appointment, and whether the cancellation policy applies | `NOT_FOUND`, `TOO_LATE_TO_CANCEL` |

### After-sales

| Tool | Type | Input | Output | Main errors |
|---|---|---|---|---|
| `get_my_orders` | Read | optional `status` | Recent orders: id, items, status, dates | none |
| `request_change_or_return` | Write, **after confirmation** | `orderId`, `type` (`change`, `return`), `items`, `reason` (from a fixed list) | Request: id, status `pending_owner` | `NOT_FOUND`, `OUTSIDE_POLICY` |

## Open questions

- Search engine for `search_catalog` (filters in DynamoDB, a search service, or semantic search) — stage 2 of the [implementation plan](../ai-v2-implementation-plan/0_plan-general.md).
- Availability model behind `find_free_slots`: duration, capacity, staff and blocked times.
- Whether the owner's own payment link or bank details are attached by the agent or only by the owner from the panel.
