import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { menu, restaurantConfig } from "../src/config";
import { memoryRepo } from "./helpers";

const now = () => new Date("2026-12-07T09:00:00Z");
const PIN = { "x-staff-pin": "1234" };

function setup(staffPin: string | null = "1234") {
  const repo = memoryRepo();
  const app = createApp({ config: restaurantConfig, menu, repo, now, staffPin: staffPin ?? undefined, allowedOrigin: "https://slotbite.example" });
  return { repo, app };
}

function receiptForm(supplier: string, lines: unknown, photo?: Blob) {
  const form = new FormData();
  form.set("supplier", supplier);
  form.set("lines", JSON.stringify(lines));
  if (photo) form.set("photo", photo, "note.jpg");
  return form;
}

describe("staff access", () => {
  it("needs the right PIN", async () => {
    const { app } = setup();
    expect((await app.request("/stock")).status).toBe(401);
    expect((await app.request("/stock", { headers: { "x-staff-pin": "0000" } })).status).toBe(401);
    expect((await app.request("/stock", { headers: PIN })).status).toBe(200);
  });

  it("is switched off when no PIN is configured", async () => {
    const { app } = setup(null);
    expect((await app.request("/stock", { headers: PIN })).status).toBe(503);
  });

  it("only lets the configured website call the API from a browser (CORS)", async () => {
    const { app } = setup();
    const res = await app.request("/menu", { headers: { origin: "https://slotbite.example" } });
    expect(res.headers.get("access-control-allow-origin")).toBe("https://slotbite.example");
  });
});

describe("stock and goods receipts", () => {
  it("GET /stock flags items below their minimum", async () => {
    const { app } = setup();
    const items = (await (await app.request("/stock", { headers: PIN })).json()) as { id: string; low: boolean }[];
    expect(items.find((i) => i.id === "chicken")!.low).toBe(true);
    expect(items.find((i) => i.id === "bun")!.low).toBe(false);
  });

  it("POST /stock/receipts adds the delivery to stock and stores the photo", async () => {
    const { app, repo } = setup();
    const photo = new Blob([new Uint8Array(1000)], { type: "image/jpeg" });
    const res = await app.request("/stock/receipts", {
      method: "POST",
      headers: PIN,
      body: receiptForm("Metro", [{ stockItemId: "chicken", qty: 40 }, { stockItemId: "bun", qty: 10 }, { stockItemId: "bun", qty: 10 }], photo),
    });
    expect(res.status).toBe(201);
    expect(repo.stock.find((s) => s.id === "chicken")!.qty).toBe(50);
    expect(repo.stock.find((s) => s.id === "bun")!.qty).toBe(60);
    expect(repo.uploads).toEqual([{ bytes: 1000, contentType: "image/jpeg" }]);

    const list = (await (await app.request("/stock/receipts", { headers: PIN })).json()) as { supplier: string; lines: unknown[] }[];
    expect(list[0]).toMatchObject({ supplier: "Metro", lines: [{ stockItemId: "chicken", qty: 40 }, { stockItemId: "bun", qty: 20 }] });
  });

  it("works without a photo", async () => {
    const { app, repo } = setup();
    const res = await app.request("/stock/receipts", { method: "POST", headers: PIN, body: receiptForm("Metro", [{ stockItemId: "cola", qty: 24 }]) });
    expect(res.status).toBe(201);
    expect(repo.uploads).toHaveLength(0);
  });

  it("rejects unknown items and bad quantities without touching stock", async () => {
    const { app, repo } = setup();
    for (const lines of [[{ stockItemId: "gold", qty: 1 }], [{ stockItemId: "bun", qty: -3 }], [{ stockItemId: "bun", qty: 2.5 }], []]) {
      const res = await app.request("/stock/receipts", { method: "POST", headers: PIN, body: receiptForm("Metro", lines) });
      expect(res.status).toBe(400);
    }
    expect(repo.stock.find((s) => s.id === "bun")!.qty).toBe(40);
  });

  it("rejects files that are not images or are too large", async () => {
    const { app } = setup();
    const pdf = new Blob(["%PDF"], { type: "application/pdf" });
    const huge = new Blob([new Uint8Array(6 * 1024 * 1024)], { type: "image/jpeg" });
    for (const photo of [pdf, huge]) {
      const res = await app.request("/stock/receipts", { method: "POST", headers: PIN, body: receiptForm("Metro", [{ stockItemId: "bun", qty: 1 }], photo) });
      expect(res.status).toBe(400);
    }
  });
});
