"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { IScannerControls } from "@zxing/browser";
import { api, ApiError } from "@/lib/api";
import { useStaffPin } from "@/components/useStaffPin";

type Result = { kind: "ok" | "warn" | "error"; text: string };

const TEXT: Record<string, Result> = {
  ok: { kind: "ok", text: "✅ Paid order – hand it over." },
  already_checked_in: { kind: "warn", text: "⚠️ This order was already picked up." },
  not_paid: { kind: "error", text: "⛔ Not paid yet – do not hand it over." },
  not_found: { kind: "error", text: "⛔ Unknown code." },
};

export default function CheckInPage() {
  const { pin, ready } = useStaffPin();
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const busyRef = useRef(false);
  const lastRef = useRef<{ token: string; at: number } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [manual, setManual] = useState("");
  const [result, setResult] = useState<Result | null>(null);

  async function checkIn(token: string) {
    const clean = token.trim();
    if (!clean || !pin || busyRef.current) return;
    // The camera sees the same code many times per second: ignore repeats for 3 s.
    const last = lastRef.current;
    if (last && last.token === clean && Date.now() - last.at < 3000) return;
    lastRef.current = { token: clean, at: Date.now() };

    busyRef.current = true;
    try {
      const r = await api<{ result: string }>(`/checkin/${encodeURIComponent(clean)}`, { method: "POST" }, pin);
      setResult(TEXT[r.result] ?? { kind: "error", text: r.result });
    } catch (e) {
      // 404 / 409 answers carry { result } too, e.g. "not_paid".
      const err = e as ApiError;
      setResult(TEXT[err.code] ?? { kind: "error", text: err.message });
    } finally {
      busyRef.current = false;
    }
  }

  async function start() {
    setResult(null);
    const { BrowserQRCodeReader } = await import("@zxing/browser");
    const reader = new BrowserQRCodeReader();
    try {
      controlsRef.current = await reader.decodeFromVideoDevice(undefined, videoRef.current!, (res) => {
        if (res) checkIn(res.getText());
      });
      setScanning(true);
    } catch {
      setResult({ kind: "error", text: "Camera not available. Allow camera access, or type the code below." });
    }
  }

  function stop() {
    controlsRef.current?.stop();
    controlsRef.current = null;
    setScanning(false);
  }

  useEffect(() => () => controlsRef.current?.stop(), []);

  if (!ready) return null;
  if (!pin) return <p>Please <Link href="/staff" className="underline">log in</Link> first.</p>;

  const color = result?.kind === "ok" ? "bg-green-100 text-green-900" : result?.kind === "warn" ? "bg-amber-100 text-amber-900" : "bg-red-100 text-red-900";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Check-in</h1>
        <Link href="/staff" className="text-sm underline">Back</Link>
      </div>

      {result && <p className={`rounded-xl p-4 text-lg font-semibold ${color}`}>{result.text}</p>}

      <div className="card space-y-3">
        <video ref={videoRef} className={`w-full rounded-lg bg-black ${scanning ? "" : "hidden"}`} muted playsInline />
        {scanning ? (
          <button className="btn-ghost w-full" onClick={stop}>Stop camera</button>
        ) : (
          <button className="btn w-full" onClick={start}>Start camera</button>
        )}
      </div>

      <form
        className="card flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          lastRef.current = null;
          checkIn(manual);
        }}
      >
        <input className="input" placeholder="…or type the code" value={manual} onChange={(e) => setManual(e.target.value)} />
        <button className="btn" disabled={!manual.trim()}>Check</button>
      </form>
    </div>
  );
}
