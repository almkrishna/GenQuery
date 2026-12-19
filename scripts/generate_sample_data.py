"""Regenerates the sample retail dataset in sample_data/.

The data is made up. A fixed seed keeps the files identical on every run.

    python scripts/generate_sample_data.py
"""

from __future__ import annotations

import csv
import random
from datetime import date, timedelta
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "sample_data"
SEED = 42
START, END = date(2025, 1, 1), date(2026, 11, 30)
CUSTOMERS, ORDER_LINES = 400, 6000

FIRST = ["Olivia", "Noah", "Amelia", "Liam", "Isla", "Jack", "Mia", "Henry", "Ava", "Leo", "Grace", "Oscar",
         "Chloe", "Arjun", "Priya", "Wei", "Mei", "Hamish", "Zara", "Ethan", "Ruby", "Lucas", "Sofia", "Kai"]
LAST = ["Smith", "Nguyen", "Williams", "Brown", "Wilson", "Taylor", "Patel", "Singh", "Chen", "Kelly", "Martin",
        "Thompson", "Walker", "Lee", "Harris", "Kumar", "Clarke", "Robinson", "Young", "Campbell", "Wright", "Li"]

# (city, state, share of customers)
CITIES = [("Sydney", "NSW", 26), ("Melbourne", "VIC", 24), ("Brisbane", "QLD", 14), ("Perth", "WA", 11),
          ("Adelaide", "SA", 8), ("Canberra", "ACT", 5), ("Newcastle", "NSW", 4), ("Gold Coast", "QLD", 4),
          ("Hobart", "TAS", 2), ("Darwin", "NT", 2)]
SEGMENTS = [("Consumer", 60), ("Small Business", 28), ("Enterprise", 12)]

# category -> (brands, [(product, unit cost, list price)])
CATALOG = {
    "Laptops": (["Vertex", "Northwind"], [("Ultrabook 13", 780, 1299), ("Ultrabook 15", 910, 1549),
                ("Workstation 16", 1450, 2399), ("Student Laptop 14", 420, 699), ("Gaming Laptop 17", 1380, 2199)]),
    "Monitors": (["Vertex", "Lumina"], [("24in Full HD Monitor", 110, 199), ("27in QHD Monitor", 210, 379),
                 ("32in 4K Monitor", 380, 649), ("34in Ultrawide Monitor", 460, 799)]),
    "Audio": (["Sonora", "Lumina"], [("Wireless Earbuds", 38, 89), ("Noise Cancelling Headphones", 140, 299),
              ("Bluetooth Speaker", 45, 99), ("USB Microphone", 60, 139), ("Soundbar", 120, 249)]),
    "Accessories": (["Northwind", "Kettle & Co"], [("Mechanical Keyboard", 55, 129), ("Wireless Mouse", 18, 49),
                    ("USB-C Dock", 85, 179), ("Laptop Stand", 22, 59), ("Webcam 1080p", 40, 99),
                    ("Laptop Sleeve", 12, 35), ("USB-C Cable 2m", 4, 15)]),
    "Smart Home": (["Lumina", "Kettle & Co"], [("Smart Bulb 4-Pack", 24, 59), ("Smart Plug", 9, 25),
                   ("Video Doorbell", 95, 199), ("Robot Vacuum", 260, 499), ("Smart Thermostat", 130, 259)]),
    "Tablets": (["Vertex", "Northwind"], [("Tablet 10in", 230, 399), ("Tablet 12in Pro", 520, 899),
                ("E-Reader", 85, 159), ("Drawing Tablet", 150, 289)]),
}
# relative demand per category
DEMAND = {"Laptops": 14, "Monitors": 12, "Audio": 22, "Accessories": 30, "Smart Home": 14, "Tablets": 8}
CHANNELS = [("Online", 55), ("Store", 30), ("Marketplace", 15)]
STATUSES = [("Delivered", 86), ("Shipped", 6), ("Returned", 5), ("Cancelled", 3)]
PAYMENTS = [("Card", 58), ("PayPal", 18), ("Buy Now Pay Later", 14), ("Bank Transfer", 10)]
# busier months: mid-year sales in June, Black Friday in November, Christmas in December
SEASON = {1: 0.85, 2: 0.8, 3: 0.9, 4: 0.95, 5: 1.0, 6: 1.25, 7: 1.0, 8: 0.95, 9: 1.0, 10: 1.05, 11: 1.5, 12: 1.6}


def pick(rng: random.Random, weighted: list[tuple]) -> tuple:
    return rng.choices(weighted, weights=[item[-1] for item in weighted])[0]


def write(name: str, header: list[str], rows: list[list]) -> None:
    with (OUT / name).open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(header)
        writer.writerows(rows)
    print(f"  {name}: {len(rows):,} rows")


def main() -> None:
    rng = random.Random(SEED)
    OUT.mkdir(exist_ok=True)
    days = (END - START).days

    customers = []
    for number in range(1, CUSTOMERS + 1):
        city, state, _ = pick(rng, CITIES)
        segment = pick(rng, SEGMENTS)[0]
        signup = START - timedelta(days=rng.randint(0, 900)) if rng.random() < 0.55 else START + timedelta(days=rng.randint(0, days - 30))
        customers.append([f"C{number:04d}", f"{rng.choice(FIRST)} {rng.choice(LAST)}", segment, city, state, signup.isoformat()])

    products = []
    for category, (brands, items) in CATALOG.items():
        for name, cost, price in items:
            products.append([f"P{len(products) + 1:03d}", name, category, rng.choice(brands), cost, price])
    write("products.csv", ["product_id", "product_name", "category", "brand", "unit_cost", "list_price"], products)

    by_category: dict[str, list[list]] = {}
    for product in products:
        by_category.setdefault(product[2], []).append(product)
    categories = [(name, weight) for name, weight in DEMAND.items()]

    # Pick order dates so that volume grows over time and follows the seasonal pattern.
    all_days = [START + timedelta(days=offset) for offset in range(days + 1)]
    weights = [SEASON[day.month] * (1 + 0.45 * index / days) * (1.15 if day.weekday() >= 5 else 1.0)
               for index, day in enumerate(all_days)]
    order_days = sorted(rng.choices(all_days, weights=weights, k=ORDER_LINES))

    # Enterprise and small-business customers order more often and in larger quantities.
    activity = {"Consumer": 1.0, "Small Business": 2.2, "Enterprise": 4.0}
    customer_weights = [activity[customer[2]] * rng.uniform(0.4, 1.6) for customer in customers]

    orders = []
    for number, day in enumerate(order_days, start=1):
        customer = rng.choices(customers, weights=customer_weights)[0]
        if date.fromisoformat(customer[5]) > day:
            customer[5] = day.isoformat()  # nobody orders before signing up
        product = rng.choice(by_category[pick(rng, categories)[0]])
        bulk = {"Consumer": 1, "Small Business": 3, "Enterprise": 8}[customer[2]]
        quantity = 1 if product[5] > 600 and bulk == 1 else rng.randint(1, max(2, bulk))
        discount = rng.choices([0, 5, 10, 15, 20], weights=[52, 18, 15, 9, 6])[0]
        if day.month in (6, 11) and rng.random() < 0.5:
            discount = max(discount, rng.choice([10, 15, 20, 25]))
        orders.append([
            f"O{number:05d}", day.isoformat(), customer[0], product[0], quantity, product[5], discount,
            pick(rng, CHANNELS)[0], pick(rng, STATUSES)[0], pick(rng, PAYMENTS)[0],
        ])
    write("orders.csv", ["order_id", "order_date", "customer_id", "product_id", "quantity", "unit_price",
                         "discount_pct", "channel", "status", "payment_method"], orders)
    # Written last because creating the orders can move a signup date earlier.
    write("customers.csv", ["customer_id", "customer_name", "segment", "city", "state", "signup_date"], customers)


if __name__ == "__main__":
    main()
