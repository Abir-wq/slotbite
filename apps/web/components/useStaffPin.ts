"use client";

import { useEffect, useState } from "react";

const KEY = "slotbite-staff-pin";

/** The staff PIN is kept for this browser tab only (sessionStorage), never in the URL. */
export function useStaffPin() {
  const [pin, setPinState] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      setPinState(sessionStorage.getItem(KEY));
    } catch {
      // storage blocked: the PIN just has to be entered again
    }
    setReady(true);
  }, []);

  const setPin = (value: string | null) => {
    setPinState(value);
    try {
      if (value) sessionStorage.setItem(KEY, value);
      else sessionStorage.removeItem(KEY);
    } catch {
      // ignore
    }
  };

  return { pin, setPin, ready };
}
