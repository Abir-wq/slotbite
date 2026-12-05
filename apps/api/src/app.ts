import { Hono } from "hono";
import { z } from "zod";
import { generateSlots, quote, slotStatus, type MenuItem, type RestaurantConfig } from "@slotbite/core";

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
}

export interface Deps {
  config: RestaurantConfig;
  menu: Record<string, MenuItem>;
  repo: Repo;
  now: () => Date;
}

const orderSchema = z.object({
  slotStartUtc: z.string().datetime(),
  lines: z.array(z.object({ itemId: z.string().min(1), qty: z.number().int().min(1).max(50) })).min(1).max(30),
});

export function createApp(deps: Deps) {
  const app = new Hono();

  app.get("/health", (c) => c.json({ ok: true }));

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

    try {
      const order = await deps.repo.createOrder({
        slotStartUtc: slot.startUtc,
        totalCents: q.totalCents,
        lines: q.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitCents: l.unitCents })),
        capacity: deps.config.capacityPerSlot,
      });
      // Next step: create a Stripe PaymentIntent for q.totalCents and return its client secret.
      return c.json({ orderId: order.id, qrToken: order.qrToken, quote: q }, 201);
    } catch (e) {
      if ((e as Error).message.includes("SLOT_FULL")) return c.json({ error: "slot_full" }, 409);
      throw e;
    }
  });

  app.post("/checkin/:token", async (c) => {
    const result = await deps.repo.checkIn(c.req.param("token"));
    const code = result === "ok" ? 200 : result === "not_found" ? 404 : 409;
    return c.json({ result }, code);
  });

  return app;
}
