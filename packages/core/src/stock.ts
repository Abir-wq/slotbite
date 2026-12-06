/**
 * Stock of ingredients, counted in whole units: pieces, grams or millilitres.
 * Integers only, for the same reason as money: no rounding surprises.
 */
export interface StockItem {
  id: string;
  name: string;
  unit: "pcs" | "g" | "ml";
  /** Can be negative when more was sold than was booked in: that is a shortage to fix. */
  qty: number;
  minQty: number;
}

export interface ReceiptLineInput {
  stockItemId: string;
  qty: number;
}

export interface Receipt {
  supplier: string;
  lines: ReceiptLineInput[];
}

/** One delivery line above this is almost certainly a typo (e.g. an extra zero). */
export const MAX_RECEIPT_QTY = 1_000_000;

/** Check a goods receipt before it touches the stock. Throws with a readable message. */
export function validateReceipt(input: Receipt, stock: Record<string, StockItem>): Receipt {
  const supplier = input.supplier.trim();
  if (!supplier) throw new Error("Supplier is required");
  if (input.lines.length === 0) throw new Error("Receipt is empty");

  const qtyById = new Map<string, number>();
  for (const { stockItemId, qty } of input.lines) {
    if (!stock[stockItemId]) throw new Error(`Unknown stock item: ${stockItemId}`);
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_RECEIPT_QTY) {
      throw new Error(`Invalid quantity for ${stockItemId}: ${qty}`);
    }
    qtyById.set(stockItemId, (qtyById.get(stockItemId) ?? 0) + qty);
  }
  return { supplier, lines: [...qtyById].map(([stockItemId, qty]) => ({ stockItemId, qty })) };
}

/** Items below their minimum, the emptiest (relative to its minimum) first. */
export function lowStock(items: StockItem[]): StockItem[] {
  const fill = (s: StockItem) => (s.minQty === 0 ? Infinity : s.qty / s.minQty);
  return items.filter((s) => s.qty < s.minQty).sort((a, b) => fill(a) - fill(b));
}
