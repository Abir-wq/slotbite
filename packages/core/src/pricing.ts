import { DateTime } from "luxon";

/**
 * Money is always an integer number of cents. Prices are gross (VAT included),
 * as on a German menu board.
 */
export interface MenuItem {
  id: string;
  name: string;
  priceCents: number;
  /** VAT rate in percent: 7 for takeaway food, 19 for drinks. */
  vatRate: number;
  category: "main" | "side" | "drink";
}

export interface OrderLineInput {
  itemId: string;
  qty: number;
}

export interface QuoteLine {
  itemId: string;
  name: string;
  qty: number;
  unitCents: number;
  lineCents: number;
  vatRate: number;
}

export interface VatLine {
  rate: number;
  /** Gross amount at this rate after discounts. All grossCents add up to totalCents. */
  grossCents: number;
  vatCents: number;
}

export type Deal = "lunch" | "combo" | null;

export interface Quote {
  lines: QuoteLine[];
  subtotalCents: number;
  discountCents: number;
  appliedDeal: Deal;
  totalCents: number;
  vat: VatLine[];
}

export const MAX_QTY_PER_LINE = 50;
export const LUNCH = { from: "11:30", until: "14:00", percent: 10 } as const;
export const COMBO_DISCOUNT_CENTS = 150;

/**
 * Price an order for a given pickup slot.
 * Deals never stack: we compute each eligible deal and apply the one
 * that saves the customer the most.
 */
export function quote(
  input: OrderLineInput[],
  menu: Record<string, MenuItem>,
  pickupStartUtc: string,
  timezone: string,
): Quote {
  if (input.length === 0) throw new Error("Order is empty");

  // Merge duplicate lines and validate.
  const qtyById = new Map<string, number>();
  for (const { itemId, qty } of input) {
    if (!menu[itemId]) throw new Error(`Unknown item: ${itemId}`);
    if (!Number.isInteger(qty) || qty < 1) throw new Error(`Invalid quantity for ${itemId}: ${qty}`);
    qtyById.set(itemId, (qtyById.get(itemId) ?? 0) + qty);
  }
  for (const [itemId, qty] of qtyById) {
    if (qty > MAX_QTY_PER_LINE) throw new Error(`Invalid quantity for ${itemId}: max ${MAX_QTY_PER_LINE}`);
  }

  const lines: QuoteLine[] = [...qtyById].map(([itemId, qty]) => {
    const item = menu[itemId]!;
    return { itemId, name: item.name, qty, unitCents: item.priceCents, lineCents: item.priceCents * qty, vatRate: item.vatRate };
  });
  const subtotalCents = lines.reduce((s, l) => s + l.lineCents, 0);

  // Evaluate deals.
  const candidates: { deal: Exclude<Deal, null>; cents: number }[] = [];
  if (isLunchTime(pickupStartUtc, timezone)) {
    const mains = lines.filter((l) => menu[l.itemId]!.category === "main").reduce((s, l) => s + l.lineCents, 0);
    const cents = Math.round((mains * LUNCH.percent) / 100);
    if (cents > 0) candidates.push({ deal: "lunch", cents });
  }
  const count = (c: MenuItem["category"]) => lines.filter((l) => menu[l.itemId]!.category === c).reduce((s, l) => s + l.qty, 0);
  const combos = Math.min(count("main"), count("side"), count("drink"));
  if (combos > 0) candidates.push({ deal: "combo", cents: combos * COMBO_DISCOUNT_CENTS });

  const best = candidates.sort((a, b) => b.cents - a.cents)[0];
  const discountCents = Math.min(best?.cents ?? 0, subtotalCents);
  const totalCents = subtotalCents - discountCents;

  return {
    lines,
    subtotalCents,
    discountCents,
    appliedDeal: best?.deal ?? null,
    totalCents,
    vat: vatBreakdown(lines, discountCents),
  };
}

/** Lunch deal applies when the pickup slot starts in [11:30, 14:00) local time. */
export function isLunchTime(pickupStartUtc: string, timezone: string): boolean {
  const local = DateTime.fromISO(pickupStartUtc, { zone: "utc" }).setZone(timezone);
  const minutes = local.hour * 60 + local.minute;
  return minutes >= toMinutes(LUNCH.from) && minutes < toMinutes(LUNCH.until);
}

/**
 * Group gross amounts by VAT rate, then spread the discount across the rates
 * in proportion to their share. We use the largest-remainder method so the
 * rounded parts always add up to the exact discount (no lost or extra cent).
 */
function vatBreakdown(lines: QuoteLine[], discountCents: number): VatLine[] {
  const grossByRate = new Map<number, number>();
  for (const l of lines) grossByRate.set(l.vatRate, (grossByRate.get(l.vatRate) ?? 0) + l.lineCents);
  const rates = [...grossByRate.keys()].sort((a, b) => a - b);
  const subtotal = [...grossByRate.values()].reduce((s, v) => s + v, 0);

  const shares = rates.map((rate) => {
    const exact = subtotal === 0 ? 0 : (discountCents * grossByRate.get(rate)!) / subtotal;
    return { rate, floor: Math.floor(exact), rest: exact - Math.floor(exact) };
  });
  let leftover = discountCents - shares.reduce((s, x) => s + x.floor, 0);
  for (const s of [...shares].sort((a, b) => b.rest - a.rest)) {
    if (leftover <= 0) break;
    s.floor += 1;
    leftover -= 1;
  }

  return shares.map(({ rate, floor }) => {
    const grossCents = grossByRate.get(rate)! - floor;
    return { rate, grossCents, vatCents: Math.round((grossCents * rate) / (100 + rate)) };
  });
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h! * 60 + m!;
}
