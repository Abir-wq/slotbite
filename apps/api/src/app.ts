import { Hono, type Context, type Next } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import {
  generateSlots,
  lowStock,
  normalizeDraft,
  pickSlot,
  quote,
  slotStatus,
  validateReceipt,
  type MenuItem,
  type Receipt,
  type RestaurantConfig,
  type StockItem,
} from "@slotbite/core";
import type { LlmClient } from "./llm";
import type { Payments } from "./stripe";
import { timingSafeEqual } from "./stripe";

export type OrderStatus = "pending_payment" | "paid" | "picked_up" | "cancelled";

export interface OrderRecord {
  id: string;
  status: OrderStatus;
  slotStartUtc: string;
  totalCents: number;
  qrToken: string;
  paymentId: string | null;
}

export interface ReceiptRecord {
  id: string;
  supplier: string;
  createdAt: string;
  photoUrl: string | null;
  lines: { stockItemId: string; qty: number }[];
}

/**
 * Everything the API needs from the outside world. Keeping this as an interface
 * means the routes can be tested with an in-memory store, and the real app
 * plugs in Supabase (see repo.supabase.ts).
 */
export interface Repo {
  /** Number of paid or pending orders already booked for this slot. */
  countBooked(slotStartUtc: string): Promise<number>;
  countBookedForDay(slotStartsUtc: string[]): Promise<Record<string, number>>;
  /**
   * Create an order atomically: must fail with "SLOT_FULL" if the slot reached capacity,
   * even when two requests arrive at the same moment.
   */
  createOrder(order: { slotStartUtc: string; totalCents: number; lines: { itemId: string; qty: number; unitCents: number }[]; capacity: number }): Promise<{ id: string; qrToken: string }>;
  checkIn(qrToken: string): Promise<"ok" | "not_found" | "already_checked_in" | "not_paid">;
  getOrder(orderId: string): Promise<OrderRecord | null>;
  attachPayment(orderId: string, paymentId: string): Promise<void>;
  /** Marks the order paid and takes the ingredients out of stock. Idempotent. */
  markPaid(paymentId: string): Promise<"ok" | "already_paid" | "not_found">;
  /** Payment failed or was cancelled: free the place in the slot. */
  cancelUnpaid(paymentId: string): Promise<void>;
  listStock(): Promise<StockItem[]>;
  receiveGoods(receipt: Receipt, photoPath: string | null): Promise<string>;
  uploadDeliveryNote(file: ArrayBuffer, contentType: string): Promise<string>;
  listReceipts(limit: number): Promise<ReceiptRecord[]>;
}

export interface Deps {
  config: RestaurantConfig;
  menu: Record<string, MenuItem>;
  repo: Repo;
  now: () => Date;
  /** Optional: without a model, POST /assistant answers 503 and everything else works. */
  llm?: LlmClient;
  /** Optional: without Stripe, orders are confirmed at once (demo mode, no payment). */
  payments?: Payments;
  /** PIN for staff screens (check-in, stock). Without it, staff routes answer 503. */
  staffPin?: string;
  /** Website origin allowed to call the API from the browser, e.g. "https://slotbite.vercel.app". Default: any. */
  allowedOrigin?: string;
}

const orderSchema = z.object({
  slotStartUtc: z.string().datetime(),
  lines: z.array(z.object({ itemId: z.string().min(1), qty: z.number().int().min(1).max(50) })).min(1).max(30),
});

const assistantSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  message: z.string().trim().min(1).max(500),
});

/** Shape we accept from the model. Anything else counts as "not understood". */
const draftSchema = z.object({
  lines: z.array(z.object({ itemId: z.unknown(), qty: z.unknown() })).max(30),
  preferredTime: z.unknown().optional(),
});

const receiptSchema = z.object({
  supplier: z.string().max(100),
  lines: z.array(z.object({ stockItemId: z.string().min(1), qty: z.number() })).max(50),
});

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];

export function createApp(deps: Deps) {
  const app = new Hono();

  app.use(
    "*",
    cors({
      origin: deps.allowedOrigin ?? "*",
      allowHeaders: ["content-type", "x-staff-pin"],
      allowMethods: ["GET", "POST", "OPTIONS"],
    }),
  );

  /** Staff routes need the PIN in the x-staff-pin header. */
  const staffOnly = async (c: Context, next: Next) => {
    if (!deps.staffPin) return c.json({ error: "staff_not_configured" }, 503);
    if (!timingSafeEqual(c.req.header("x-staff-pin") ?? "", deps.staffPin)) return c.json({ error: "wrong_pin" }, 401);
    await next();
  };

  app.get("/health", (c) => c.json({ ok: true, payments: deps.payments ? "stripe" : "demo", assistant: Boolean(deps.llm) }));

  app.get("/menu", (c) => c.json(Object.values(deps.menu)));

  app.get("/slots", async (c) => {
    const date = c.req.query("date");
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return c.json({ error: "date=YYYY-MM-DD required" }, 400);
    const slots = generateSlots(date, deps.config);
    const booked = await deps.repo.countBookedForDay(slots.map((s) => s.startUtc));
    const now = deps.now();
    return c.json(slots.map((s) => ({ ...s, ...slotStatus(s, booked[s.startUtc] ?? 0, now, deps.config) })));
  });

  app.post("/quote", async (c) => {
    const parsed = orderSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request", details: parsed.error.flatten() }, 400);
    try {
      return c.json(quote(parsed.data.lines, deps.menu, parsed.data.slotStartUtc, deps.config.timezone));
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400);
    }
  });

  app.post("/orders", async (c) => {
    const parsed = orderSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request", details: parsed.error.flatten() }, 400);
    const { slotStartUtc, lines } = parsed.data;

    // The slot must be a real slot of that day (clients can't invent times).
    const localDate = new Date(slotStartUtc).toLocaleDateString("sv-SE", { timeZone: deps.config.timezone });
    const slot = generateSlots(localDate, deps.config).find((s) => s.startUtc === new Date(slotStartUtc).toISOString());
    if (!slot) return c.json({ error: "unknown_slot" }, 400);

    const status = slotStatus(slot, await deps.repo.countBooked(slot.startUtc), deps.now(), deps.config);
    if (status.status !== "open") return c.json({ error: `slot_${status.status}` }, 409);

    let q;
    try {
      q = quote(lines, deps.menu, slot.startUtc, deps.config.timezone);
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400);
    }

    let order;
    try {
      order = await deps.repo.createOrder({
        slotStartUtc: slot.startUtc,
        totalCents: q.totalCents,
        lines: q.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitCents: l.unitCents })),
        capacity: deps.config.capacityPerSlot,
      });
    } catch (e) {
      if ((e as Error).message.includes("SLOT_FULL")) return c.json({ error: "slot_full" }, 409);
      throw e;
    }

    if (!deps.payments) {
      // Demo mode: no payment provider configured, confirm the order straight away.
      const demoId = `demo_${order.id}`;
      await deps.repo.attachPayment(order.id, demoId);
      await deps.repo.markPaid(demoId);
      return c.json({ orderId: order.id, mode: "demo", qrToken: order.qrToken, quote: q }, 201);
    }

    try {
      const pi = await deps.payments.createPaymentIntent({ amountCents: q.totalCents, orderId: order.id });
      await deps.repo.attachPayment(order.id, pi.id);
      // The QR code is only handed out once the payment has succeeded (GET /orders/:id).
      return c.json({ orderId: order.id, mode: "stripe", clientSecret: pi.clientSecret, quote: q }, 201);
    } catch {
      return c.json({ error: "payment_unavailable" }, 502);
    }
  });

  /**
   * Order status for the confirmation page. The QR token is only included once
   * the order is paid. If the webhook has not arrived yet, we ask Stripe directly,
   * so the guest never waits on a delayed webhook.
   */
  app.get("/orders/:id", async (c) => {
    const id = c.req.param("id");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return c.json({ error: "not_found" }, 404);
    let order = await deps.repo.getOrder(id);
    if (!order) return c.json({ error: "not_found" }, 404);

    if (order.status === "pending_payment" && order.paymentId && deps.payments) {
      try {
        if ((await deps.payments.getStatus(order.paymentId)) === "succeeded") {
          await deps.repo.markPaid(order.paymentId);
          order = (await deps.repo.getOrder(id)) ?? order;
        }
      } catch {
        // Stripe unreachable: report what we know; the webhook will catch up.
      }
    }

    const paid = order.status === "paid" || order.status === "picked_up";
    return c.json({
      id: order.id,
      status: order.status,
      slotStartUtc: order.slotStartUtc,
      totalCents: order.totalCents,
      qrToken: paid ? order.qrToken : null,
    });
  });

  /** Stripe calls this after a payment. The signature proves the call really comes from Stripe. */
  app.post("/stripe/webhook", async (c) => {
    if (!deps.payments) return c.json({ error: "payments_not_configured" }, 503);
    const raw = await c.req.text();
    const event = await deps.payments.verifyWebhook(raw, c.req.header("stripe-signature") ?? null);
    if (!event) return c.json({ error: "invalid_signature" }, 400);

    if (event.paymentIntentId) {
      if (event.type === "payment_intent.succeeded") await deps.repo.markPaid(event.paymentIntentId);
      if (event.type === "payment_intent.payment_failed" || event.type === "payment_intent.canceled") {
        await deps.repo.cancelUnpaid(event.paymentIntentId);
      }
    }
    // Always 200 for genuine events, even ones we ignore, so Stripe stops retrying.
    return c.json({ received: true });
  });

  /**
   * AI order assistant. Turns "2 burgers and 2 colas around 12:30" into a priced
   * proposal in the nearest open slot. It never books: the guest confirms the
   * proposal and the client then calls POST /orders, which runs all the usual checks.
   */
  app.post("/assistant", async (c) => {
    const parsed = assistantSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request", details: parsed.error.flatten() }, 400);
    if (!deps.llm) return c.json({ error: "assistant_not_configured" }, 503);
    const { date, message } = parsed.data;

    let raw: unknown;
    try {
      raw = await deps.llm.draftOrder(message, Object.values(deps.menu));
    } catch {
      return c.json({ error: "assistant_unavailable" }, 502);
    }

    const draft = draftSchema.safeParse(raw);
    if (!draft.success) return c.json({ error: "not_understood", message: "Sorry, I could not read an order from that. Try naming dishes from the menu." }, 422);
    const { lines, preferredTime, warnings } = normalizeDraft(draft.data, deps.menu);
    if (lines.length === 0) return c.json({ error: "not_understood", message: "I could not find anything from the menu in that message.", warnings }, 422);

    let slots;
    try {
      slots = generateSlots(date, deps.config);
    } catch {
      return c.json({ error: "invalid_date" }, 400);
    }
    const booked = await deps.repo.countBookedForDay(slots.map((s) => s.startUtc));
    const now = deps.now();
    const day = slots.map((slot) => ({ slot, status: slotStatus(slot, booked[slot.startUtc] ?? 0, now, deps.config) }));
    const slot = pickSlot(day, preferredTime);
    if (!slot) return c.json({ error: "no_open_slot", message: "There is no free pickup slot left on that day.", lines, warnings }, 409);
    if (preferredTime && slot.label !== preferredTime) warnings.push(`${preferredTime} is not available, so I picked ${slot.label}.`);

    return c.json({ slot, quote: quote(lines, deps.menu, slot.startUtc, deps.config.timezone), warnings });
  });

  // ---------- Staff ----------

  app.post("/checkin/:token", staffOnly, async (c) => {
    const result = await deps.repo.checkIn(c.req.param("token") ?? "");
    const code = result === "ok" ? 200 : result === "not_found" ? 404 : 409;
    return c.json({ result }, code);
  });

  app.get("/stock", staffOnly, async (c) => {
    const items = await deps.repo.listStock();
    const low = new Set(lowStock(items).map((s) => s.id));
    return c.json(items.map((s) => ({ ...s, low: low.has(s.id) })));
  });

  app.get("/stock/receipts", staffOnly, async (c) => c.json(await deps.repo.listReceipts(20)));

  /**
   * Goods receipt: multipart form with `supplier`, `lines` (JSON array of
   * { stockItemId, qty }) and an optional `photo` of the delivery note.
   */
  app.post("/stock/receipts", staffOnly, async (c) => {
    const form = await c.req.formData().catch(() => null);
    if (!form) return c.json({ error: "invalid_request" }, 400);

    let linesJson: unknown;
    try {
      linesJson = JSON.parse(String(form.get("lines") ?? ""));
    } catch {
      return c.json({ error: "invalid_request", message: "lines must be JSON" }, 400);
    }
    const parsed = receiptSchema.safeParse({ supplier: String(form.get("supplier") ?? ""), lines: linesJson });
    if (!parsed.success) return c.json({ error: "invalid_request", details: parsed.error.flatten() }, 400);

    const stock = Object.fromEntries((await deps.repo.listStock()).map((s) => [s.id, s]));
    let receipt: Receipt;
    try {
      receipt = validateReceipt(parsed.data, stock);
    } catch (e) {
      return c.json({ error: "invalid_receipt", message: (e as Error).message }, 400);
    }

    let photoPath: string | null = null;
    const photo = form.get("photo");
    if (photo && typeof photo !== "string" && photo.size > 0) {
      if (!PHOTO_TYPES.includes(photo.type)) return c.json({ error: "invalid_photo", message: "Photo must be JPEG, PNG, WebP or HEIC" }, 400);
      if (photo.size > MAX_PHOTO_BYTES) return c.json({ error: "invalid_photo", message: "Photo is larger than 5 MB" }, 400);
      photoPath = await deps.repo.uploadDeliveryNote(await photo.arrayBuffer(), photo.type);
    }

    const id = await deps.repo.receiveGoods(receipt, photoPath);
    return c.json({ id, receipt, photoPath }, 201);
  });

  return app;
}
