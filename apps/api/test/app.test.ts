import { describe, expect, it } from "vitest";
import { createApp, type Repo } from "../src/app";
import { menu, restaurantConfig } from "../src/config";

/** In-memory Repo that behaves like the SQL book_order function. */
function memoryRepo(): Repo & { orders: { slot: string; token: string; status: string }[] } {
  const orders: { slot: string; token: string; status: string }[] = [];
  return {
    orders,
    async countBooked(slot) {
      return orders.filter((o) => o.slot === slot && o.status !== "cancelled").length;
    },
    async countBookedForDay(slots) {
      const out: Record<string, number> = {};
      for (const o of orders) if (slots.includes(o.slot)) out[o.slot] = (out[o.slot] ?? 0) + 1;
      return out;
    },
    async createOrder({ slotStartUtc, capacity }) {
      if (orders.filter((o) => o.slot === slotStartUtc).length >= capacity) throw new Error("SLOT_FULL");
      const token = `tok${orders.length + 1}`;
      orders.push({ slot: slotStartUtc, token, status: "paid" });
      return { id: `order${orders.length}`, qrToken: token };
    },
    async checkIn(token) {
      const o = orders.find((x) => x.token === token);
      if (!o) return "not_found";
      if (o.status === "picked_up") return "already_checked_in";
      o.status = "picked_up";
      return "ok";
    },
  };
}

const now = () => new Date("2026-12-07T09:00:00Z"); // Monday 10:00 Berlin
const setup = () => {
  const repo = memoryRepo();
  return { repo, app: createApp({ config: restaurantConfig, menu, repo, now }) };
};
const post = (app: ReturnType<typeof createApp>, path: string, body: unknown) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("API", () => {
  it("GET /slots lists slots with remaining capacity", async () => {
    const { app } = setup();
    const res = await app.request("/slots?date=2026-12-07");
    expect(res.status).toBe(200);
    const slots = (await res.json()) as { label: string; status: string; remaining: number }[];
    expect(slots[0]).toMatchObject({ label: "11:00", status: "open", remaining: 8 });
  });

  it("POST /quote prices an order", async () => {
    const { app } = setup();
    const res = await post(app, "/quote", { slotStartUtc: "2026-12-07T18:00:00.000Z", lines: [{ itemId: "burger", qty: 1 }] });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { totalCents: number }).totalCents).toBe(890);
  });

  it("POST /orders refuses a time that is not a real slot", async () => {
    const { app } = setup();
    const res = await post(app, "/orders", { slotStartUtc: "2026-12-07T10:07:00.000Z", lines: [{ itemId: "burger", qty: 1 }] });
    expect(res.status).toBe(400);
  });

  it("POST /orders stops at capacity", async () => {
    const { app } = setup();
    const body = { slotStartUtc: "2026-12-07T12:00:00.000Z", lines: [{ itemId: "fries", qty: 1 }] };
    for (let i = 0; i < 8; i++) expect((await post(app, "/orders", body)).status).toBe(201);
    const ninth = await post(app, "/orders", body);
    expect(ninth.status).toBe(409);
  });

  it("POST /orders refuses a slot past its cutoff", async () => {
    const { app } = setup();
    // 10:00 Berlin now; the 10:15 slot doesn't exist (opens 11:00), 11:00 slot cutoff is 10:40 -> still open
    expect((await post(app, "/orders", { slotStartUtc: "2026-12-07T10:00:00.000Z", lines: [{ itemId: "fries", qty: 1 }] })).status).toBe(201);
    const late = createApp({ config: restaurantConfig, menu, repo: memoryRepo(), now: () => new Date("2026-12-07T09:45:00Z") });
    expect((await post(late, "/orders", { slotStartUtc: "2026-12-07T10:00:00.000Z", lines: [{ itemId: "fries", qty: 1 }] })).status).toBe(409);
  });

  it("POST /checkin/:token works once", async () => {
    const { app } = setup();
    const res = await post(app, "/orders", { slotStartUtc: "2026-12-07T12:00:00.000Z", lines: [{ itemId: "cola", qty: 2 }] });
    const { qrToken } = (await res.json()) as { qrToken: string };
    expect((await app.request(`/checkin/${qrToken}`, { method: "POST" })).status).toBe(200);
    expect((await app.request(`/checkin/${qrToken}`, { method: "POST" })).status).toBe(409);
    expect((await app.request(`/checkin/nope`, { method: "POST" })).status).toBe(404);
  });
});
