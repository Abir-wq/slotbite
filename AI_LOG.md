# AI log

How AI tools were used in this project, what I checked, and what I changed myself.
Keep this honest and specific; it is the best answer to "how do you work with AI-assisted development?"

## Template for each entry

**Date / feature:**
**Tool:** Claude Code / Claude / Cursor / Copilot
**What I asked for:**
**What the AI produced:**
**What I checked:** (read the code, ran tests, tried edge cases)
**What was wrong or what I changed:**
**What I learned:**

---

## 2026-12-05 – Project setup with Claude

**Tool:** Claude (chat agent)
**What I asked for:** A project that matches what restaurant-tech teams need: pickup slots, pricing, payments, QR check-in, on TypeScript / Hono / Supabase / Vitest.
**What the AI produced:** Repo structure, tests first for slots and pricing, the logic in `packages/core`, the Postgres schema with a race-safe `book_order` function, and a Hono API with tests. 28 tests pass; the SQL was tested with 20 concurrent bookings into a slot of 8.
**What I checked:** _(fill in: read through slots.ts and pricing.ts, ran `npm test` myself, explain the advisory lock in your own words)_
**What I changed:** _(fill in)_

## 2026-12-06 – AI order assistant

**Tool:** Claude (chat agent)
**What I asked for:** An AI feature that fits the product: guests type their order in normal words and get a priced proposal in a free pickup slot.
**What the AI produced:** `normalizeDraft` and `pickSlot` in `packages/core` (tests written first), an `LlmClient` interface with a Claude implementation that forces a tool call for structured JSON, and `POST /assistant`. 25 new tests, all with a fake model, including prompt-injection style input. The endpoint only proposes; booking still goes through `POST /orders`.
**Design decisions to be able to explain:**
- Why the model's output is validated like user input (it can invent items, prices, times).
- Why the LLM sits behind an interface (tests without API key or cost, provider can be swapped).
- Why the assistant does not book (a wrong guess must never cost a guest money or block a slot).
**What I checked:** _(fill in: run `npm test`, try `/assistant` with a real key and 5 odd messages, note what it got wrong)_
**What I changed:** _(fill in)_

## Next entries
_(Stripe integration, Next.js frontend, check-in screen, …)_
