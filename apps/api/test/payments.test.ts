import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { menu, restaurantConfig } from "../src/config";
import { fakePayments, memoryRepo } from "./helpers";

const now = () => new Date("2026-12-07T09:00:00Z"); // Monday 10:00 Berlin
const slot = "2026-12-07T18:00:00.000Z"; // 19:00 Berlin
const order = { slotStartUtc: slot, lines: [{ itemId: "burger", qty: 2 }, { itemId: "cola", qty: 1 }] };

function setup() {
  const repo = memoryRepo();
  const payments = fakePayments();
  const app = createApp({ config: restaurantConfig, menu, repo, now, payments, staffPin: "1234" });
  const post = (path: string, body: unknown) =>
    app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const webhook = (type: string, id: string, signature = "valid") =>
    app.request("/stripe/webhook", { method: "POST", headers: { "stripe-signature": signature }, body: JSON.stringify({ type, id }) });
  return { repo, payments, app, post, webhook };
}

describe("payments with Stripe", () => {
  it("POST /orders creates a PaymentIntent for the exact total and hands out no QR code yet", async () => {
    const { post, payments } = setup();
    const res = await post("/orders", order);
    expect(res.status).toBe(201);
    const body = (await res.json()) as { orderId: string; clientSecret: string; qrToken?: string; quote: { totalCents: number } };
    expect(body.clientSecret).toBe("pi_1_secret_x");
    expect(body.qrToken).toBeUndefined();
    expect(payments.intents.get("pi_1")).toMatchObject({ amountCents: body.quote.totalCents, orderId: body.orderId });
  });

  it("GET /orders/:id shows pending and hides the QR code until Stripe confirms", async () => {
    const { post, app } = setup();
    const { orderId } = (await (await post("/orders", order)).json()) as { orderId: string };
    const res = await app.request(`/orders/${orderId}`);
    expect(await res.json()).toMatchObject({ status: "pending_payment", qrToken: null });
  });

  it("a genuine payment_intent.succeeded webhook marks the order paid and takes ingredients out of stock", async () => {
    const { post, app, webhook, repo } = setup();
    const { orderId } = (await (await post("/orders", order)).json()) as { orderId: string };
    expect((await webhook("payment_intent.succeeded", "pi_1")).status).toBe(200);

    expect(await (await app.request(`/orders/${orderId}`)).json()).toMatchObject({ status: "paid", qrToken: "tok1" });
    expect(repo.stock.find((s) => s.id === "bun")!.qty).toBe(38);
    expect(repo.stock.find((s) => s.id === "cola")!.qty).toBe(47);
  });

  it("the same webhook twice does not take stock twice", async () => {
    const { post, webhook, repo } = setup();
    await post("/orders", order);
    await webhook("payment_intent.succeeded", "pi_1");
    await webhook("payment_intent.succeeded", "pi_1");
    expect(repo.stock.find((s) => s.id === "bun")!.qty).toBe(38);
  });

  it("rejects a webhook with a wrong signature and changes nothing", async () => {
    const { post, webhook, repo } = setup();
    await post("/orders", order);
    expect((await webhook("payment_intent.succeeded", "pi_1", "forged")).status).toBe(400);
    expect(repo.orders[0]!.status).toBe("pending_payment");
  });

  it("a failed payment frees the place in the slot", async () => {
    const { post, webhook, repo } = setup();
    await post("/orders", order);
    await webhook("payment_intent.payment_failed", "pi_1");
    expect(repo.orders[0]!.status).toBe("cancelled");
    expect(await repo.countBooked(slot)).toBe(0);
  });

  it("GET /orders/:id asks Stripe directly when the webhook is late", async () => {
    const { post, app, payments } = setup();
    const { orderId } = (await (await post("/orders", order)).json()) as { orderId: string };
    payments.intents.get("pi_1")!.status = "succeeded";
    expect(await (await app.request(`/orders/${orderId}`)).json()).toMatchObject({ status: "paid", qrToken: "tok1" });
  });

  it("GET /orders/:id answers 404 for unknown or malformed ids", async () => {
    const { app } = setup();
    expect((await app.request("/orders/00000000-0000-4000-8000-000000000099")).status).toBe(404);
    expect((await app.request("/orders/drop-table")).status).toBe(404);
  });

  it("answers 502 when Stripe is down, instead of crashing", async () => {
    const repo = memoryRepo();
    const payments = fakePayments();
    payments.createPaymentIntent = async () => {
      throw new Error("down");
    };
    const app = createApp({ config: restaurantConfig, menu, repo, now, payments });
    const res = await app.request("/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(order) });
    expect(res.status).toBe(502);
  });

  it("check-in refuses an order that is not paid yet", async () => {
    const { post, app } = setup();
    await post("/orders", order);
    const res = await app.request("/checkin/tok1", { method: "POST", headers: { "x-staff-pin": "1234" } });
    expect(await res.json()).toEqual({ result: "not_paid" });
  });
});

describe("demo mode (no Stripe configured)", () => {
  it("confirms the order at once and returns the QR code", async () => {
    const repo = memoryRepo();
    const app = createApp({ config: restaurantConfig, menu, repo, now });
    const res = await app.request("/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(order) });
    expect(await res.json()).toMatchObject({ mode: "demo", qrToken: "tok1" });
    expect(repo.orders[0]!.status).toBe("paid");
    expect((await (await app.request("/health")).json())).toMatchObject({ payments: "demo" });
  });
});
