import { createClient } from "@supabase/supabase-js";
import type { Repo } from "./app";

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
  };
}
