import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "SlotBite – order ahead, skip the queue",
  description: "Pre-order food for a 15-minute pickup slot, pay online and pick up with a QR code.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-stone-50 text-stone-900 antialiased">
        <header className="border-b border-stone-200 bg-white">
          <nav className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
            <Link href="/" className="text-lg font-bold tracking-tight">
              Slot<span className="text-orange-600">Bite</span>
            </Link>
            <Link href="/staff" className="text-sm text-stone-500 hover:text-stone-900">
              Staff
            </Link>
          </nav>
        </header>
        <main className="mx-auto max-w-3xl px-4 py-6">{children}</main>
        <footer className="mx-auto max-w-3xl px-4 pb-8 text-xs text-stone-400">
          Demo project · Payments run in Stripe test mode, no real money is charged.
        </footer>
      </body>
    </html>
  );
}
