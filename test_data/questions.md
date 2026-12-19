# Test questions for employees.csv

Add `employees.csv` in the Files panel, then ask these questions one at a time and compare the reply with
the answer below. The wording of a reply will differ; the numbers should match. Small differences in
rounding are fine. The **SQL** tab of each answer shows how the number was worked out.

The data is made up. This file is written by `scripts/generate_test_data.py` from the same rows.

## 1. How many employees are in the file?

**500**

## 2. Which department has the highest average salary?

**Engineering**, at 140,386 on average.

| department | employees | average salary |
|---|---|---|
| Engineering | 153 | 140,386 |
| Finance | 29 | 98,095 |
| Sales | 123 | 97,913 |
| People | 23 | 91,630 |
| Operations | 36 | 87,528 |
| Marketing | 63 | 86,980 |
| Customer Support | 73 | 68,709 |

## 3. How many employees were hired in 2024?

**68**

## 4. Who are the five highest-paid employees?

| employee_id | full_name | job_title | annual_salary |
|---|---|---|---|
| E0105 | Tom Rossi | Engineering Manager | 235,250 |
| E0168 | Olivia Wright | Engineering Manager | 224,500 |
| E0337 | Mei Clarke | Engineering Manager | 216,250 |
| E0147 | Hui Min Rossi | Engineering Manager | 214,750 |
| E0494 | Kai Kumar | Engineering Manager | 209,500 |

## 5. What percentage of employees work remotely?

**34.2%** (171 of 500)

## 6. How many employees have no performance rating?

**40**. The cells are empty, not zero: everyone hired from 2026-07-01 on, and a few others.

## 7. What is the average performance rating in each office?

Empty ratings are left out of the average.

| office | rated employees | average rating |
|---|---|---|
| Melbourne | 105 | 3.59 |
| Sydney | 149 | 3.57 |
| Singapore | 48 | 3.48 |
| Perth | 44 | 3.48 |
| Auckland | 42 | 3.43 |
| Brisbane | 72 | 3.39 |

## 8. How many people were hired each year?

A good one for the Chart tab.

| year | hires |
|---|---|
| 2018 | 26 |
| 2019 | 34 |
| 2020 | 38 |
| 2021 | 49 |
| 2022 | 64 |
| 2023 | 67 |
| 2024 | 68 |
| 2025 | 85 |
| 2026 | 69 |

## 9. Show that for the Engineering department only

Ask this straight after the previous question, in the same chat. It checks that a follow-up keeps its context.

| year | hires |
|---|---|
| 2018 | 7 |
| 2019 | 7 |
| 2020 | 15 |
| 2021 | 13 |
| 2022 | 24 |
| 2023 | 23 |
| 2024 | 20 |
| 2025 | 23 |
| 2026 | 21 |

## 10. What is the total salary cost per department, counting only active employees?

| department | total salary of active employees |
|---|---|
| Engineering | 20,120,250 |
| Sales | 10,918,250 |
| Customer Support | 4,809,500 |
| Marketing | 4,286,250 |
| Operations | 2,941,750 |
| Finance | 2,758,250 |
| People | 1,715,250 |
