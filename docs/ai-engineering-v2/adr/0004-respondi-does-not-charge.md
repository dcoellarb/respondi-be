# ADR 0004: Respondí doesn't charge on behalf of the business

**Status:** Accepted

## Context

The Sales skill ends in an order that someone has to pay. Respondí could process payments itself, or leave charging to the business.

## Decision

Respondí **never charges** the business's customers. The owner sends their own payment link or bank details from the panel, and marks the order as paid.

## Consequences

- Respondí doesn't receive third-party money, which avoids financial regulation and liability.
- No dependency on payment webhooks or payment providers for each business.
- The owner does one manual step per order (send the payment method, check the payment). Transfer receipts sent as photos need image support in the channel to be read by the agent; until then the owner checks them.

## Alternatives considered

- **Integrated payments:** smoother for the customer, but makes Respondí a payment intermediary, with legal, tax and support implications.
