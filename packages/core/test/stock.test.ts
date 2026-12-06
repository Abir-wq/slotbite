import { describe, expect, it } from "vitest";
import { lowStock, validateReceipt, type StockItem } from "../src/stock";

const stock: Record<string, StockItem> = {
  bun: { id: "bun", name: "Burger buns", unit: "pcs", qty: 10, minQty: 20 },
  potato: { id: "potato", name: "Fries (frozen)", unit: "g", qty: 8000, minQty: 5000 },
  cola: { id: "cola", name: "Cola 0.33l", unit: "pcs", qty: 0, minQty: 24 },
};

describe("validateReceipt", () => {
  it("accepts known items with whole positive quantities", () => {
    expect(validateReceipt({ supplier: " Metro ", lines: [{ stockItemId: "bun", qty: 50 }] }, stock)).toEqual({
      supplier: "Metro",
      lines: [{ stockItemId: "bun", qty: 50 }],
    });
  });

  it("merges the same item entered twice", () => {
    const r = validateReceipt({ supplier: "Metro", lines: [{ stockItemId: "bun", qty: 20 }, { stockItemId: "bun", qty: 30 }] }, stock);
    expect(r.lines).toEqual([{ stockItemId: "bun", qty: 50 }]);
  });

  it("rejects unknown items, zero, negative and fractional quantities", () => {
    expect(() => validateReceipt({ supplier: "M", lines: [{ stockItemId: "nope", qty: 1 }] }, stock)).toThrow("Unknown stock item: nope");
    expect(() => validateReceipt({ supplier: "M", lines: [{ stockItemId: "bun", qty: 0 }] }, stock)).toThrow("Invalid quantity");
    expect(() => validateReceipt({ supplier: "M", lines: [{ stockItemId: "bun", qty: -5 }] }, stock)).toThrow("Invalid quantity");
    expect(() => validateReceipt({ supplier: "M", lines: [{ stockItemId: "bun", qty: 1.5 }] }, stock)).toThrow("Invalid quantity");
  });

  it("rejects an empty receipt or a missing supplier", () => {
    expect(() => validateReceipt({ supplier: "Metro", lines: [] }, stock)).toThrow("Receipt is empty");
    expect(() => validateReceipt({ supplier: "  ", lines: [{ stockItemId: "bun", qty: 1 }] }, stock)).toThrow("Supplier is required");
  });

  it("rejects implausibly large deliveries (typo guard)", () => {
    expect(() => validateReceipt({ supplier: "M", lines: [{ stockItemId: "bun", qty: 1_000_001 }] }, stock)).toThrow("Invalid quantity");
  });
});

describe("lowStock", () => {
  it("lists items below their minimum, emptiest first", () => {
    expect(lowStock(Object.values(stock)).map((s) => s.id)).toEqual(["cola", "bun"]);
  });

  it("is empty when everything is above minimum", () => {
    expect(lowStock([stock.potato!])).toEqual([]);
  });
});
