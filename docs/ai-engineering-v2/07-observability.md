# 07. Observability

What we measure in production to know the assistant is working, where it fails and whether it sells. Same rule as today: **no personal data in analytics.** No names, phones, customer identifiers, message text or the model's free-text reasons.

## Today

- **PostHog `message_processed`:** one event per customer message, with the channel, outcome (`replied`, `fallback_sent`, `fallback_skipped`, `not_business_related`, `cap_reached`, `no_plan`, `reply_blocked`, `error`), the failed step on errors, the data sources used, whether the owner should step in (`attention`), alert reasons and whether an alert was opened.
- **PostHog `alert_resolved`:** how an alert was handled (owner reply or by hand) and how long it took. The frontend also records when the owner opens a chat or a conversation from an alert.
- **CloudWatch logs** for errors and debugging.
- **PostHog alert** for subscription cancellations.

## Additions in v2

**On `message_processed`:**

| Property | Example | Purpose |
|---|---|---|
| `skill` | `booking` | Which skill handled the message |
| `skill_continued` | `true` | Whether the router kept the customer in a skill with state in progress |
| `tool_calls` | `3` | Loop length |
| `tools_used` | `find_free_slots,hold_slot` | Which tools, in order |
| `tool_errors` | `SLOT_TAKEN` | Error codes, never messages |
| `action` | `appointment_created` | What got created or changed |
| `latency_ms` per step | `router: 800, agent: 6200` | Where the time goes |
| `model` and token counts | `nova-pro, in: 2100, out: 180` | Cost per message and per skill |

**New events:**

| Event | When | Properties |
|---|---|---|
| `cart_created`, `cart_abandoned` | Cart life cycle | Items count, value range |
| `order_created`, `order_status_changed` | Order life cycle | Status, value range, minutes since created |
| `appointment_created`, `appointment_status_changed` | Appointment life cycle | Service category, status, days ahead |
| `proposal_rejected` | The customer said no to a proposal | Skill |

Values go in ranges (for example "20–50 USD"), not exact amounts, unless the business is the one reporting them.

## Dashboards

- **Health:** messages per outcome, errors per step, latency per skill, fallback rate.
- **Skills:** skill mix, tool errors, loops that hit the limit.
- **Business value:** the funnel conversation → cart → order → paid; booking proposals → appointments → attended. This is the number that sells Respondí to other businesses.
- **Cost:** tokens and estimated cost per message and per skill.

## Alerts (PostHog)

- Error rate above a threshold in one hour.
- Latency above budget (p95) per skill.
- An action created without confirmation (should never happen).
- A sudden drop in conversions after a deploy.

## Open questions

- Whether to keep step latencies in PostHog or move them to CloudWatch metrics.
- Which dashboards the owner sees in their own panel (for example, their orders and bookings per week).
