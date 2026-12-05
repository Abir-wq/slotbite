# apps/web (next step)

Create the Next.js app here:

```bash
cd apps
npx create-next-app@latest web --typescript --tailwind --app --eslint --no-src-dir --import-alias "@/*"
```

Pages to build:
1. `/` – pick a date and a pickup slot (calls `GET /slots`), full/closed slots greyed out
2. `/order` – menu, basket, live price (calls `POST /quote`) showing the applied deal
3. `/pay` – Stripe Payment Element (test mode)
4. `/done` – order confirmation with QR code (`qrcode.react`)
5. `/staff/checkin` – camera QR scanner (`@zxing/browser`) that calls `POST /checkin/:token`
