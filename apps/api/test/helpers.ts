import type { StockItem } from "@slotbite/core";
import type { OrderStatus, ReceiptRecord, Repo } from "../src/app";
import type { Payments, StripeEvent } from "../src/stripe";

interface MemOrder {
  id: string;
  slot: string;
  token: string;
  status: OrderStatus;
  totalCents: number;
  paymentId: string | null;
  lines: { itemId: string; qty: number }[];
}

/** Recipes used by the in-memory store, like the recipe_items table. */
const recipes: Record<string, Record<string, number>> = {
  burger: { bun: 1, chicken: 1 },
  fries: { potato: 150 },
  cola: { cola: 1 },
};

/** In-memory Repo that behaves like the SQL functions (book_order, mark_paid, receive_goods ...). */
export function memoryRepo() {
  const orders: MemOrder[] = [];
  const stock: StockItem[] = [
    { id: "bun", name: "Burger buns", unit: "pcs", qty: 40, minQty: 20 },
    { id: "chicken", name: "Chicken fillets", unit: "pcs", qty: 10, minQty: 30 },
    { id: "potato", name: "Fries (frozen)", unit: "g", qty: 10000, minQty: 5000 },
    { id: "cola", name: "Cola 0.33l", unit: "pcs", qty: 48, minQty: 24 },
  ];
  const receipts: ReceiptRecord[] = [];
  const uploads: { bytes: number; contentType: string }[] = [];
  const active = (o: MemOrder) => o.status !== "cancelled";

  const repo: Repo = {
    async countBooked(slot) {
      return orders.filter((o) => o.slot === slot && active(o)).length;
    },
    async countBookedForDay(slots) {
      const out: Record<string, number> = {};
      for (const o of orders) if (slots.includes(o.slot) && active(o)) out[o.slot] = (out[o.slot] ?? 0) + 1;
      return out;
    },
    async createOrder({ slotStartUtc, capacity, totalCents, lines }) {
      if (orders.filter((o) => o.slot === slotStartUtc && active(o)).length >= capacity) throw new Error("SLOT_FULL");
      const n = orders.length + 1;
      const id = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
      orders.push({ id, slot: slotStartUtc, token: `tok${n}`, status: "pending_payment", totalCents, paymentId: null, lines });
      return { id, qrToken: `tok${n}` };
    },
    async checkIn(token) {
      const o = orders.find((x) => x.token === token);
      if (!o) return "not_found";
      if (o.status === "picked_up") return "already_checked_in";
      if (o.status !== "paid") return "not_paid";
      o.status = "picked_up";
      return "ok";
    },
    async getOrder(id) {
      const o = orders.find((x) => x.id === id);
      return o ? { id: o.id, status: o.status, slotStartUtc: o.slot, totalCents: o.totalCents, qrToken: o.token, paymentId: o.paymentId } : null;
    },
    async attachPayment(orderId, paymentId) {
      orders.find((o) => o.id === orderId)!.paymentId = paymentId;
    },
    async markPaid(paymentId) {
      const o = orders.find((x) => x.paymentId === paymentId);
      if (!o) return "not_found";
      if (o.status === "paid" || o.status === "picked_up") return "already_paid";
      o.status = "paid";
      for (const l of o.lines) {
        for (const [stockId, per] of Object.entries(recipes[l.itemId] ?? {})) {
          stock.find((s) => s.id === stockId)!.qty -= per * l.qty;
        }
      }
      return "ok";
    },
    async cancelUnpaid(paymentId) {
      const o = orders.find((x) => x.paymentId === paymentId);
      if (o && o.status === "pending_payment") o.status = "cancelled";
    },
    async listStock() {
      return stock.map((s) => ({ ...s }));
    },
    async receiveGoods(receipt, photoPath) {
      for (const l of receipt.lines) stock.find((s) => s.id === l.stockItemId)!.qty += l.qty;
      const id = `rec${receipts.length + 1}`;
      receipts.unshift({ id, supplier: receipt.supplier, createdAt: new Date().toISOString(), photoUrl: photoPath, lines: receipt.lines });
      return id;
    },
    async uploadDeliveryNote(file, contentType) {
      uploads.push({ bytes: file.byteLength, contentType });
      return `notes/${uploads.length}.jpg`;
    },
    async listReceipts(limit) {
      return receipts.slice(0, limit);
    },
  };
  return Object.assign(repo, { orders, stock, receipts, uploads });
}

/** Fake Stripe: records PaymentIntents; the test decides their status and which webhooks are genuine. */
export function fakePayments() {
  const intents = new Map<string, { status: string; amountCents: number; orderId: string }>();
  const payments: Payments = {
    async createPaymentIntent({ amountCents, orderId }) {
      const id = `pi_${intents.size + 1}`;
      intents.set(id, { status: "requires_payment_method", amountCents, orderId });
      return { id, clientSecret: `${id}_secret_x` };
    },
    async getStatus(id) {
      return intents.get(id)?.status ?? "unknown";
    },
    async verifyWebhook(rawBody, signature): Promise<StripeEvent | null> {
      if (signature !== "valid") return null;
      const e = JSON.parse(rawBody) as { type: string; id: string };
      return { type: e.type, paymentIntentId: e.id };
    },
  };
  return Object.assign(payments, { intents });
}
