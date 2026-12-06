import { createClient } from "@supabase/supabase-js";
import type { StockItem } from "@slotbite/core";
import type { OrderRecord, ReceiptRecord, Repo } from "./app";

const BUCKET = "delivery-notes";

export function supabaseRepo(url: string, serviceKey: string): Repo {
  const db = createClient(url, serviceKey, { auth: { persistSession: false } });

  return {
    async countBooked(slotStartUtc) {
      const { count, error } = await db
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("slot_start", slotStartUtc)
        .neq("status", "cancelled");
      if (error) throw error;
      return count ?? 0;
    },

    async countBookedForDay(slotStartsUtc) {
      if (slotStartsUtc.length === 0) return {};
      const { data, error } = await db
        .from("orders")
        .select("slot_start")
        .gte("slot_start", slotStartsUtc[0]!)
        .lte("slot_start", slotStartsUtc.at(-1)!)
        .neq("status", "cancelled");
      if (error) throw error;
      const counts: Record<string, number> = {};
      for (const row of data ?? []) {
        const key = new Date(row.slot_start as string).toISOString();
        counts[key] = (counts[key] ?? 0) + 1;
      }
      return counts;
    },

    async createOrder({ slotStartUtc, totalCents, lines, capacity }) {
      const { data, error } = await db.rpc("book_order", {
        p_slot_start: slotStartUtc,
        p_total_cents: totalCents,
        p_capacity: capacity,
        p_lines: lines.map((l) => ({ item_id: l.itemId, qty: l.qty, unit_cents: l.unitCents })),
      });
      if (error) throw new Error(error.message);
      const row = (data as { order_id: string; qr_token: string }[])[0]!;
      return { id: row.order_id, qrToken: row.qr_token };
    },

    async checkIn(qrToken) {
      const { data, error } = await db.rpc("check_in", { p_token: qrToken });
      if (error) throw new Error(error.message);
      return data as Awaited<ReturnType<Repo["checkIn"]>>;
    },

    async getOrder(orderId) {
      const { data, error } = await db
        .from("orders")
        .select("id, status, slot_start, total_cents, qr_token, stripe_payment_id")
        .eq("id", orderId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        id: data.id,
        status: data.status,
        slotStartUtc: new Date(data.slot_start).toISOString(),
        totalCents: data.total_cents,
        qrToken: data.qr_token,
        paymentId: data.stripe_payment_id,
      } as OrderRecord;
    },

    async attachPayment(orderId, paymentId) {
      const { error } = await db.from("orders").update({ stripe_payment_id: paymentId }).eq("id", orderId);
      if (error) throw error;
    },

    async markPaid(paymentId) {
      const { data, error } = await db.rpc("mark_paid", { p_payment_id: paymentId });
      if (error) throw new Error(error.message);
      return data as Awaited<ReturnType<Repo["markPaid"]>>;
    },

    async cancelUnpaid(paymentId) {
      const { error } = await db.rpc("cancel_unpaid", { p_payment_id: paymentId });
      if (error) throw new Error(error.message);
    },

    async listStock() {
      const { data, error } = await db.from("stock_items").select("id, name, unit, qty, min_qty").order("name");
      if (error) throw error;
      return (data ?? []).map((r) => ({ id: r.id, name: r.name, unit: r.unit, qty: r.qty, minQty: r.min_qty }) as StockItem);
    },

    async receiveGoods(receipt, photoPath) {
      const { data, error } = await db.rpc("receive_goods", {
        p_supplier: receipt.supplier,
        p_photo_path: photoPath,
        p_lines: receipt.lines.map((l) => ({ stock_item_id: l.stockItemId, qty: l.qty })),
      });
      if (error) throw new Error(error.message);
      return data as string;
    },

    async uploadDeliveryNote(file, contentType) {
      const ext = contentType.split("/")[1] ?? "jpg";
      const path = `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`;
      const { error } = await db.storage.from(BUCKET).upload(path, file, { contentType });
      if (error) throw new Error(error.message);
      return path;
    },

    async listReceipts(limit) {
      const { data, error } = await db
        .from("goods_receipts")
        .select("id, supplier, photo_path, created_at, goods_receipt_lines (stock_item_id, qty)")
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      const out: ReceiptRecord[] = [];
      for (const r of data ?? []) {
        let photoUrl: string | null = null;
        if (r.photo_path) {
          const { data: signed } = await db.storage.from(BUCKET).createSignedUrl(r.photo_path, 60 * 60);
          photoUrl = signed?.signedUrl ?? null;
        }
        out.push({
          id: r.id,
          supplier: r.supplier,
          createdAt: r.created_at,
          photoUrl,
          lines: ((r.goods_receipt_lines as { stock_item_id: string; qty: number }[]) ?? []).map((l) => ({ stockItemId: l.stock_item_id, qty: l.qty })),
        });
      }
      return out;
    },
  };
}
