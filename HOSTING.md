# Hosting SlotBite (from zero to live)

About 40 minutes. Every service below has a **free plan**; no credit card needed.
Keep a notepad open and paste each key or link into it: later steps need them.

| Service | What it does | Write down |
|---|---|---|
| Supabase | Database + photo storage | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` |
| Stripe (test mode) | Test payments | `pk_test_...`, `sk_test_...`, `whsec_...` |
| Cloudflare | Runs the API | API link (`https://slotbite-api....workers.dev`) |
| Vercel | Runs the website | Website link (`https://....vercel.app`) |

> ⚠️ `sk_test`, `whsec` and `service_role` are **secrets**. Never share them, commit them to GitHub or paste them into a chat.

---

## Step 0: Push the code to GitHub

Open the `slotbite` folder in VS Code, then in the terminal:
```
npm install
npm test
git add .
git commit -m "Payments, website, staff screens, stock, report"
git push
```
`npm test` should end with **40 passed** and **46 passed**.

---

## Step 1: Supabase (database)

1. **supabase.com** → *Start your project* → **Continue with GitHub**.
2. **New project**:
   - Name: `slotbite`
   - Database Password: click **Generate a password** and save it.
   - Region: **Central EU (Frankfurt)**
   - **Create new project**, then wait 1–2 minutes.
3. Left menu → **SQL Editor** → **New query**:
   - In VS Code open `supabase/migrations/0001_init.sql` → `Ctrl+A`, `Ctrl+C` → paste into Supabase → **Run**. You should see "Success. No rows returned".
   - **New query** again → `supabase/migrations/0002_payments_stock.sql` → paste → **Run**.
4. Left menu → **Project Settings** (gear) → **API Keys** / **Data API**:
   - **Project URL** (`https://xxxx.supabase.co`) → notepad as `SUPABASE_URL`
   - **service_role** key (click *Reveal*) → notepad as `SUPABASE_SERVICE_ROLE_KEY`

Check: in **Table Editor**, `menu_items` has 7 dishes and `stock_items` has 8 items.

---

## Step 2: Stripe (test payments)

1. **dashboard.stripe.com/register** → create an account and verify your email. No business details are needed for test mode.
2. Make sure **Test mode** / **Sandbox** is on (top of the page).
3. **Developers** → **API keys**:
   - **Publishable key** (`pk_test_...`) → notepad
   - **Secret key** (`sk_test_...`, click *Reveal*) → notepad

The webhook comes in Step 4, once the API has a link.

---

## Step 3: Cloudflare (API)

1. **dash.cloudflare.com/sign-up** → create an account and verify your email.
2. In the VS Code terminal:
   ```
   cd apps/api
   npx wrangler login
   ```
   A browser opens → click **Allow**.
3. Deploy:
   ```
   npm run deploy
   ```
   The first time it may ask for a `workers.dev` subdomain: pick a name (e.g. `abir`). At the end it prints a link like
   `https://slotbite-api.abir.workers.dev` → notepad as **API link**.
4. Add the secrets. Each command asks for the value: paste it and press Enter.
   ```
   npx wrangler secret put SUPABASE_URL
   npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
   npx wrangler secret put STRIPE_SECRET_KEY
   npx wrangler secret put STAFF_PIN
   ```
   `STAFF_PIN` is the password for the staff pages: make one up, e.g. `4826`.
   Optional AI assistant: `npx wrangler secret put ANTHROPIC_API_KEY` (key from console.anthropic.com). Everything else works without it.
5. Check: open **API link + `/health`** in the browser, e.g. `https://slotbite-api.abir.workers.dev/health`.
   It shows `{"ok":true,"payments":"stripe",...}`. ✅

---

## Step 4: Stripe webhook (Stripe tells the API about payments)

1. Stripe → **Developers** → **Webhooks** → **Add endpoint** (or *Add destination*).
2. Endpoint URL: **API link + `/stripe/webhook`**, e.g. `https://slotbite-api.abir.workers.dev/stripe/webhook`
3. Events: `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled` → **Add endpoint**.
4. Copy the **Signing secret** (`whsec_...`, click *Reveal*), then in the terminal (still in `apps/api`):
   ```
   npx wrangler secret put STRIPE_WEBHOOK_SECRET
   ```

---

## Step 5: Vercel (website)

1. **vercel.com/signup** → **Continue with GitHub**.
2. **Add New… → Project** → **Import** next to the `slotbite` repo.
3. **Root Directory** → **Edit** → choose `apps/web` → **Continue**.
4. Add two **Environment Variables**:
   | Name | Value |
   |---|---|
   | `NEXT_PUBLIC_API_URL` | your API link (no `/` at the end) |
   | `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | `pk_test_...` |
5. **Deploy** → 1–2 minutes → you get a website link like `https://slotbite-abir.vercel.app` → notepad.

---

## Step 6: Allow only your website to call the API

In the terminal (in `apps/api`):
```
npx wrangler secret put ALLOWED_ORIGIN
```
Value: your website link, e.g. `https://slotbite-abir.vercel.app` (no `/` at the end).

---

## Step 7: Test everything

1. Open the website → **Tomorrow** → a time → burger + fries + cola → *Order for …*
2. Card `4242 4242 4242 4242`, date `12/34`, CVC `123` → **Pay now** → the QR code appears ✅
3. Stripe → **Payments** shows the test payment.
4. **Staff** (top right) → your `STAFF_PIN` → **Check-in** → **Start camera** → hold the QR code up → "✅ Paid order" ✅
5. **Stock** → supplier, item, quantity, photo → **Book in** → stock goes up ✅
6. Supabase → Table Editor → `orders`: your order with status `picked_up`.

Declined card: `4000 0000 0000 0002` shows "card declined", and the place in the slot is freed again.

---

## Step 8: Daily report (Python)

In the repository root, in PowerShell:
```
$env:SUPABASE_URL="https://xxxx.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY="your service_role key"
python scripts/report/daily_report.py
```
Today's report prints in the terminal and is saved as `.md` and `.csv` in `reports/`. Another day: `--date 2026-12-07`.
macOS/Linux: `SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... python3 scripts/report/daily_report.py`

---

## Step 9: Add the links

1. Put the website link into the *Live demo* line of `README.md` → `git add .` → `git commit -m "Add live link"` → `git push`. Vercel redeploys by itself.
2. Add the live link to your CV and LinkedIn.

---

## Troubleshooting

| You see | Do this |
|---|---|
| "Cannot reach the API" on the website | Check `NEXT_PUBLIC_API_URL` in Vercel (`https://`, no `/` at the end). After changing it: Vercel → Deployments → **Redeploy**. |
| Nothing loads, browser console says "CORS" | `ALLOWED_ORIGIN` must be exactly your website link (`https://`, no `/` at the end). Run `secret put` again. |
| `/health` says `"payments":"demo"` | `STRIPE_SECRET_KEY` is missing: Step 3.4 |
| "Waiting for the payment confirmation" never ends | Recheck Step 4. The page also asks Stripe directly, so check `STRIPE_SECRET_KEY` too. |
| Ordering fails with a database error | `0002_payments_stock.sql` was not run in Supabase: Step 1.3 |
| Staff login says "Staff access is not set up" | `STAFF_PIN` is missing: Step 3.4 |
| Camera does not start | Allow camera access in the browser; the site must run on `https://` (the Vercel link does). Or type the code. |
| `wrangler` says "not authenticated" | Run `npx wrangler login` again |
| Vercel build fails | Check that Root Directory is `apps/web` |
