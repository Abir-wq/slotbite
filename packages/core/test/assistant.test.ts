import { describe, expect, it } from "vitest";
import { normalizeDraft, pickSlot } from "../src/assistant";
import type { MenuItem } from "../src/pricing";
import type { Slot, SlotStatus } from "../src/slots";

const menu: Record<string, MenuItem> = {
  burger: { id: "burger", name: "Chicken Burger", priceCents: 890, vatRate: 7, category: "main" },
  fries: { id: "fries", name: "Fries", priceCents: 350, vatRate: 7, category: "side" },
  cola: { id: "cola", name: "Cola 0.33l", priceCents: 290, vatRate: 19, category: "drink" },
};

describe("normalizeDraft (the LLM output is untrusted)", () => {
  it("keeps valid lines", () => {
    const r = normalizeDraft({ lines: [{ itemId: "burger", qty: 2 }, { itemId: "cola", qty: 2 }], preferredTime: "12:30" }, menu);
    expect(r.lines).toEqual([{ itemId: "burger", qty: 2 }, { itemId: "cola", qty: 2 }]);
    expect(r.preferredTime).toBe("12:30");
    expect(r.warnings).toEqual([]);
  });

  it("drops items that are not on the menu and says so", () => {
    const r = normalizeDraft({ lines: [{ itemId: "pizza", qty: 1 }, { itemId: "fries", qty: 1 }] }, menu);
    expect(r.lines).toEqual([{ itemId: "fries", qty: 1 }]);
    expect(r.warnings).toContain('"pizza" is not on the menu and was left out.');
  });

  it("merges duplicate items", () => {
    const r = normalizeDraft({ lines: [{ itemId: "cola", qty: 1 }, { itemId: "cola", qty: 2 }] }, menu);
    expect(r.lines).toEqual([{ itemId: "cola", qty: 3 }]);
  });

  it("caps silly quantities at the menu limit and rejects zero, negative or fractional ones", () => {
    const r = normalizeDraft(
      { lines: [{ itemId: "burger", qty: 999 }, { itemId: "fries", qty: 0 }, { itemId: "cola", qty: 1.5 }] },
      menu,
    );
    expect(r.lines).toEqual([{ itemId: "burger", qty: 50 }]);
    expect(r.warnings).toHaveLength(3);
  });

  it("caps the merged quantity too", () => {
    const r = normalizeDraft({ lines: [{ itemId: "cola", qty: 40 }, { itemId: "cola", qty: 40 }] }, menu);
    expect(r.lines).toEqual([{ itemId: "cola", qty: 50 }]);
  });

  it("ignores a preferred time that is not HH:mm", () => {
    expect(normalizeDraft({ lines: [], preferredTime: "lunch" }, menu).preferredTime).toBeNull();
    expect(normalizeDraft({ lines: [], preferredTime: "25:00" }, menu).preferredTime).toBeNull();
    expect(normalizeDraft({ lines: [], preferredTime: "9:05" }, menu).preferredTime).toBe("09:05");
  });
});

const slot = (label: string, hourUtc: number, minute: number): Slot => {
  const start = new Date(Date.UTC(2026, 11, 7, hourUtc, minute)).toISOString();
  const end = new Date(Date.UTC(2026, 11, 7, hourUtc, minute + 15)).toISOString();
  return { startUtc: start, endUtc: end, label };
};
const open: SlotStatus = { status: "open", remaining: 5 };
const full: SlotStatus = { status: "full", remaining: 0 };

describe("pickSlot", () => {
  // Berlin is UTC+1 in December: label 12:00 = 11:00 UTC.
  const day = [
    { slot: slot("12:00", 11, 0), status: open },
    { slot: slot("12:15", 11, 15), status: full },
    { slot: slot("12:30", 11, 30), status: full },
    { slot: slot("12:45", 11, 45), status: open },
    { slot: slot("13:00", 12, 0), status: open },
  ];

  it("takes the exact slot when it is open", () => {
    expect(pickSlot(day, "12:00")?.label).toBe("12:00");
  });

  it("takes the nearest open slot when the wanted one is full", () => {
    expect(pickSlot(day, "12:30")?.label).toBe("12:45");
  });

  it("prefers the later slot on a tie, so the food is never ready before the guest wants it", () => {
    // 12:15 and 12:30 are full: 12:00 is 15 min early, 12:45 is 30 min late -> 12:00 is nearer
    expect(pickSlot(day, "12:15")?.label).toBe("12:00");
    const tie = [
      { slot: slot("12:00", 11, 0), status: open },
      { slot: slot("12:15", 11, 15), status: full },
      { slot: slot("12:30", 11, 30), status: open },
    ];
    expect(pickSlot(tie, "12:15")?.label).toBe("12:30");
  });

  it("takes the first open slot when no time was asked for", () => {
    expect(pickSlot(day, null)?.label).toBe("12:00");
  });

  it("returns null when nothing is open", () => {
    expect(pickSlot([{ slot: slot("12:00", 11, 0), status: full }], "12:00")).toBeNull();
  });
});
