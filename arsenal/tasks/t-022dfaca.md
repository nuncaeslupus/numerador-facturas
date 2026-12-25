---
id: t-022dfaca
title: "Web: a cut-off or damaged PDF is numbered with pages missing and no warning"
label: "refuse incomplete PDFs"
priority: 5
touches: [src/stamp.ts, src/main.ts, mcp/number.ts, src/i18n.ts, tests/]
---

Found in the 25 Dec 2026 error review (main 34133d0). Severity: medium.

The MCP server checks every file with `assertIntact` (`mcp/number.ts`): strict load, page count against the
page tree, `%%EOF` near the end. The web page does not: `readEntry` in `src/main.ts` only calls `openPdf`,
and pdf-lib recovers what it can from a damaged file.

Confirmed: a 6-page PDF cut at 40 % of its bytes opens as a 2-page file, is stamped and downloaded as a
2-page invoice. Cut at 70 % it gives 4 pages. Nothing tells the user; the list just says "2 páginas".

Do:
- Move `assertIntact` next to `openPdf` in `src/stamp.ts` (it needs only pdf-lib; replace `Buffer` use with
  `Uint8Array`) and call it from both `mcp/number.ts` and `readEntry`.
- In the web, a file that fails gets a new entry error (for example `incompletePdf`, translated in the 9
  dictionaries), is listed as skipped and is not numbered.
- Tests: a truncated synthetic PDF is refused by the shared check; the MCP tests keep passing.

The gate looks for a test named `test_truncated_pdf_is_refused`: write it first and see it fail.

## Acceptance gate
```bash
grep -q "test_truncated_pdf_is_refused" tests/stamp.test.ts && npx vitest run tests/stamp.test.ts tests/mcp.test.ts tests/i18n.test.ts
```
