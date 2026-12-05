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

## Next entries
_(Stripe integration, Next.js frontend, check-in screen, …)_
