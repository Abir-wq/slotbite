import { describe, expect, it } from "vitest";
import { quote, type MenuItem } from "../src/pricing";

// Prices are gross (incl. VAT) in cents. Takeaway food: 7 % VAT, drinks: 19 % VAT.
const menu: Record<string, MenuItem> = {
  burger: { id: "burger", name: "Chicken Burger", priceCents: 890, vatRate: 7, category: "main" },
  wrap: { id: "wrap", name: "Chicken Wrap", priceCents: 790, vatRate: 7, category: "main" },
  fries: { id: "fries", name: "Fries", priceCents: 350, vatRate: 7, category: "side" },
  cola: { id: "cola", name: "Cola 0.33l", priceCents: 290, vatRate: 19, category: "drink" },
};

const TZ = "Europe/Berlin";
const evening = "2026-12-07T18:00:00.000Z"; // 19:00 Berlin, no lunch deal
const lunch = "2026-12-07T11:30:00.000Z"; // 12:30 Berlin, inside lunch window

describe("quote", () => {
  it("sums line totals in cents", () => {
    const q = quote([{ itemId: "burger", qty: 2 }, { itemId: "fries", qty: 1 }], menu, evening, TZ);
    expect(q.subtotalCents).toBe(2 * 890 + 350);
    expect(q.discountCents).toBe(0);
    expect(q.totalCents).toBe(2130);
  });

  it("splits VAT per rate and the parts add up to the total", () => {
    const q = quote([{ itemId: "burger", qty: 1 }, { itemId: "cola", qty: 1 }], menu, evening, TZ);
    // 890 gross @7% -> VAT 58 ; 290 gross @19% -> VAT 46
    expect(q.vat).toEqual([
      { rate: 7, grossCents: 890, vatCents: 58 },
      { rate: 19, grossCents: 290, vatCents: 46 },
    ]);
    expect(q.vat.reduce((s, v) => s + v.grossCents, 0)).toBe(q.totalCents);
  });

  it("gives 10 % lunch discount on mains when the pickup slot is 11:30–14:00 Berlin time", () => {
    const q = quote([{ itemId: "burger", qty: 1 }, { itemId: "fries", qty: 1 }], menu, lunch, TZ);
    expect(q.appliedDeal).toBe("lunch");
    expect(q.discountCents).toBe(89); // 10 % of 890
    expect(q.totalCents).toBe(890 + 350 - 89);
  });

  it("uses the pickup time, not the order time, and respects the lunch window edges", () => {
    const at = (utc: string) => quote([{ itemId: "burger", qty: 1 }], menu, utc, TZ).appliedDeal;
    expect(at("2026-12-07T10:29:00.000Z")).toBe(null); // 11:29 local
    expect(at("2026-12-07T10:30:00.000Z")).toBe("lunch"); // 11:30 local
    expect(at("2026-12-07T12:59:00.000Z")).toBe("lunch"); // 13:59 local
    expect(at("2026-12-07T13:00:00.000Z")).toBe(null); // 14:00 local, window is [11:30, 14:00)
  });

  it("gives 150 cents off per complete combo (main + side + drink)", () => {
    const q = quote(
      [{ itemId: "burger", qty: 2 }, { itemId: "fries", qty: 2 }, { itemId: "cola", qty: 1 }],
      menu, evening, TZ,
    );
    expect(q.appliedDeal).toBe("combo");
    expect(q.discountCents).toBe(150); // only 1 complete combo (1 drink)
  });

  it("never stacks deals: picks the one that saves the customer more", () => {
    // lunch: 10% of (890+790)=168 ; combo: 1 x 150 -> lunch wins
    const a = quote([{ itemId: "burger", qty: 1 }, { itemId: "wrap", qty: 1 }, { itemId: "fries", qty: 1 }, { itemId: "cola", qty: 1 }], menu, lunch, TZ);
    expect(a.appliedDeal).toBe("lunch");
    expect(a.discountCents).toBe(168);
    // lunch: 10% of 790=79 ; combo: 150 -> combo wins
    const b = quote([{ itemId: "wrap", qty: 1 }, { itemId: "fries", qty: 1 }, { itemId: "cola", qty: 1 }], menu, lunch, TZ);
    expect(b.appliedDeal).toBe("combo");
    expect(b.discountCents).toBe(150);
  });

  it("spreads a discount across VAT rates so VAT lines still add up exactly", () => {
    const q = quote([{ itemId: "wrap", qty: 1 }, { itemId: "fries", qty: 1 }, { itemId: "cola", qty: 1 }], menu, evening, TZ);
    const grossSum = q.vat.reduce((s, v) => s + v.grossCents, 0);
    expect(grossSum).toBe(q.totalCents);
    expect(q.totalCents).toBe(790 + 350 + 290 - 150);
  });

  it("rounds lunch discount per order, not per item, and never below 0", () => {
    const q = quote([{ itemId: "wrap", qty: 3 }], menu, lunch, TZ);
    expect(q.discountCents).toBe(237); // round(0.1 * 2370)
    expect(q.totalCents).toBeGreaterThanOrEqual(0);
  });

  it("rejects empty orders, unknown items and bad quantities", () => {
    expect(() => quote([], menu, evening, TZ)).toThrow(/empty/i);
    expect(() => quote([{ itemId: "pizza", qty: 1 }], menu, evening, TZ)).toThrow(/unknown/i);
    expect(() => quote([{ itemId: "burger", qty: 0 }], menu, evening, TZ)).toThrow(/quantity/i);
    expect(() => quote([{ itemId: "burger", qty: 1.5 }], menu, evening, TZ)).toThrow(/quantity/i);
    expect(() => quote([{ itemId: "burger", qty: 51 }], menu, evening, TZ)).toThrow(/quantity/i);
  });

  it("merges duplicate lines of the same item", () => {
    const q = quote([{ itemId: "fries", qty: 1 }, { itemId: "fries", qty: 2 }], menu, evening, TZ);
    expect(q.lines).toHaveLength(1);
    expect(q.lines[0]!.qty).toBe(3);
  });
});
