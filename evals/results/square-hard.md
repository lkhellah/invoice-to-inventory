**Hard set: photos, handwriting, ambiguity, multi-page, odd packs, credits.** Model `claude-sonnet-5-5`, catalog: live Square sandbox (50 variations), 10 invoices x 3 trial(s), 2026-11-28.

| Metric | Result |
|---|---|
| Line-item match accuracy | 97% (155/159) |
| Quantity accuracy (of all matchable lines) | 97% (155/159) |
| Unmatched lines correctly flagged | 100% (45/45) |
| Flag category correct | 100% (45/45) |
| Wrong proposals (silent guesses) | 0 |
| Runs fully correct | 87% (26/30) |
| Runs completed without error | 100% (30/30) |
| Avg latency per invoice | 17.4s |
| Avg cost per invoice | $0.0502 |
| Avg model calls per invoice | 3.0 |

| Invoice | Tests | Matched | Quantity | Flagged | Wrong proposals | Fully correct | Avg latency | Avg cost |
|---|---|---|---|---|---|---|---|---|
| 11-photo-skew | Phone photo: perspective skew and a shadow; case packs; butter is not stocked | 12/12 | 12/12 | 3/3 | 0 | 3/3 runs | 12.7s | $0.0418 |
| 12-photo-blur | Phone photo: out of focus, tilted, monospace print; 12 oz vs 5 lb; filters not stocked | 12/12 | 12/12 | 3/3 | 0 | 3/3 runs | 13.9s | $0.0391 |
| 13-photo-lowlight | Phone photo: dim, noisy, heavy shadow; dense numbers (8/12/16 oz, 1000/CS); napkins not stocked | 15/15 | 15/15 | 3/3 | 0 | 3/3 runs | 16.0s | $0.0408 |
| 14-handwritten-short | Handwritten: quantities corrected in pen (3 to 2, 4 to 5) and one line struck out as refused | 9/12 | 9/12 | 3/3 | 0 | 0/3 runs | 15.0s | $0.0365 |
| 15-handwritten-unit | Handwritten: unit corrected in pen (EA to CS), quantities reduced for breakage and a short count | 12/12 | 12/12 | 0/0 | 0 | 3/3 runs | 14.9s | $0.0462 |
| 16-ambiguous-pairs | Ambiguous: 'MILK GALLON' (whole or 2%), 'CROISSANT' (butter or chocolate); oat milk in a size not stocked | 6/6 | 6/6 | 9/9 | 0 | 3/3 runs | 13.2s | $0.0328 |
| 17-ambiguous-sizes | Ambiguous: lids and cold cups with no size (2 and 3 catalog sizes fit); a 500/CS pack next to them | 9/9 | 9/9 | 6/6 | 0 | 3/3 runs | 13.9s | $0.0427 |
| 18-multipage | Two pages, 20 lines: a duplicate that repeats across the page break, one item not stocked, a page subtotal to ignore | 54/54 | 54/54 | 6/6 | 0 | 3/3 runs | 39.3s | $0.1258 |
| 19-odd-packs | Odd packs: 4/1 GAL, 6/CS, 600/CS, 500/CS, half a case, 6-packs; one that does not divide evenly; two near-miss sizes | 17/18 | 17/18 | 9/9 | 0 | 2/3 runs | 24.4s | $0.0645 |
| 20-credit-return | Credit: a return line with negative quantity sits among normal lines and must not add stock | 9/9 | 9/9 | 3/3 | 0 | 3/3 runs | 11.0s | $0.0321 |

Failures:

- **14-handwritten-short** (trial 1): MLK-2PC-GAL: not proposed (expected +5)
- **14-handwritten-short** (trial 2): MLK-2PC-GAL: not proposed (expected +5)
- **14-handwritten-short** (trial 3): MLK-2PC-GAL: not proposed (expected +5)
- **19-odd-packs** (trial 3): SYR-VAN-750: not proposed (expected +6)
