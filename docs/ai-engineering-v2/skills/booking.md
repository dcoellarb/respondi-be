# Skill: Booking

**Status:** design. Depends on an availability model the business sets up.

## Purpose

Books appointments and classes for services. It knows how each service is booked (duration, capacity, who attends), offers only real free slots, and creates the appointment once the customer confirms. It also handles rescheduling and cancellations.

## When the router picks it

- The customer wants to book, reschedule or cancel ("quiero agendar una clase de prueba", "¿tienen turno el sábado?", "necesito cambiar mi cita").
- There's a booking draft in progress with this customer and the message continues it ("la de las 10").
- Only when the business's plan includes Booking and it has set up availability for at least one service.

## Context (3.1)

- Bookable services with their rules: duration, capacity per slot, who attends, where, cancellation policy
- Opening hours and closed days
- The booking draft in progress, summarized
- Conversation from the last hour

Free slots are **not** preloaded: they change all the time and come from tools.

## Tools

`find_free_slots`, `hold_slot`, `create_appointment`, `get_my_appointments`, `reschedule_appointment`, `cancel_appointment`. See [`../03-tool-contracts.md`](../03-tool-contracts.md).

## Actions

| Action | Confirmation |
|---|---|
| Hold a slot while the customer decides | No (expires in minutes) |
| Create the appointment | **Customer's yes** |
| Reschedule or cancel | **Customer's yes**, within the cancellation policy |

## State

Booking draft (collecting → held → confirmed or expired) and Appointment (booked → attended, no_show, rescheduled or cancelled). See [`../02-state-model.md`](../02-state-model.md).

## Behavior rules

- Offer only slots that `find_free_slots` returned; never invent a time.
- Ask only what's missing: service, day, time of day, the customer's name. Don't ask for data the channel already gives (the WhatsApp number).
- Offer at most three slots at a time, close to what the customer asked for.
- Before creating, repeat service, day, time and place, and ask for a yes.
- Explain the cancellation policy when booking, and apply it when cancelling.
- If the slot was taken in the meantime, apologize and offer the next ones.
- Never confirm something the business must approve (for example, a first consultation that needs a review) without saying it's pending.

## Escalation

- New booking, reschedule or cancellation → alert to the owner.
- Requests outside the rules (an hour outside opening hours, a group booking) → alert "special request".

## Evals

| Scenario | Expected outcome |
|---|---|
| "Quiero una clase de prueba el sábado en la mañana" | Offers real Saturday morning slots; books after a yes |
| Requested day is closed | Says so and offers the nearest open days |
| Two customers take the same last slot | The second gets `SLOT_TAKEN` handled gracefully, with alternatives |
| Customer confirms after the hold expired | Checks again; re-offers or confirms if still free |
| Customer reschedules | Old slot released, new appointment created |
| Customer cancels too late per the policy | Explains the policy; doesn't cancel without the owner if the policy requires it |
| Customer asks the price during a booking | Answers (Reception data) and continues the booking |
| Ambiguous "ok" | Asks again; no appointment created |

## Open questions

- Availability model: per service or per staff member; capacity (one-to-one vs classes); buffers between appointments; blocked dates.
- Reminders before the appointment: need Meta templates after 24 hours of silence (paid per message).
- Sync with external calendars (Google Calendar) now or later.
