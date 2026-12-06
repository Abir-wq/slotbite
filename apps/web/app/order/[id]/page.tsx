"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { api, euro, localTime, type OrderView } from "@/lib/api";

/** Order confirmation: waits until the payment is confirmed, then shows the pickup QR code. */
export default function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [order, setOrder] = useState<OrderView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [waitedTooLong, setWaitedTooLong] = useState(false);

  useEffect(() => {
    let stop = false;
    let tries = 0;
    async function poll() {
      try {
        const o = await api<OrderView>(`/orders/${id}`);
        if (stop) return;
        setOrder(o);
        if (o.status === "pending_payment") {
          tries += 1;
          if (tries > 30) setWaitedTooLong(true);
          setTimeout(poll, 2000);
        }
      } catch (e) {
        if (!stop) setError((e as Error).message);
      }
    }
    poll();
    return () => {
      stop = true;
    };
  }, [id]);

  if (error) return <p className="rounded-lg bg-red-50 p-3 text-red-700">{error}</p>;
  if (!order) return <p className="text-stone-500">Loading your order…</p>;

  if (order.status === "pending_payment") {
    return (
      <div className="card space-y-2 text-center">
        <p className="text-lg font-semibold">Waiting for the payment confirmation…</p>
        <p className="text-sm text-stone-500">This usually takes a few seconds.</p>
        {waitedTooLong && (
          <p className="text-sm text-stone-600">
            Still nothing? The payment may not have gone through. <Link href="/" className="underline">Start a new order</Link>.
          </p>
        )}
      </div>
    );
  }

  if (order.status === "cancelled") {
    return (
      <div className="card space-y-2 text-center">
        <p className="text-lg font-semibold">This order was cancelled</p>
        <p className="text-sm text-stone-500">The payment did not go through, so nothing was charged.</p>
        <Link href="/" className="btn">Order again</Link>
      </div>
    );
  }

  return (
    <div className="card mx-auto max-w-sm space-y-4 text-center">
      <p className="text-sm font-semibold uppercase tracking-wide text-green-700">
        {order.status === "picked_up" ? "Picked up – enjoy!" : "Paid – see you soon"}
      </p>
      <p className="text-xl font-bold">Pickup {localTime(order.slotStartUtc)}</p>
      {order.qrToken && (
        <div className="flex justify-center">
          <QRCodeSVG value={order.qrToken} size={220} marginSize={2} />
        </div>
      )}
      <p className="text-sm text-stone-600">Show this code at the counter. Total paid: {euro(order.totalCents)}</p>
      <p className="text-xs text-stone-400">Bookmark this page to find your code again.</p>
    </div>
  );
}
