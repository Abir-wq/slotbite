"use client";

import { useState } from "react";
import Link from "next/link";
import { api, type StockItem } from "@/lib/api";
import { useStaffPin } from "@/components/useStaffPin";

export default function StaffHome() {
  const { pin, setPin, ready } = useStaffPin();
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api<StockItem[]>("/stock", {}, input); // a cheap staff-only call to check the PIN
      setPin(input);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (!ready) return null;

  if (!pin) {
    return (
      <form onSubmit={login} className="card mx-auto max-w-xs space-y-3">
        <h1 className="text-xl font-bold">Staff login</h1>
        <input className="input" type="password" inputMode="numeric" placeholder="Staff PIN" value={input} onChange={(e) => setInput(e.target.value)} autoFocus />
        {error && <p className="text-sm text-red-700">{error}</p>}
        <button className="btn w-full" disabled={!input}>Log in</button>
      </form>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Staff</h1>
      <div className="grid gap-3 sm:grid-cols-2">
        <Link href="/staff/checkin" className="card hover:border-orange-500">
          <p className="text-lg font-semibold">📷 Check-in</p>
          <p className="text-sm text-stone-500">Scan the guest&apos;s QR code at pickup.</p>
        </Link>
        <Link href="/staff/stock" className="card hover:border-orange-500">
          <p className="text-lg font-semibold">📦 Stock & goods receipt</p>
          <p className="text-sm text-stone-500">See stock levels, book in a delivery with a photo of the delivery note.</p>
        </Link>
      </div>
      <button className="btn-ghost" onClick={() => setPin(null)}>Log out</button>
    </div>
  );
}
