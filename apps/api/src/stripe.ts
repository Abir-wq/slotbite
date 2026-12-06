/**
 * Stripe payments with plain fetch + Web Crypto, so it runs on Cloudflare
 * Workers without an SDK. In test mode (sk_test_...) no real money moves.
 */
export interface Payments {
  /** One PaymentIntent per order. The order id doubles as idempotency key, so a retry never charges twice. */
  createPaymentIntent(input: { amountCents: number; orderId: string }): Promise<{ id: string; clientSecret: string }>;
  /** Stripe's status, e.g. "succeeded", "requires_payment_method", "canceled". */
  getStatus(paymentIntentId: string): Promise<string>;
  /** Checks the Stripe-Signature header. Returns null if the event is not genuine. */
  verifyWebhook(rawBody: string, signatureHeader: string | null): Promise<StripeEvent | null>;
}

export interface StripeEvent {
  type: string;
  paymentIntentId: string | null;
}

const API = "https://api.stripe.com/v1";

export function stripeClient(secretKey: string, webhookSecret: string, fetchFn: typeof fetch = fetch, nowSeconds = () => Math.floor(Date.now() / 1000)): Payments {
  const auth = { authorization: `Bearer ${secretKey}` };

  return {
    async createPaymentIntent({ amountCents, orderId }) {
      const body = new URLSearchParams({
        amount: String(amountCents),
        currency: "eur",
        "automatic_payment_methods[enabled]": "true",
        "metadata[order_id]": orderId,
        description: `SlotBite order ${orderId}`,
      });
      const res = await fetchFn(`${API}/payment_intents`, {
        method: "POST",
        headers: { ...auth, "content-type": "application/x-www-form-urlencoded", "idempotency-key": `order-${orderId}` },
        body,
      });
      if (!res.ok) throw new Error(`Stripe: creating the payment failed (${res.status})`);
      const pi = (await res.json()) as { id: string; client_secret: string };
      return { id: pi.id, clientSecret: pi.client_secret };
    },

    async getStatus(paymentIntentId) {
      const res = await fetchFn(`${API}/payment_intents/${encodeURIComponent(paymentIntentId)}`, { headers: auth });
      if (!res.ok) throw new Error(`Stripe: reading the payment failed (${res.status})`);
      return ((await res.json()) as { status: string }).status;
    },

    async verifyWebhook(rawBody, signatureHeader) {
      if (!(await verifySignature(rawBody, signatureHeader, webhookSecret, nowSeconds()))) return null;
      const event = JSON.parse(rawBody) as { type: string; data?: { object?: { id?: string; object?: string } } };
      const obj = event.data?.object;
      return { type: event.type, paymentIntentId: obj?.object === "payment_intent" && obj.id ? obj.id : null };
    },
  };
}

/** Events older than this are rejected, so a captured request cannot be replayed later. */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

/**
 * Stripe signs `${timestamp}.${rawBody}` with HMAC-SHA256 using the endpoint secret.
 * Header format: "t=1700000000,v1=<hex>[,v1=<hex>...]".
 */
export async function verifySignature(rawBody: string, header: string | null, secret: string, nowSeconds: number): Promise<boolean> {
  if (!header || !secret) return false;
  const parts = header.split(",").map((p) => p.trim().split("="));
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  const signatures = parts.filter(([k]) => k === "v1").map(([, v]) => v ?? "");
  if (!Number.isFinite(t) || signatures.length === 0) return false;
  if (Math.abs(nowSeconds - t) > WEBHOOK_TOLERANCE_SECONDS) return false;

  const expected = await hmacSha256Hex(secret, `${t}.${rawBody}`);
  return signatures.some((s) => timingSafeEqual(s, expected));
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Compare without leaking, through timing, how many leading characters matched. */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
