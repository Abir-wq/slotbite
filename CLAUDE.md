# Instructions for Claude Code in this repo

## Project
SlotBite: restaurant pre-orders with pickup slots, pricing, Stripe payments and QR check-in.
Monorepo with npm workspaces: `packages/core` (pure logic), `apps/api` (Hono on Cloudflare Workers), `apps/web` (Next.js), `supabase/` (SQL).

## Rules
- Money is always integer cents. Never use floats for prices.
- All times are stored in UTC; opening hours are local to `Europe/Berlin`. Use Luxon for time-zone conversion, never manual offsets.
- Business logic lives in `packages/core` and has no framework or database imports.
- Write or update the Vitest test **before** changing logic in `packages/core`. Every bug fix gets a test that fails without the fix.
- Capacity must be enforced in the database (`book_order`), not only in the API.
- Never commit secrets. Supabase and Stripe keys go in `.dev.vars` / environment variables.

## Commands
- `npm test` – all tests
- `npm run typecheck`
- `cd apps/api && npm run dev` – local API

## When you're done with a change
Run `npm test` and `npm run typecheck`, and summarise what changed and why.
