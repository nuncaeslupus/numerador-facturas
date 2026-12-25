---
id: t-ab28edba
title: "Web: adding more files throws away the manual order of the list"
label: "keep manual order on add"
priority: 10
touches: [src/main.ts, src/order.ts, tests/]
---

Found in the 25 Dec 2026 error review (main 34133d0). Severity: medium, because the order decides which number each invoice gets.

`addFiles` in `src/main.ts` ends with `entries = sortEntries([...entries, ...added])`, which sorts the
whole list again. A user who reordered with ↑ ↓ or by dragging and then adds one more file gets every
file back in name/date order, so numbers move silently. `current` (the previewed file) is an index and
is not followed through the sort either, so the preview jumps to another file.

Do:
- Once the user has moved a row, keep the existing order and append the new files (sorted among
  themselves); choosing "Ordenar por" again is the explicit way to re-sort.
- Keep `current` pointing at the same entry after any sort, move or delete.
- Put the ordering decision in a pure function (in `src/order.ts`) and unit-test it.

The gate looks for a test named `test_manual_order_survives_adding_files`: write it first and see it fail.

## Acceptance gate
```bash
grep -q "test_manual_order_survives_adding_files" tests/order.test.ts && npx vitest run tests/order.test.ts
```
