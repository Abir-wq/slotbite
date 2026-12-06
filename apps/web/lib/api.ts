/** Address of the SlotBite API (Cloudflare Worker). Set NEXT_PUBLIC_API_URL in .env.local / Vercel. */
export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8787").replace(/\/$/, "");
export const STRIPE_KEY = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "";
export const TIMEZONE = "Europe/Berlin";

export interface MenuItem {
  id: string;
  name: string;
  priceCents: number;
  vatRate: number;
  category: "main" | "side" | "drink";
}

export interface SlotInfo {
  startUtc: string;
  endUtc: string;
  label: string;
  status: "open" | "full" | "closed";
  remaining: number;
}

export interface Quote {
  lines: { itemId: string; name: string; qty: number; unitCents: number; lineCents: number; vatRate: number }[];
  subtotalCents: number;
  discountCents: number;
  appliedDeal: "lunch" | "combo" | null;
  totalCents: number;
  vat: { rate: number; grossCents: number; vatCents: number }[];
}

export interface OrderLine {
  itemId: string;
  qty: number;
}

export type CreateOrderResult =
  | { orderId: string; mode: "demo"; qrToken: string; quote: Quote }
  | { orderId: string; mode: "stripe"; clientSecret: string; quote: Quote };

export interface OrderView {
  id: string;
  status: "pending_payment" | "paid" | "picked_up" | "cancelled";
  slotStartUtc: string;
  totalCents: number;
  qrToken: string | null;
}

export interface AssistantResult {
  slot: { startUtc: string; endUtc: string; label: string };
  quote: Quote;
  warnings: string[];
}

export interface StockItem {
  id: string;
  name: string;
  unit: "pcs" | "g" | "ml";
  qty: number;
  minQty: number;
  low: boolean;
}

export interface ReceiptView {
  id: string;
  supplier: string;
  createdAt: string;
  photoUrl: string | null;
  lines: { stockItemId: string; qty: number }[];
}

/** Error with the API's own message, so pages can show something readable. */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

const MESSAGES: Record<string, string> = {
  slot_full: "This slot just filled up. Please pick another one.",
  slot_closed: "This slot no longer takes orders. Please pick a later one.",
  unknown_slot: "That pickup time does not exist. Please pick a slot again.",
  payment_unavailable: "Payments are not available right now. Please try again in a minute.",
  assistant_not_configured: "The AI assistant is switched off on this server. Please use the menu below.",
  assistant_unavailable: "The AI assistant is not reachable right now. Please use the menu below.",
  wrong_pin: "Wrong staff PIN.",
  staff_not_configured: "Staff access is not set up on the server (STAFF_PIN).",
};

export async function api<T>(path: string, init: RequestInit = {}, staffPin?: string): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && typeof init.body === "string") headers.set("content-type", "application/json");
  if (staffPin) headers.set("x-staff-pin", staffPin);

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...init, headers, cache: "no-store" });
  } catch {
    throw new ApiError(0, "network", `Cannot reach the API at ${API_URL}. Is it running?`);
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string; result?: string; message?: string };
  if (!res.ok) {
    const code = body.error ?? body.result ?? "error";
    throw new ApiError(res.status, code, body.message ?? MESSAGES[code] ?? `Something went wrong (${code}).`);
  }
  return body as T;
}

export const euro = (cents: number) =>
  new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(cents / 100);

/** Today and the next days as YYYY-MM-DD in the restaurant's time zone. */
export function nextDays(count: number, from = new Date()): { date: string; label: string }[] {
  const out: { date: string; label: string }[] = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(from.getTime() + i * 86_400_000);
    const date = d.toLocaleDateString("sv-SE", { timeZone: TIMEZONE });
    const label =
      i === 0 ? "Today" : i === 1 ? "Tomorrow" : d.toLocaleDateString("en-GB", { timeZone: TIMEZONE, weekday: "short", day: "numeric", month: "short" });
    out.push({ date, label });
  }
  return out;
}

export const localTime = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { timeZone: TIMEZONE, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export const dealLabel = (deal: Quote["appliedDeal"]) =>
  deal === "lunch" ? "Lunch deal: 10 % off mains" : deal === "combo" ? "Combo deal: €1.50 off per main + side + drink" : null;
