**Easy set: clean invoices with everyday messiness.** Model `claude-sonnet-5-5`, catalog: live Square sandbox (50 variations), 10 invoices x 3 trial(s), 2026-11-28.

| Metric | Result |
|---|---|
| Line-item match accuracy | 100% (111/111) |
| Quantity accuracy (of all matchable lines) | 100% (111/111) |
| Unmatched lines correctly flagged | 100% (18/18) |
| Flag category correct | 100% (18/18) |
| Wrong proposals (silent guesses) | 0 |
| Runs fully correct | 100% (30/30) |
| Runs completed without error | 100% (30/30) |
| Avg latency per invoice | 11.4s |
| Avg cost per invoice | $0.0320 |
| Avg model calls per invoice | 3.0 |

| Invoice | Tests | Matched | Quantity | Flagged | Wrong proposals | Fully correct | Avg latency | Avg cost |
|---|---|---|---|---|---|---|---|---|
| 01-dairy-clean | Baseline: abbreviations, units already match stock units | 12/12 | 12/12 | 0/0 | 0 | 3/3 runs | 10.5s | $0.0366 |
| 02-altmilk-cases | Case packs: cases of 12 cartons to single cartons | 9/9 | 9/9 | 0/0 | 0 | 3/3 runs | 8.9s | $0.0224 |
| 03-roaster | Size variations (12 oz vs 5 lb), '#' for pounds, case of 6 retail bags | 12/12 | 12/12 | 0/0 | 0 | 3/3 runs | 10.5s | $0.0360 |
| 04-syrups-typos | Typos and abbreviations; sugar-free vs regular vanilla | 15/15 | 15/15 | 0/0 | 0 | 3/3 runs | 13.0s | $0.0350 |
| 05-paper-conversions | Unit conversion: cases of loose count to sleeves and packs | 12/12 | 12/12 | 0/0 | 0 | 3/3 runs | 11.6s | $0.0298 |
| 06-duplicate-line | Duplicate line: the same oat milk line printed twice | 9/9 | 9/9 | 3/3 | 0 | 3/3 runs | 10.5s | $0.0270 |
| 07-bakery-not-in-catalog | Item not in catalog (almond danish); dozens to each; loaf vs slice | 12/12 | 12/12 | 3/3 | 0 | 3/3 runs | 11.5s | $0.0343 |
| 08-ambiguous-size | Ambiguous line: vanilla syrup with no bottle size (750 ml or 1 L?) | 9/9 | 9/9 | 3/3 | 0 | 3/3 runs | 10.4s | $0.0281 |
| 09-broadline-photo | Photo input; conversions; a non-catalog supply item; fee lines to ignore | 12/12 | 12/12 | 3/3 | 0 | 3/3 runs | 13.2s | $0.0345 |
| 10-backorder-photo | Photo input; ordered vs shipped; a backordered line; matcha powder is not in the catalog | 9/9 | 9/9 | 6/6 | 0 | 3/3 runs | 13.4s | $0.0361 |

No failures.
