"""Writes a test file and its answer key into test_data/.

    python scripts/generate_test_data.py

employees.csv is a made-up staff list with text, number, date, true/false and
empty cells. questions.md lists questions to ask in GenQuery together with the
correct answers, worked out here from the same rows, so you can check what the
AI model replies. A fixed seed keeps both files identical on every run.
"""

from __future__ import annotations

import csv
import random
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "test_data"
SEED = 7
EMPLOYEES = 500
START, END = date(2018, 1, 1), date(2026, 11, 30)
REVIEW_CUTOFF = date(2026, 7, 1)  # people hired from this day on have no rating yet

FIRST = ["Olivia", "Noah", "Amelia", "Liam", "Isla", "Jack", "Mia", "Henry", "Ava", "Leo", "Grace", "Oscar",
         "Chloe", "Arjun", "Priya", "Wei", "Mei", "Hamish", "Zara", "Ethan", "Ruby", "Lucas", "Sofia", "Kai",
         "Aroha", "Tane", "Hui Min", "Daniel", "Fatima", "Tom"]
LAST = ["Smith", "Nguyen", "Williams", "Brown", "Wilson", "Taylor", "Patel", "Singh", "Chen", "Kelly", "Martin",
        "Thompson", "Walker", "Lee", "Harris", "Kumar", "Clarke", "Robinson", "Young", "Campbell", "Wright", "Li",
        "Tan", "Ngata", "O'Brien", "Rossi"]

# department -> (share of staff, chance of working remotely, [(job title, lowest salary, highest salary, share)])
DEPARTMENTS = {
    "Engineering": (30, 0.55, [("Software Engineer", 105_000, 150_000, 50), ("Senior Software Engineer", 150_000, 195_000, 30),
                               ("QA Analyst", 90_000, 120_000, 12), ("Engineering Manager", 185_000, 240_000, 8)]),
    "Sales": (22, 0.25, [("Sales Representative", 65_000, 90_000, 55), ("Account Executive", 90_000, 130_000, 35),
                         ("Sales Manager", 130_000, 170_000, 10)]),
    "Customer Support": (16, 0.35, [("Support Agent", 55_000, 72_000, 75), ("Support Team Lead", 78_000, 98_000, 25)]),
    "Marketing": (12, 0.30, [("Marketing Coordinator", 62_000, 82_000, 55), ("Content Designer", 75_000, 100_000, 30),
                             ("Marketing Manager", 115_000, 150_000, 15)]),
    "Finance": (8, 0.15, [("Accountant", 78_000, 105_000, 65), ("Financial Analyst", 95_000, 128_000, 25),
                          ("Finance Manager", 135_000, 172_000, 10)]),
    "Operations": (7, 0.10, [("Operations Coordinator", 60_000, 80_000, 70), ("Operations Manager", 105_000, 140_000, 30)]),
    "People": (5, 0.20, [("People Partner", 80_000, 108_000, 70), ("Recruiter", 70_000, 95_000, 30)]),
}
OFFICES = [("Sydney", 30), ("Melbourne", 26), ("Brisbane", 14), ("Perth", 10), ("Auckland", 12), ("Singapore", 8)]
STATUSES = [("Active", 88), ("On Leave", 4), ("Left", 8)]
RATINGS, RATING_WEIGHTS = [1, 2, 3, 4, 5], [3, 10, 37, 35, 15]
HEADER = ["employee_id", "full_name", "department", "job_title", "office", "hire_date", "annual_salary",
          "performance_rating", "is_remote", "status"]


def pick(rng: random.Random, weighted: list[tuple]) -> tuple:
    return rng.choices(weighted, weights=[item[-1] for item in weighted])[0]


def build_rows() -> list[dict]:
    rng = random.Random(SEED)
    days = (END - START).days
    departments = [(name, spec[0]) for name, spec in DEPARTMENTS.items()]
    rows = []
    for number in range(1, EMPLOYEES + 1):
        department = pick(rng, departments)[0]
        _, remote_chance, jobs = DEPARTMENTS[department]
        title, low, high, _ = pick(rng, jobs)
        # Hiring grows over the years, so later dates are more likely.
        hired = START + timedelta(days=int(days * rng.random() ** 0.7))
        rated = hired < REVIEW_CUTOFF and rng.random() > 0.03
        rows.append({
            "employee_id": f"E{number:04d}",
            "full_name": f"{rng.choice(FIRST)} {rng.choice(LAST)}",
            "department": department,
            "job_title": title,
            "office": pick(rng, OFFICES)[0],
            "hire_date": hired.isoformat(),
            "annual_salary": rng.randrange(low, high + 1, 250),
            "performance_rating": rng.choices(RATINGS, weights=RATING_WEIGHTS)[0] if rated else "",
            "is_remote": "true" if rng.random() < remote_chance else "false",
            "status": pick(rng, STATUSES)[0],
        })
    return rows


def table(header: list[str], lines: list[list]) -> str:
    out = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    out += ["| " + " | ".join(str(cell) for cell in line) + " |" for line in lines]
    return "\n".join(out)


def money(value: float) -> str:
    return f"{value:,.0f}"


def answer_key(rows: list[dict]) -> str:
    """The questions and their correct answers, worked out from the rows."""
    salaries = defaultdict(list)
    for row in rows:
        salaries[row["department"]].append(row["annual_salary"])
    by_department = sorted(((sum(v) / len(v), name, len(v)) for name, v in salaries.items()), reverse=True)

    ranked = sorted(rows, key=lambda row: (-row["annual_salary"], row["employee_id"]))
    if ranked[4]["annual_salary"] == ranked[5]["annual_salary"]:
        raise SystemExit("The fifth and sixth salaries are equal, so 'top five' has no single answer. Change SEED.")

    remote = sum(row["is_remote"] == "true" for row in rows)
    unrated = sum(row["performance_rating"] == "" for row in rows)

    ratings = defaultdict(list)
    for row in rows:
        if row["performance_rating"] != "":
            ratings[row["office"]].append(row["performance_rating"])
    by_office = sorted(((sum(v) / len(v), name, len(v)) for name, v in ratings.items()), reverse=True)

    per_year: dict[str, int] = defaultdict(int)
    engineering_per_year: dict[str, int] = defaultdict(int)
    for row in rows:
        year = row["hire_date"][:4]
        per_year[year] += 1
        if row["department"] == "Engineering":
            engineering_per_year[year] += 1

    active_cost = defaultdict(int)
    for row in rows:
        if row["status"] == "Active":
            active_cost[row["department"]] += row["annual_salary"]

    top_department = by_department[0]
    sections = [
        ("How many employees are in the file?", f"**{len(rows)}**"),
        ("Which department has the highest average salary?",
         f"**{top_department[1]}**, at {money(top_department[0])} on average.\n\n"
         + table(["department", "employees", "average salary"],
                 [[name, count, money(average)] for average, name, count in by_department])),
        ("How many employees were hired in 2024?", f"**{per_year['2024']}**"),
        ("Who are the five highest-paid employees?",
         table(["employee_id", "full_name", "job_title", "annual_salary"],
               [[row["employee_id"], row["full_name"], row["job_title"], money(row["annual_salary"])] for row in ranked[:5]])),
        ("What percentage of employees work remotely?",
         f"**{100 * remote / len(rows):.1f}%** ({remote} of {len(rows)})"),
        ("How many employees have no performance rating?",
         f"**{unrated}**. The cells are empty, not zero: everyone hired from {REVIEW_CUTOFF.isoformat()} on, and a few others."),
        ("What is the average performance rating in each office?",
         "Empty ratings are left out of the average.\n\n"
         + table(["office", "rated employees", "average rating"],
                 [[name, count, f"{average:.2f}"] for average, name, count in by_office])),
        ("How many people were hired each year?",
         "A good one for the Chart tab.\n\n"
         + table(["year", "hires"], [[year, per_year[year]] for year in sorted(per_year)])),
        ("Show that for the Engineering department only",
         "Ask this straight after the previous question, in the same chat. It checks that a follow-up keeps its context.\n\n"
         + table(["year", "hires"], [[year, engineering_per_year[year]] for year in sorted(engineering_per_year)])),
        ("What is the total salary cost per department, counting only active employees?",
         table(["department", "total salary of active employees"],
               [[name, money(total)] for name, total in sorted(active_cost.items(), key=lambda item: -item[1])])),
    ]

    lines = [
        "# Test questions for employees.csv",
        "",
        "Add `employees.csv` in the Files panel, then ask these questions one at a time and compare the reply with",
        "the answer below. The wording of a reply will differ; the numbers should match. Small differences in",
        "rounding are fine. The **SQL** tab of each answer shows how the number was worked out.",
        "",
        "The data is made up. This file is written by `scripts/generate_test_data.py` from the same rows.",
    ]
    for number, (question, answer) in enumerate(sections, start=1):
        lines += ["", f"## {number}. {question}", "", answer]
    return "\n".join(lines) + "\n"


def main() -> None:
    OUT.mkdir(exist_ok=True)
    rows = build_rows()
    with (OUT / "employees.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=HEADER)
        writer.writeheader()
        writer.writerows(rows)
    (OUT / "questions.md").write_text(answer_key(rows), encoding="utf-8")
    print(f"  employees.csv: {len(rows):,} rows")
    print("  questions.md: questions with their correct answers")


if __name__ == "__main__":
    main()
