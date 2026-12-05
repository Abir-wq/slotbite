import type { MenuItem, RestaurantConfig } from "@slotbite/core";

/** Demo restaurant. In a real app these would come from the database. */
export const restaurantConfig: RestaurantConfig = {
  timezone: "Europe/Berlin",
  slotMinutes: 15,
  capacityPerSlot: 8,
  cutoffMinutes: 20,
  openingHours: {
    1: [{ open: "11:00", close: "22:00" }],
    2: [{ open: "11:00", close: "22:00" }],
    3: [{ open: "11:00", close: "22:00" }],
    4: [{ open: "11:00", close: "22:00" }],
    5: [{ open: "11:00", close: "23:00" }],
    6: [{ open: "12:00", close: "15:00" }, { open: "17:00", close: "23:00" }],
    7: [],
  },
};

export const menu: Record<string, MenuItem> = {
  burger: { id: "burger", name: "Crispy Chicken Burger", priceCents: 890, vatRate: 7, category: "main" },
  wrap: { id: "wrap", name: "Chicken Wrap", priceCents: 790, vatRate: 7, category: "main" },
  wings: { id: "wings", name: "Hot Wings (6)", priceCents: 750, vatRate: 7, category: "main" },
  fries: { id: "fries", name: "Fries", priceCents: 350, vatRate: 7, category: "side" },
  slaw: { id: "slaw", name: "Coleslaw", priceCents: 290, vatRate: 7, category: "side" },
  cola: { id: "cola", name: "Cola 0.33l", priceCents: 290, vatRate: 19, category: "drink" },
  water: { id: "water", name: "Still Water 0.5l", priceCents: 250, vatRate: 19, category: "drink" },
};
