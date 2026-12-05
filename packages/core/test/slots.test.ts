import { describe, expect, it } from "vitest";
import { generateSlots, slotStatus, type RestaurantConfig } from "../src/slots";

const config: RestaurantConfig = {
  timezone: "Europe/Berlin",
  slotMinutes: 15,
  capacityPerSlot: 8,
  cutoffMinutes: 20,
  // 1 = Monday ... 7 = Sunday (ISO weekday)
  openingHours: {
    1: [{ open: "11:00", close: "22:00" }],
    2: [{ open: "11:00", close: "22:00" }],
    3: [{ open: "11:00", close: "22:00" }],
    4: [{ open: "11:00", close: "22:00" }],
    5: [{ open: "11:00", close: "23:00" }],
    6: [{ open: "12:00", close: "15:00" }, { open: "17:00", close: "23:00" }],
    7: [],
  },
};

describe("generateSlots", () => {
  it("creates 15-minute slots between opening and closing time", () => {
    // Monday 7 Dec 2026: 11:00–22:00 = 11h = 44 slots
    const slots = generateSlots("2026-12-07", config);
    expect(slots).toHaveLength(44);
    expect(slots[0]!.label).toBe("11:00");
    expect(slots.at(-1)!.label).toBe("21:45");
  });

  it("stores slot times in UTC (winter: Berlin = UTC+1)", () => {
    const [first] = generateSlots("2026-12-07", config);
    expect(first!.startUtc).toBe("2026-12-07T10:00:00.000Z");
    expect(first!.endUtc).toBe("2026-12-07T10:15:00.000Z");
  });

  it("handles summer time (Berlin = UTC+2)", () => {
    const [first] = generateSlots("2027-07-05", config);
    expect(first!.startUtc).toBe("2027-07-05T09:00:00.000Z");
  });

  it("is correct on the day clocks spring forward (29 Mar 2027 is a Monday after the switch on Sunday 28 Mar)", () => {
    // Sunday 28 Mar 2027 is the switch day but closed; check Saturday before and Monday after.
    const sat = generateSlots("2027-03-27", config)[0]!;
    const mon = generateSlots("2027-03-29", config)[0]!;
    expect(sat.startUtc).toBe("2027-03-27T11:00:00.000Z"); // 12:00 local, UTC+1
    expect(mon.startUtc).toBe("2027-03-29T09:00:00.000Z"); // 11:00 local, UTC+2
  });

  it("supports split opening hours (lunch + dinner)", () => {
    // Saturday 12 Dec 2026: 12–15 (12 slots) + 17–23 (24 slots)
    const slots = generateSlots("2026-12-12", config);
    expect(slots).toHaveLength(36);
    expect(slots.map((s) => s.label)).not.toContain("15:00");
    expect(slots.map((s) => s.label)).toContain("17:00");
  });

  it("returns no slots on a closed day", () => {
    expect(generateSlots("2026-12-13", config)).toEqual([]); // Sunday
  });

  it("does not create a partial slot at closing time", () => {
    const odd: RestaurantConfig = { ...config, openingHours: { ...config.openingHours, 1: [{ open: "11:00", close: "11:40" }] } };
    expect(generateSlots("2026-12-07", odd).map((s) => s.label)).toEqual(["11:00", "11:15"]);
  });

  it("rejects an invalid date string", () => {
    expect(() => generateSlots("2026-13-40", config)).toThrow();
  });
});

describe("slotStatus", () => {
  const slot = generateSlots("2026-12-07", config).find((s) => s.label === "12:00")!; // 11:00Z

  it("is open when there is capacity and the cutoff has not passed", () => {
    expect(slotStatus(slot, 3, new Date("2026-12-07T10:00:00Z"), config)).toEqual({ status: "open", remaining: 5 });
  });

  it("is full when booked orders reach capacity", () => {
    expect(slotStatus(slot, 8, new Date("2026-12-07T10:00:00Z"), config).status).toBe("full");
  });

  it("closes exactly at the cutoff (20 min before start)", () => {
    expect(slotStatus(slot, 0, new Date("2026-12-07T10:39:59Z"), config).status).toBe("open");
    expect(slotStatus(slot, 0, new Date("2026-12-07T10:40:00Z"), config).status).toBe("closed");
  });

  it("treats an overbooked slot as full, never negative remaining", () => {
    expect(slotStatus(slot, 11, new Date("2026-12-07T10:00:00Z"), config)).toEqual({ status: "full", remaining: 0 });
  });
});
