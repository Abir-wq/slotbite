"""
SlotBite daily report: orders, revenue, best sellers, slot load and stock.

Reads the Supabase database through its REST API (standard library only,
no pip install needed) and writes a Markdown report plus a CSV of the
orders into the `reports/` folder.

Usage (from the repository root):

    # Windows PowerShell
    $env:SUPABASE_URL="https://xxxx.supabase.co"
    $env:SUPABASE_SERVICE_ROLE_KEY="eyJ..."
    python scripts/report/daily_report.py --date 2026-12-07

    # macOS / Linux
    SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... python3 scripts/report/daily_report.py

Without --date the report is for today (Berlin time).
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import sys
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Europe/Berlin")
# Orders that were paid count as revenue; picked-up orders were paid too.
PAID = {"paid", "picked_up"}


@dataclass
class Report:
    day: date
    orders_total: int = 0
    orders_paid: int = 0
    orders_picked_up: int = 0
    orders_cancelled: int = 0
    orders_pending: int = 0
    revenue_cents: int = 0
    average_order_cents: int = 0
    items_sold: list[tuple[str, int]] = field(default_factory=list)
    busiest_slots: list[tuple[str, int]] = field(default_factory=list)
    no_shows: int = 0
    low_stock: list[dict] = field(default_factory=list)


def day_bounds_utc(day: date) -> tuple[datetime, datetime]:
    """Start and end of a Berlin calendar day, in UTC (handles daylight saving time)."""
    start = datetime.combine(day, time.min, tzinfo=TZ)
    end = datetime.combine(day + timedelta(days=1), time.min, tzinfo=TZ)
    return start.astimezone(timezone.utc), end.astimezone(timezone.utc)


def parse_ts(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def build_report(day: date, orders: list[dict], order_items: list[dict], menu: list[dict], stock: list[dict], now: datetime) -> Report:
    """Pure function: all numbers of the report from plain rows. Easy to test."""
    names = {m["id"]: m["name"] for m in menu}
    r = Report(day=day, orders_total=len(orders))

    status = Counter(o["status"] for o in orders)
    r.orders_picked_up = status["picked_up"]
    r.orders_paid = status["paid"] + status["picked_up"]
    r.orders_cancelled = status["cancelled"]
    r.orders_pending = status["pending_payment"]

    paid_orders = [o for o in orders if o["status"] in PAID]
    r.revenue_cents = sum(o["total_cents"] for o in paid_orders)
    r.average_order_cents = round(r.revenue_cents / len(paid_orders)) if paid_orders else 0

    paid_ids = {o["id"] for o in paid_orders}
    sold: Counter[str] = Counter()
    for line in order_items:
        if line["order_id"] in paid_ids:
            sold[names.get(line["item_id"], line["item_id"])] += line["qty"]
    r.items_sold = sold.most_common()

    per_slot: Counter[str] = Counter()
    for o in paid_orders:
        per_slot[parse_ts(o["slot_start"]).astimezone(TZ).strftime("%H:%M")] += 1
    r.busiest_slots = sorted(per_slot.items(), key=lambda kv: (-kv[1], kv[0]))[:5]

    # Paid but never collected, and the slot is already over (15 min + 30 min grace).
    r.no_shows = sum(
        1 for o in orders if o["status"] == "paid" and parse_ts(o["slot_start"]) + timedelta(minutes=45) < now
    )

    r.low_stock = sorted(
        (s for s in stock if s["qty"] < s["min_qty"]),
        key=lambda s: s["qty"] / s["min_qty"] if s["min_qty"] else 0,
    )
    return r


def euro(cents: int) -> str:
    return f"{cents / 100:,.2f} €".replace(",", "X").replace(".", ",").replace("X", ".")


def fmt_qty(qty: int, unit: str) -> str:
    return f"{qty / 1000:g} kg" if unit == "g" and abs(qty) >= 1000 else f"{qty} {unit}"


def to_markdown(r: Report) -> str:
    lines = [
        f"# SlotBite daily report – {r.day.strftime('%A, %d %B %Y')}",
        "",
        "## Orders",
        "",
        "| | |",
        "|---|---:|",
        f"| Orders placed | {r.orders_total} |",
        f"| Paid | {r.orders_paid} |",
        f"| Picked up | {r.orders_picked_up} |",
        f"| Paid, not picked up (slot over) | {r.no_shows} |",
        f"| Cancelled / payment failed | {r.orders_cancelled} |",
        f"| Still waiting for payment | {r.orders_pending} |",
        f"| **Revenue (gross)** | **{euro(r.revenue_cents)}** |",
        f"| Average order | {euro(r.average_order_cents)} |",
        "",
        "## Best sellers",
        "",
    ]
    lines += [f"{i}. {name} – {qty}" for i, (name, qty) in enumerate(r.items_sold, 1)] or ["No paid orders."]
    lines += ["", "## Busiest pickup slots", ""]
    lines += [f"- {slot}: {n} orders" for slot, n in r.busiest_slots] or ["- none"]
    lines += ["", "## Stock to reorder", ""]
    if r.low_stock:
        lines += ["| Item | In stock | Minimum |", "|---|---:|---:|"]
        lines += [f"| {s['name']} | {fmt_qty(s['qty'], s['unit'])} | {fmt_qty(s['min_qty'], s['unit'])} |" for s in r.low_stock]
    else:
        lines.append("Everything is above its minimum.")
    return "\n".join(lines) + "\n"


# ---------- Supabase access ----------

class Supabase:
    def __init__(self, url: str, key: str):
        self.base = url.rstrip("/") + "/rest/v1"
        self.headers = {"apikey": key, "Authorization": f"Bearer {key}", "Accept": "application/json"}

    def select(self, table: str, params: dict[str, str]) -> list[dict]:
        query = urllib.parse.urlencode(params, safe=",.():*")
        req = urllib.request.Request(f"{self.base}/{table}?{query}", headers=self.headers)
        with urllib.request.urlopen(req, timeout=30) as res:
            return json.loads(res.read().decode("utf-8"))


def fetch_day(db: Supabase, day: date) -> tuple[list[dict], list[dict], list[dict], list[dict]]:
    start, end = day_bounds_utc(day)
    orders = db.select("orders", {
        "select": "id,slot_start,status,total_cents,created_at",
        "and": f"(slot_start.gte.{start.isoformat()},slot_start.lt.{end.isoformat()})",
        "order": "slot_start",
    })
    items: list[dict] = []
    ids = [o["id"] for o in orders]
    for i in range(0, len(ids), 100):  # keep URLs short
        items += db.select("order_items", {"select": "order_id,item_id,qty,unit_cents", "order_id": f"in.({','.join(ids[i:i + 100])})"})
    menu = db.select("menu_items", {"select": "id,name"})
    stock = db.select("stock_items", {"select": "id,name,unit,qty,min_qty", "order": "name"})
    return orders, items, menu, stock


def write_outputs(r: Report, orders: list[dict], out_dir: Path) -> tuple[Path, Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    md = out_dir / f"report_{r.day.isoformat()}.md"
    md.write_text(to_markdown(r), encoding="utf-8")
    csv_path = out_dir / f"orders_{r.day.isoformat()}.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["order_id", "pickup_local", "status", "total_eur"])
        for o in orders:
            w.writerow([o["id"], parse_ts(o["slot_start"]).astimezone(TZ).strftime("%Y-%m-%d %H:%M"), o["status"], f"{o['total_cents'] / 100:.2f}"])
    return md, csv_path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="SlotBite daily orders and stock report")
    parser.add_argument("--date", help="YYYY-MM-DD (Berlin). Default: today.")
    parser.add_argument("--out", default="reports", help="Output folder. Default: reports/")
    args = parser.parse_args(argv)

    url, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    if not url or not key:
        print("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first (see the top of this file).", file=sys.stderr)
        return 2
    day = date.fromisoformat(args.date) if args.date else datetime.now(TZ).date()

    orders, items, menu, stock = fetch_day(Supabase(url, key), day)
    report = build_report(day, orders, items, menu, stock, now=datetime.now(timezone.utc))
    md, csv_path = write_outputs(report, orders, Path(args.out))
    print(to_markdown(report))
    print(f"Saved {md} and {csv_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
