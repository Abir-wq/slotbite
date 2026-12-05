import { DateTime } from "luxon";

/** "HH:mm" in the restaurant's local time. */
export type TimeOfDay = `${number}:${number}`;

export interface OpeningWindow {
  open: TimeOfDay;
  close: TimeOfDay;
}

export interface RestaurantConfig {
  /** IANA time zone, e.g. "Europe/Berlin". All opening hours are local to it. */
  timezone: string;
  /** Length of one pickup slot in minutes. */
  slotMinutes: number;
  /** Maximum number of orders the kitchen can prepare per slot. */
  capacityPerSlot: number;
  /** A slot stops taking orders this many minutes before it starts. */
  cutoffMinutes: number;
  /** ISO weekday (1 = Monday … 7 = Sunday) -> opening windows. Empty array = closed. */
  openingHours: Record<number, OpeningWindow[]>;
}

export interface Slot {
  /** Slot start as an ISO string in UTC. This is what we store in the database. */
  startUtc: string;
  endUtc: string;
  /** Local start time for display, e.g. "12:15". */
  label: string;
}

export type SlotStatus =
  | { status: "open"; remaining: number }
  | { status: "full"; remaining: 0 }
  | { status: "closed"; remaining: number };

/**
 * All pickup slots for one local calendar date.
 * Times are built in the restaurant's time zone and then converted to UTC,
 * so daylight-saving changes are handled by the time-zone database, not by us.
 */
export function generateSlots(date: string, config: RestaurantConfig): Slot[] {
  const day = DateTime.fromISO(date, { zone: config.timezone });
  if (!day.isValid || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`Invalid date: ${date}`);
  }
  if (config.slotMinutes <= 0) throw new Error("slotMinutes must be positive");

  const windows = config.openingHours[day.weekday] ?? [];
  const slots: Slot[] = [];

  for (const w of windows) {
    const open = atLocalTime(date, w.open, config.timezone);
    const close = atLocalTime(date, w.close, config.timezone);
    if (close <= open) throw new Error(`Closing time must be after opening time on ${date}`);

    let start = open;
    // Only full slots: a slot must end at or before closing time.
    while (start.plus({ minutes: config.slotMinutes }) <= close) {
      const end = start.plus({ minutes: config.slotMinutes });
      slots.push({
        startUtc: start.toUTC().toISO()!,
        endUtc: end.toUTC().toISO()!,
        label: start.toFormat("HH:mm"),
      });
      start = end;
    }
  }
  return slots;
}

/** Whether a slot can still take an order, given how many orders it already has. */
export function slotStatus(slot: Slot, bookedOrders: number, now: Date, config: RestaurantConfig): SlotStatus {
  const remaining = Math.max(0, config.capacityPerSlot - bookedOrders);
  const cutoff = DateTime.fromISO(slot.startUtc).minus({ minutes: config.cutoffMinutes });
  if (DateTime.fromJSDate(now) >= cutoff) return { status: "closed", remaining };
  if (remaining === 0) return { status: "full", remaining: 0 };
  return { status: "open", remaining };
}

function atLocalTime(date: string, time: TimeOfDay, zone: string): DateTime {
  const dt = DateTime.fromISO(`${date}T${time}`, { zone });
  if (!dt.isValid) throw new Error(`Invalid time ${time} on ${date}`);
  return dt;
}
