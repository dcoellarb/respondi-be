# 04. Evals

Evals are how we know the assistant works, and keeps working after a change to a prompt, a model or a tool. With an LLM, the same input can give different outputs, so correctness is measured over sets of cases and rates, not with a single test.

## What exists today

- **Unit tests** (Jest) for code: parsing, rules, state, prompts built correctly, model responses normalized. They mock the model.
- **Regression battery:** 39 real-style messages sent to the production simulator (`isSimulation`), across the Respondí account and a gym demo, checked by reading the replies. It covers languages, prices, hours, FAQs, missing information, messages that aren't about the business, and fallbacks.
- **Classifier checks:** ad-hoc scripts that run a list of messages several times against Bedrock and count correct classifications (for example, 50/50 for "¿tienen X?" questions).

v2 turns this into a repeatable, per-skill system.

## Levels

| Level | What it checks | How | When |
|---|---|---|---|
| **1. Unit** | Code: guardrails, tools, state transitions, idempotency | Jest, no model | Every commit |
| **2. Component** | Each LLM step on its own: router picks the right skill; the agent calls the right tool with the right arguments | Labeled datasets run against the real model, several repetitions | Every prompt or model change |
| **3. Conversation** | Whole multi-turn conversations per skill, ending in the right outcome | Scripted customers through the simulator, checked by graders | Before every deploy that touches the AI |
| **4. Production** | Real behavior | Metrics and sampled review (see [`07-observability.md`](07-observability.md)) | Continuously |

## Datasets

- **Source:** real conversations the owner shares (anonymized before use; we don't store them), plus synthetic cases written per skill, including adversarial ones.
- **Per skill:** each skill document lists its own eval cases (see [`skills/`](skills/)).
- **Demo accounts:** stable test businesses with known data (the gym demo, a store demo, a clinic demo) so expected answers don't change.
- **Kept in the repo,** versioned with the prompts they test.

## Graders

| Grader | Use | Examples |
|---|---|---|
| **Deterministic checks** | Anything that can be checked in code. Preferred. | Right skill picked; tool called with valid arguments; order created with the right items and total; never offered an out-of-stock variant or a taken slot; no "FAQ" mentions; reply in the customer's language |
| **LLM as judge** | Qualities code can't check, with a written rubric | Tone, a sales push that isn't aggressive, the answer actually uses the data, nothing invented |
| **Human review** | Calibrate the judge and catch what nobody anticipated | A sample of conversations per release |

## Core metrics

| Area | Metric | Target (initial, to adjust) |
|---|---|---|
| Router | Correct skill and business/not-business decision | ≥ 95% |
| Grounding | Replies with invented facts (prices, stock, slots) | 0 in the battery |
| Abstention | Says "I don't have it" when the data doesn't cover it | ≥ 95% |
| Tools | Valid tool calls (right tool, valid arguments) | ≥ 95% |
| Actions | Actions created without the customer's confirmation | 0 |
| Sales | Conversations that reach a correct order | Measured per scripted scenario |
| Booking | Conversations that reach a correct appointment | Measured per scripted scenario |
| Latency | Time to reply, per skill | See [`06-models-cost-latency.md`](06-models-cost-latency.md) |

Zero-tolerance metrics (invented facts, actions without confirmation) block a deploy.

## Process

1. Every new behavior starts with eval cases that fail.
2. Change the prompt, tool or model.
3. Run levels 1 to 3; compare with the previous run.
4. Deploy only if nothing got worse in a zero-tolerance metric and the targets hold.
5. Add every production failure as a new case.

## Open questions

- Tooling: keep scripts in the repo, or adopt an eval framework.
- Who builds and reviews the demo store and clinic accounts.
- Budget for running evals (each run calls the model many times).
