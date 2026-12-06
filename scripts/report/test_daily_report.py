"""Run with:  python -m unittest discover scripts/report"""

import tempfile
import unittest
from datetime import date, datetime, timezone
from pathlib import Path

from daily_report import build_report, day_bounds_utc, to_markdown, write_outputs, euro

MENU = [{"id": "burger", "name": "Crispy Chicken Burger"}, {"id": "cola", "name": "Cola 0.33l"}, {"id": "fries", "name": "Fries"}]
ORDERS = [
    {"id": "o1", "slot_start": "2026-12-07T11:30:00+00:00", "status": "picked_up", "total_cents": 2182, "created_at": "2026-12-07T09:00:00+00:00"},
    {"id": "o2", "slot_start": "2026-12-07T11:30:00+00:00", "status": "paid", "total_cents": 890, "created_at": "2026-12-07T09:05:00+00:00"},
    {"id": "o3", "slot_start": "2026-12-07T18:00:00+00:00", "status": "cancelled", "total_cents": 350, "created_at": "2026-12-07T10:00:00+00:00"},
    {"id": "o4", "slot_start": "2026-12-07T18:15:00+00:00", "status": "pending_payment", "total_cents": 290, "created_at": "2026-12-07T17:50:00+00:00"},
]
ITEMS = [
    {"order_id": "o1", "item_id": "burger", "qty": 2, "unit_cents": 890},
    {"order_id": "o1", "item_id": "cola", "qty": 2, "unit_cents": 290},
    {"order_id": "o2", "item_id": "burger", "qty": 1, "unit_cents": 890},
    {"order_id": "o3", "item_id": "fries", "qty": 1, "unit_cents": 350},  # cancelled: not sold
]
STOCK = [
    {"id": "bun", "name": "Burger buns", "unit": "pcs", "qty": 5, "min_qty": 20},
    {"id": "potato", "name": "Fries (frozen)", "unit": "g", "qty": 4000, "min_qty": 5000},
    {"id": "cola", "name": "Cola 0.33l", "unit": "pcs", "qty": 48, "min_qty": 24},
]
NOW = datetime(2026, 12, 7, 20, 0, tzinfo=timezone.utc)


class BuildReport(unittest.TestCase):
    def setUp(self):
        self.r = build_report(date(2026, 12, 7), ORDERS, ITEMS, MENU, STOCK, NOW)

    def test_counts_orders_by_status(self):
        self.assertEqual((self.r.orders_total, self.r.orders_paid, self.r.orders_picked_up, self.r.orders_cancelled, self.r.orders_pending), (4, 2, 1, 1, 1))

    def test_revenue_only_counts_paid_orders(self):
        self.assertEqual(self.r.revenue_cents, 2182 + 890)
        self.assertEqual(self.r.average_order_cents, 1536)

    def test_best_sellers_ignore_cancelled_orders(self):
        self.assertEqual(self.r.items_sold, [("Crispy Chicken Burger", 3), ("Cola 0.33l", 2)])

    def test_busiest_slot_is_in_berlin_time(self):
        self.assertEqual(self.r.busiest_slots, [("12:30", 2)])

    def test_paid_but_not_collected_after_the_slot_is_a_no_show(self):
        self.assertEqual(self.r.no_shows, 1)

    def test_low_stock_emptiest_first(self):
        self.assertEqual([s["id"] for s in self.r.low_stock], ["bun", "potato"])

    def test_empty_day(self):
        r = build_report(date(2026, 12, 8), [], [], MENU, [], NOW)
        self.assertEqual((r.revenue_cents, r.average_order_cents, r.items_sold), (0, 0, []))
        self.assertIn("No paid orders.", to_markdown(r))


class Helpers(unittest.TestCase):
    def test_day_bounds_follow_daylight_saving(self):
        start, end = day_bounds_utc(date(2026, 3, 29))  # clocks go forward: 23-hour day
        self.assertEqual(start.isoformat(), "2026-03-28T23:00:00+00:00")
        self.assertEqual(end.isoformat(), "2026-03-29T22:00:00+00:00")

    def test_euro_uses_german_format(self):
        self.assertEqual(euro(123456), "1.234,56 €")

    def test_writes_markdown_and_csv(self):
        r = build_report(date(2026, 12, 7), ORDERS, ITEMS, MENU, STOCK, NOW)
        with tempfile.TemporaryDirectory() as d:
            md, csv_path = write_outputs(r, ORDERS, Path(d))
            self.assertIn("30,72 €", md.read_text(encoding="utf-8"))
            rows = csv_path.read_text(encoding="utf-8").splitlines()
            self.assertEqual(rows[1], "o1,2026-12-07 12:30,picked_up,21.82")


if __name__ == "__main__":
    unittest.main()
