# apps/web

Next.js website for SlotBite.

| Page | |
|---|---|
| `/` | Pick a day and a 15-minute slot, choose food (or type the order and let the AI fill it in), live price with deals and VAT, pay |
| `/order/[id]` | Waits for the payment confirmation, then shows the pickup QR code |
| `/staff` | Staff login with the PIN |
| `/staff/checkin` | Camera QR scanner (`@zxing/browser`), or type the code |
| `/staff/stock` | Stock levels with reorder flags, book in a delivery with a photo of the delivery note |

Settings (`.env.local`, or Vercel environment variables), see `.env.example`:
`NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (empty = demo mode without payment).

```bash
npm run dev     # http://localhost:3000
```
