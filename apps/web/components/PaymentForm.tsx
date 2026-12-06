"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { loadStripe } from "@stripe/stripe-js";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { STRIPE_KEY } from "@/lib/api";

const stripePromise = STRIPE_KEY ? loadStripe(STRIPE_KEY) : null;

export default function PaymentForm({ orderId, clientSecret }: { orderId: string; clientSecret: string }) {
  if (!stripePromise) {
    return (
      <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
        The API uses Stripe, but this website has no NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY. Add it and redeploy.
      </p>
    );
  }
  return (
    <Elements stripe={stripePromise} options={{ clientSecret, appearance: { theme: "stripe", variables: { colorPrimary: "#ea580c" } } }}>
      <CheckoutForm orderId={orderId} />
    </Elements>
  );
}

function CheckoutForm({ orderId }: { orderId: string }) {
  const stripe = useStripe();
  const elements = useElements();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pay(e: React.FormEvent) {
    e.preventDefault();
    if (!stripe || !elements) return;
    setBusy(true);
    setError(null);
    const { error: err } = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: `${window.location.origin}/order/${orderId}` },
      redirect: "if_required",
    });
    if (err) {
      setError(err.message ?? "Payment failed.");
      setBusy(false);
      return;
    }
    router.push(`/order/${orderId}`);
  }

  return (
    <form onSubmit={pay} className="card space-y-4">
      <div className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">
        <b>Test mode:</b> card <code>4242 4242 4242 4242</code>, any future date, any CVC. No real money is charged.
      </div>
      <PaymentElement />
      {error && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      <button className="btn w-full" disabled={!stripe || busy}>
        {busy ? "Paying…" : "Pay now"}
      </button>
    </form>
  );
}
