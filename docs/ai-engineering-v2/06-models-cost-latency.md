# 06. Models, cost and latency

Which model runs each step, and how much time and money each message may cost. The idea: **use the smallest model that passes the evals for each step**, and set budgets so a skill can't become slow or expensive without anyone noticing.

## Today

All models run on Amazon Bedrock.

| Step | Model | Output limit | Time limit | Attempts |
|---|---|---|---|---|
| Classification (router) | Amazon Nova Micro | 260 tokens | 6 s per attempt | Up to 3 |
| Reply generation | Amazon Nova Pro | 700 tokens | 10 s per attempt | Up to 3 |
| Business summary (when the owner saves data, not per message) | Amazon Nova Micro | — | — | — |

The webhook function that handles each message has a 45-second limit.

## v2 proposal

| Step | Model | Why |
|---|---|---|
| 1.2 Content rules | Code first; a small model only if code isn't enough | Cheap and predictable |
| 2.2 Router | Small model (Nova Micro today) | Simple decision, runs on every message |
| Reception | Nova Pro, as today | It works; no reason to change |
| Sales, Booking, After-sales (agent loop) | **To be decided with evals** | Needs reliable tool use over several turns. Candidates: Nova Pro, a larger Nova model, or Claude models on Bedrock |

Model choice per skill is a setting, so a skill can change model without changing code, and the evals decide.

## Budgets

| Budget | Reception | Agent skills (Sales, Booking, After-sales) |
|---|---|---|
| Reply time, typical (p50) | under 5 s | under 10 s |
| Reply time, worst usual (p95) | under 15 s | under 25 s |
| Tool calls per message | 0 | at most 5 |
| Hard stop | inside the 45 s function limit | inside the 45 s function limit |
| Cost per message | Measure today's as the baseline | Measure in evals; set the limit before pricing plans |

The time budgets are initial targets, to adjust after measuring.

## Cost levers

- **Load only what's needed:** search instead of loading the whole catalog keeps the context small.
- **Small outputs from tools** (at most 5 results).
- **Short state summaries** in the context, not full records.
- **Prompt caching** of the fixed parts (skill instructions, business data) where the model supports it.
- **Route to the cheapest skill:** most messages are still reception questions.

## Impact on plans

- Agent skills cost more per message than reception. Options: skills only in higher plans, or skill messages counting more than one against the cap. To be decided once costs are measured.
- Meta templates (needed for after-sales messages sent more than 24 hours after the customer's last message) are paid per message and must be included in the price.

## Open questions

- The model for the agent loop.
- Today's real cost per message, as the baseline.
- Whether to use prompt caching on Bedrock for the chosen models.
