"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { API_URL, ApiError, api, type ReceiptView, type StockItem } from "@/lib/api";
import { useStaffPin } from "@/components/useStaffPin";

interface Row {
  stockItemId: string;
  qty: string;
}

const fmt = (qty: number, unit: StockItem["unit"]) => (unit === "g" && Math.abs(qty) >= 1000 ? `${(qty / 1000).toLocaleString("de-DE")} kg` : `${qty} ${unit}`);

export default function StockPage() {
  const { pin, ready } = useStaffPin();
  const [stock, setStock] = useState<StockItem[]>([]);
  const [receipts, setReceipts] = useState<ReceiptView[]>([]);
  const [supplier, setSupplier] = useState("");
  const [rows, setRows] = useState<Row[]>([{ stockItemId: "", qty: "" }]);
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    if (!pin) return;
    try {
      const [s, r] = await Promise.all([api<StockItem[]>("/stock", {}, pin), api<ReceiptView[]>("/stock/receipts", {}, pin)]);
      setStock(s);
      setReceipts(r);
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  }, [pin]);

  useEffect(() => {
    load();
  }, [load]);

  const setRow = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!pin) return;
    setBusy(true);
    setMsg(null);
    const form = new FormData();
    form.set("supplier", supplier);
    form.set("lines", JSON.stringify(rows.filter((r) => r.stockItemId).map((r) => ({ stockItemId: r.stockItemId, qty: Number(r.qty) }))));
    if (photo) form.set("photo", photo);
    try {
      // multipart upload: plain fetch so the browser sets the boundary itself
      const res = await fetch(`${API_URL}/stock/receipts`, { method: "POST", body: form, headers: { "x-staff-pin": pin } });
      const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
      if (!res.ok) throw new ApiError(res.status, body.error ?? "error", body.message ?? body.error ?? "Saving failed");
      setMsg({ ok: true, text: "Delivery booked in. Stock updated." });
      setSupplier("");
      setRows([{ stockItemId: "", qty: "" }]);
      setPhoto(null);
      const input = document.getElementById("photo") as HTMLInputElement | null;
      if (input) input.value = "";
      await load();
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  if (!ready) return null;
  if (!pin) return <p>Please <Link href="/staff" className="underline">log in</Link> first.</p>;

  const name = (id: string) => stock.find((s) => s.id === id)?.name ?? id;
  const unit = (id: string) => stock.find((s) => s.id === id)?.unit ?? "";

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Stock</h1>
        <Link href="/staff" className="text-sm underline">Back</Link>
      </div>

      <section className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-stone-500">
            <tr><th className="py-1">Item</th><th className="text-right">In stock</th><th className="text-right">Minimum</th><th /></tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {stock.map((s) => (
              <tr key={s.id}>
                <td className="py-2">{s.name}</td>
                <td className="text-right tabular-nums">{fmt(s.qty, s.unit)}</td>
                <td className="text-right tabular-nums text-stone-500">{fmt(s.minQty, s.unit)}</td>
                <td className="pl-3 text-right">{s.low && <span className="rounded bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">reorder</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <form onSubmit={submit} className="card space-y-3">
        <h2 className="font-semibold">Book in a delivery</h2>
        <input className="input" placeholder="Supplier, e.g. Metro" value={supplier} onChange={(e) => setSupplier(e.target.value)} required maxLength={100} />
        {rows.map((r, i) => (
          <div key={i} className="flex gap-2">
            <select className="input" value={r.stockItemId} onChange={(e) => setRow(i, { stockItemId: e.target.value })}>
              <option value="">Choose item…</option>
              {stock.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <input className="input w-32" type="number" min={1} step={1} inputMode="numeric" placeholder={unit(r.stockItemId) || "qty"} value={r.qty} onChange={(e) => setRow(i, { qty: e.target.value })} />
            {rows.length > 1 && <button type="button" className="btn-ghost" aria-label="Remove line" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>×</button>}
          </div>
        ))}
        <button type="button" className="btn-ghost" onClick={() => setRows((rs) => [...rs, { stockItemId: "", qty: "" }])}>+ Add line</button>
        <label className="block text-sm">
          Photo of the delivery note (optional, max 5 MB)
          <input id="photo" className="mt-1 block w-full text-sm" type="file" accept="image/*" capture="environment" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
        </label>
        <p className="text-xs text-stone-500">Quantities in the item&apos;s unit: pieces, or grams for fries and coleslaw (5 kg = 5000).</p>
        {msg && <p className={`rounded-lg p-2 text-sm ${msg.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700"}`}>{msg.text}</p>}
        <button className="btn w-full" disabled={busy || !supplier.trim() || !rows.some((r) => r.stockItemId && r.qty)}>
          {busy ? "Saving…" : "Book in"}
        </button>
      </form>

      <section className="space-y-2">
        <h2 className="font-semibold">Recent deliveries</h2>
        {receipts.length === 0 && <p className="text-sm text-stone-500">None yet.</p>}
        {receipts.map((r) => (
          <div key={r.id} className="card text-sm">
            <div className="flex justify-between">
              <b>{r.supplier}</b>
              <span className="text-stone-500">{new Date(r.createdAt).toLocaleString("de-DE", { timeZone: "Europe/Berlin" })}</span>
            </div>
            <p>{r.lines.map((l) => `${name(l.stockItemId)}: ${fmt(l.qty, unit(l.stockItemId) as StockItem["unit"])}`).join(" · ")}</p>
            {r.photoUrl && <a href={r.photoUrl} target="_blank" rel="noreferrer" className="text-orange-700 underline">Delivery note photo</a>}
          </div>
        ))}
      </section>
    </div>
  );
}
