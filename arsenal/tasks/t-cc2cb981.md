---
id: t-cc2cb981
title: "Start/end accept decimals and negatives: \"F-01.5\", and an error that says \"undefined\""
label: "validate start and end"
priority: 10
touches: [src/format.ts, src/main.ts, src/i18n.ts, tests/format.test.ts]
---

Found in the 25 Dec 2026 error review (main 34133d0). Severity: low.

`<input type="number">` still hands over what was typed, and `optionalNumber` in `src/main.ts` passes it on.
Confirmed with the current code:
- `formatNumber("F-{n:4}", 1.5)` gives `F-01.5`; `resolveRange(3, 1.5)` gives `{start: 1.5, end: 3.5}`.
- `formatNumber("F-{n:4}", 1e21)` gives `F-1e+21`.
- `resolveRange(3, -2)` raises `errNegative` with args `[3, undefined]`, shown as
  "Con 3 archivos, el número final undefined daría un inicio negativo".

Do: in `resolveRange` reject a start or end that is not a safe integer >= 0 with its own translated
message (new `NumberingError` key in the 9 dictionaries), and keep `errNegative` for the end-only case.
The MCP schema already enforces integers; this makes the shared function safe by itself.

The gate looks for a test named `test_resolveRange_rejects_non_integer`: write it first and see it fail.

## Acceptance gate
```bash
grep -q "test_resolveRange_rejects_non_integer" tests/format.test.ts && npx vitest run tests/format.test.ts tests/i18n.test.ts
```
