import { describe, expect, it } from "vitest";
import { hmacSha256Hex, stripeClient, verifySignature } from "../src/stripe";

const secret = "whsec_test";
const body = JSON.stringify({ type: "payment_intent.succeeded", data: { object: { id: "pi_123", object: "payment_intent" } } });
const T = 1_800_000_000;
const sign = async (t: number, payload = body) => `t=${t},v1=${await hmacSha256Hex(secret, `${t}.${payload}`)}`;

describe("webhook signature", () => {
  it("accepts a correctly signed, fresh event", async () => {
    expect(await verifySignature(body, await sign(T), secret, T + 10)).toBe(true);
  });

  it("rejects a changed body", async () => {
    expect(await verifySignature(body.replace("pi_123", "pi_999"), await sign(T), secret, T)).toBe(false);
  });

  it("rejects an old event (replay protection)", async () => {
    expect(await verifySignature(body, await sign(T), secret, T + 301)).toBe(false);
  });

  it("rejects a missing or malformed header and a missing secret", async () => {
    expect(await verifySignature(body, null, secret, T)).toBe(false);
    expect(await verifySignature(body, "garbage", secret, T)).toBe(false);
    expect(await verifySignature(body, await sign(T), "", T)).toBe(false);
  });

  it("parses the PaymentIntent id from a genuine event", async () => {
    const client = stripeClient("sk_test", secret, fetch, () => T);
    expect(await client.verifyWebhook(body, await sign(T))).toEqual({ type: "payment_intent.succeeded", paymentIntentId: "pi_123" });
  });
});

describe("stripeClient", () => {
  it("creates a PaymentIntent in euro cents with the order id as idempotency key", async () => {
    let sent: { url: string; init: RequestInit } | undefined;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      sent = { url, init };
      return new Response(JSON.stringify({ id: "pi_1", client_secret: "pi_1_secret" }), { status: 200 });
    }) as unknown as typeof fetch;

    const pi = await stripeClient("sk_test_abc", secret, fakeFetch).createPaymentIntent({ amountCents: 2182, orderId: "o1" });
    expect(pi).toEqual({ id: "pi_1", clientSecret: "pi_1_secret" });
    expect(sent!.url).toBe("https://api.stripe.com/v1/payment_intents");
    const headers = sent!.init.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer sk_test_abc");
    expect(headers["idempotency-key"]).toBe("order-o1");
    const params = new URLSearchParams(String(sent!.init.body));
    expect(params.get("amount")).toBe("2182");
    expect(params.get("currency")).toBe("eur");
    expect(params.get("metadata[order_id]")).toBe("o1");
  });

  it("throws on a Stripe error", async () => {
    const fakeFetch = (async () => new Response("{}", { status: 401 })) as unknown as typeof fetch;
    await expect(stripeClient("bad", secret, fakeFetch).createPaymentIntent({ amountCents: 1, orderId: "o" })).rejects.toThrow("401");
  });
});
