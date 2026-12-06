"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  api,
  ApiError,
  dealLabel,
  euro,
  nextDays,
  type AssistantResult,
  type CreateOrderResult,
  type MenuItem,
  type OrderLine,
  type Quote,
  type SlotInfo,
} from "@/lib/api";
import PaymentForm from "./PaymentForm";

const CATEGORIES: { key: MenuItem["category"]; title: string }[] = [
  { key: "main", title: "Mains" },
  { key: "side", title: "Sides" },
  { key: "drink", title: "Drinks" },
];

export default function OrderFlow() {
  const router = useRouter();
  const days = useMemo(() => nextDays(7), []);
  const [date, setDate] = useState(days[0]!.date);
  const [slots, setSlots] = useState<SlotInfo[] | null>(null);
  const [slotStart, setSlotStart] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [basket, setBasket] = useState<Record<string, number>>({});
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [payment, setPayment] = useState<{ orderId: string; clientSecret: string } | null>(null);

  const [message, setMessage] = useState("");
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [assistantNote, setAssistantNote] = useState<{ ok: boolean; lines: string[] } | null>(null);

  const lines: OrderLine[] = useMemo(
    () => Object.entries(basket).filter(([, q]) => q > 0).map(([itemId, qty]) => ({ itemId, qty })),
    [basket],
  );
  const slot = slots?.find((s) => s.startUtc === slotStart) ?? null;

  useEffect(() => {
    api<MenuItem[]>("/menu").then(setMenu).catch((e: Error) => setError(e.message));
  }, []);

  const loadSlots = useCallback(async (d: string) => {
    setSlots(null);
    try {
      setSlots(await api<SlotInfo[]>(`/slots?date=${d}`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    loadSlots(date);
  }, [date, loadSlots]);

  // Live price whenever basket or slot changes (the lunch deal depends on the pickup time).
  useEffect(() => {
    if (lines.length === 0) {
      setQuote(null);
      return;
    }
    const pickup = slotStart ?? slots?.find((s) => s.status === "open")?.startUtc ?? `${date}T18:00:00.000Z`;
    const t = setTimeout(() => {
      api<Quote>("/quote", { method: "POST", body: JSON.stringify({ slotStartUtc: pickup, lines }) })
        .then(setQuote)
        .catch((e: Error) => setError(e.message));
    }, 200);
    return () => clearTimeout(t);
  }, [lines, slotStart, slots, date]);

  const change = (id: string, delta: number) =>
    setBasket((b) => ({ ...b, [id]: Math.max(0, Math.min(50, (b[id] ?? 0) + delta)) }));

  async function askAssistant() {
    setAssistantBusy(true);
    setAssistantNote(null);
    setError(null);
    try {
      const r = await api<AssistantResult>("/assistant", { method: "POST", body: JSON.stringify({ date, message }) });
      setBasket(Object.fromEntries(r.quote.lines.map((l) => [l.itemId, l.qty])));
      await loadSlots(date);
      setSlotStart(r.slot.startUtc);
      setAssistantNote({
        ok: true,
        lines: [`Pickup at ${r.slot.label}, ${r.quote.lines.map((l) => `${l.qty} × ${l.name}`).join(", ")}. Check below and pay.`, ...r.warnings],
      });
    } catch (e) {
      const err = e as ApiError;
      setAssistantNote({ ok: false, lines: [err.message] });
    } finally {
      setAssistantBusy(false);
    }
  }

  async function placeOrder() {
    if (!slotStart || lines.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<CreateOrderResult>("/orders", { method: "POST", body: JSON.stringify({ slotStartUtc: slotStart, lines }) });
      if (r.mode === "demo") router.push(`/order/${r.orderId}`);
      else setPayment({ orderId: r.orderId, clientSecret: r.clientSecret });
    } catch (e) {
      const err = e as ApiError;
      setError(err.message);
      if (err.code.startsWith("slot_")) {
        setSlotStart(null);
        loadSlots(date);
      }
    } finally {
      setBusy(false);
    }
  }

  if (payment && quote && slot) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">Pay {euro(quote.totalCents)}</h1>
        <p className="text-stone-600">Pickup {slot.label}. Your place is held for 15 minutes.</p>
        <PaymentForm orderId={payment.orderId} clientSecret={payment.clientSecret} />
        <button className="btn-ghost" onClick={() => setPayment(null)}>Back</button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-2xl font-bold">Order ahead, skip the queue</h1>
        <p className="text-stone-600">Pick a 15-minute pickup slot, pay online, show your QR code at the counter.</p>
      </section>

      <section className="card space-y-3 border-orange-200 bg-orange-50">
        <h2 className="font-semibold">Just type your order ✨</h2>
        <textarea
          className="input min-h-20"
          maxLength={500}
          placeholder="e.g. 2 burgers and 2 colas around half past twelve"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        <div className="flex items-center gap-3">
          <button className="btn" disabled={!message.trim() || assistantBusy} onClick={askAssistant}>
            {assistantBusy ? "Thinking…" : "Fill my order"}
          </button>
          <span className="text-xs text-stone-500">for {days.find((d) => d.date === date)?.label}</span>
        </div>
        {assistantNote && (
          <ul className={`space-y-1 text-sm ${assistantNote.ok ? "text-stone-700" : "text-red-700"}`}>
            {assistantNote.lines.map((l) => <li key={l}>{l}</li>)}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold">1. Pickup day and time</h2>
        <div className="flex flex-wrap gap-2">
          {days.map((d) => (
            <button
              key={d.date}
              className={d.date === date ? "btn" : "btn-ghost"}
              onClick={() => {
                setDate(d.date);
                setSlotStart(null);
              }}
            >
              {d.label}
            </button>
          ))}
        </div>
        {slots === null ? (
          <p className="text-stone-500">Loading slots…</p>
        ) : slots.length === 0 ? (
          <p className="text-stone-500">Closed on this day.</p>
        ) : (
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
            {slots.map((s) => (
              <button
                key={s.startUtc}
                disabled={s.status !== "open"}
                onClick={() => setSlotStart(s.startUtc)}
                title={s.status === "open" ? `${s.remaining} places left` : s.status}
                className={`rounded-lg border px-2 py-2 text-sm ${
                  s.startUtc === slotStart
                    ? "border-orange-600 bg-orange-600 text-white"
                    : s.status === "open"
                      ? "border-stone-300 bg-white hover:border-orange-500"
                      : "cursor-not-allowed border-stone-200 bg-stone-100 text-stone-400 line-through"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold">2. Food</h2>
        {CATEGORIES.map((c) => (
          <div key={c.key} className="card">
            <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">{c.title}</h3>
            <ul className="divide-y divide-stone-100">
              {menu.filter((m) => m.category === c.key).map((m) => (
                <li key={m.id} className="flex items-center justify-between py-2">
                  <span>
                    {m.name} <span className="text-stone-500">{euro(m.priceCents)}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <button className="btn-ghost h-8 w-8 p-0" aria-label={`Remove ${m.name}`} onClick={() => change(m.id, -1)} disabled={!basket[m.id]}>−</button>
                    <span className="w-6 text-center tabular-nums">{basket[m.id] ?? 0}</span>
                    <button className="btn-ghost h-8 w-8 p-0" aria-label={`Add ${m.name}`} onClick={() => change(m.id, 1)}>+</button>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      <section className="card space-y-2">
        <h2 className="font-semibold">3. Check and pay</h2>
        {quote ? (
          <>
            <ul className="text-sm">
              {quote.lines.map((l) => (
                <li key={l.itemId} className="flex justify-between">
                  <span>{l.qty} × {l.name}</span>
                  <span className="tabular-nums">{euro(l.lineCents)}</span>
                </li>
              ))}
            </ul>
            {quote.discountCents > 0 && (
              <p className="flex justify-between text-sm text-green-700">
                <span>{dealLabel(quote.appliedDeal)}</span>
                <span className="tabular-nums">−{euro(quote.discountCents)}</span>
              </p>
            )}
            <p className="flex justify-between border-t border-stone-200 pt-2 font-semibold">
              <span>Total</span>
              <span className="tabular-nums">{euro(quote.totalCents)}</span>
            </p>
            <p className="text-xs text-stone-500">
              incl. VAT {quote.vat.map((v) => `${v.rate} %: ${euro(v.vatCents)}`).join(" · ")}
            </p>
          </>
        ) : (
          <p className="text-sm text-stone-500">Add something from the menu.</p>
        )}
        {error && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
        <button className="btn w-full" disabled={!slotStart || lines.length === 0 || busy} onClick={placeOrder}>
          {busy ? "Reserving your slot…" : !slotStart ? "Pick a pickup time" : `Order for ${slot?.label}${quote ? ` · ${euro(quote.totalCents)}` : ""}`}
        </button>
      </section>
    </div>
  );
}
