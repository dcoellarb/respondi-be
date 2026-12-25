# 02. State model

State is everything the assistant keeps beyond the one-hour conversation memory: what's in progress with a customer, and what got created. This document defines each record, its life cycle, who changes it and how long it lives.

## Principles

- **Structured only.** State holds fields (product, size, date, name, address), never message text or conversation summaries.
- **Owned by the business.** Every record belongs to one account and one customer of that account.
- **Code moves the state, not the model.** The agent proposes changes through tools; the code validates them and writes them. The model never writes a record directly.
- **Everything expires.** Records in progress expire on their own, and created records follow a retention period.
- **Visible to the owner.** Every created record appears in the owner's panel.

## Records

| Record | Created by | Purpose | Expires |
|---|---|---|---|
| **Cart** | Sales skill | Products the customer is choosing | When it becomes an order, or when abandoned (to be defined, e.g. 24 hours of inactivity) |
| **Booking draft** | Booking skill | Service, date and time being set up | When it becomes an appointment, or when the hold expires (to be defined, e.g. 10 minutes) |
| **Order** | Sales skill, after confirmation | A purchase the owner confirms, charges and ships | Retention to be defined (legal and business needs) |
| **Appointment** | Booking skill, after confirmation | A booked slot for a service | Retention to be defined (e.g. some months after it takes place) |
| **Change or return request** | After-sales skill | A request the owner approves or rejects | Retention to be defined |

## Life cycles

### Cart

```
open ──► submitted (becomes an order)
  │
  └────► abandoned (expires)
```

- **open:** the agent adds or removes items. One open cart per customer.
- **submitted:** the customer confirmed; an order is created and the cart closes.
- **abandoned:** no activity for the expiry period. Optionally an alert to the owner ("abandoned cart") so they can follow up by hand.

### Booking draft

```
collecting ──► held ──► confirmed (becomes an appointment)
                 │
                 └────► expired (slot released)
```

- **collecting:** the agent gathers service, day and time.
- **held:** a free slot is reserved for a short time while the customer confirms, so nobody else takes it.
- **confirmed:** the appointment is created and the draft closes.
- **expired:** the customer didn't confirm in time; the slot is released.

### Order

```
new ──► payment_sent ──► paid ──► shipped ──► delivered
 │           │             │         │
 └───────────┴─────────────┴─────────┴──► cancelled
```

| Status | Who moves it | How |
|---|---|---|
| new | Agent | Created after the customer confirms; alert "new order" to the owner |
| payment_sent | Owner | Sends their payment link or bank details from the panel |
| paid | Owner | Marks it paid (for example, after checking the transfer receipt) |
| shipped | Owner | Marks it shipped |
| delivered | Owner | Marks it delivered |
| cancelled | Owner, or customer through the agent before it's paid | The agent can only request the cancellation once paid |

### Appointment

```
booked ──► attended
  │   └──► no_show
  ├──────► rescheduled (a new appointment replaces it)
  └──────► cancelled
```

| Status | Who moves it | How |
|---|---|---|
| booked | Agent | Created after the customer confirms; alert "new booking" to the owner |
| rescheduled | Customer through the agent, or owner | Only to a free slot; the old one is released |
| cancelled | Customer through the agent, or owner | Following the business's cancellation policy |
| attended / no_show | Owner | Marked after the appointment |

### Change or return request

```
pending_owner ──► approved
      └─────────► rejected
```

Created by the after-sales skill after the customer confirms. Only the owner approves or rejects it; the agent never promises the outcome.

## How state is used in the flow

| Step | Use |
|---|---|
| 2.1 Memory load | Loads the open cart or booking draft with this customer |
| 2.2 Classification | If there's state in progress, keeps the customer in that skill |
| 3.1 Context loading | A short, structured summary of the state goes into the agent's context |
| 3.3 Actions | Tools create or change records |
| 4.3 State update | Saves the state in progress and refreshes its expiry |
| 4.5 Escalation | New order, new booking, cancellation and abandoned cart alerts |

## Storage

Same DynamoDB table as the rest of the account, under the account's partition, with the same `expiresAt` TTL mechanism used today. Keys to be defined at implementation. Records are linked to the customer by their channel identifier (phone on WhatsApp, user ID on Messenger and Instagram), as alerts are today.

## Privacy

Orders and appointments store personal data of the business's customers (name, phone, delivery address). Before shipping:

- Update the privacy policy: what is stored, for what and for how long.
- Update the terms: the agent can make mistakes in price or stock, and the business confirms each order before charging.
- Keep analytics free of personal data, as today.

## Open questions

- Expiry of carts and holds, and whether an abandoned cart deserves an alert.
- Retention of orders, appointments and requests.
- Whether a customer can have more than one open order or booking draft at a time.
