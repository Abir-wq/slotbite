import { MAX_QTY_PER_LINE, type MenuItem, type OrderLineInput } from "./pricing";
import type { Slot, SlotStatus } from "./slots";

/**
 * AI order assistant: the guest writes what they want in their own words
 * ("2 burgers and 2 colas around half past twelve"), a language model turns that
 * into a draft, and this module decides what we actually accept.
 *
 * The model's output is treated like any other untrusted input: it can invent
 * items, quantities or times. Nothing it says reaches pricing or booking without
 * passing through normalizeDraft().
 */

/** What we ask the model to return. Every field may be missing or wrong. */
export interface AssistantDraft {
  lines?: { itemId?: unknown; qty?: unknown }[];
  /** Local pickup time "HH:mm" the guest asked for, or null. */
  preferredTime?: unknown;
}

export interface NormalizedDraft {
  lines: OrderLineInput[];
  preferredTime: string | null;
  /** Plain-language notes for the guest about anything we changed or dropped. */
  warnings: string[];
}

export function normalizeDraft(draft: AssistantDraft, menu: Record<string, MenuItem>): NormalizedDraft {
  const warnings: string[] = [];
  const qtyById = new Map<string, number>();

  for (const line of draft.lines ?? []) {
    const itemId = typeof line.itemId === "string" ? line.itemId : String(line.itemId);
    const item = menu[itemId];
    if (!item) {
      warnings.push(`"${itemId}" is not on the menu and was left out.`);
      continue;
    }
    const qty = line.qty;
    if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 1) {
      warnings.push(`The quantity for ${item.name} was unclear and it was left out.`);
      continue;
    }
    qtyById.set(itemId, (qtyById.get(itemId) ?? 0) + qty);
  }

  const lines: OrderLineInput[] = [];
  for (const [itemId, qty] of qtyById) {
    if (qty > MAX_QTY_PER_LINE) {
      warnings.push(`${menu[itemId]!.name}: at most ${MAX_QTY_PER_LINE} per order.`);
    }
    lines.push({ itemId, qty: Math.min(qty, MAX_QTY_PER_LINE) });
  }

  return { lines, preferredTime: parseTime(draft.preferredTime), warnings };
}

/**
 * Choose the open slot closest to the time the guest asked for.
 * On a tie the later slot wins: food that is ready a little late is better
 * than food that waits on the counter. Without a wanted time, the first open slot.
 */
export function pickSlot(day: { slot: Slot; status: SlotStatus }[], preferredTime: string | null): Slot | null {
  const openSlots = day.filter((d) => d.status.status === "open").map((d) => d.slot);
  if (openSlots.length === 0) return null;
  if (preferredTime === null) return openSlots[0]!;

  const wanted = toMinutes(preferredTime);
  let best = openSlots[0]!;
  let bestDistance = Math.abs(toMinutes(best.label) - wanted);
  for (const s of openSlots.slice(1)) {
    const distance = Math.abs(toMinutes(s.label) - wanted);
    if (distance < bestDistance || (distance === bestDistance && toMinutes(s.label) > toMinutes(best.label))) {
      best = s;
      bestDistance = distance;
    }
  }
  return best;
}

function parseTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h! * 60 + m!;
}
