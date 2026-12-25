---
id: t-f8a32ef3
title: "No test opens the page: src/main.ts (583 lines) is untested"
label: "browser test of the page"
priority: 5
tags: [tests]
touches: [tests/, package.json, package-lock.json, Makefile, .github/workflows/ci.yml]
---

Found in the 25 Dec 2026 error review (main 34133d0). Severity: medium (it is why the list-order and duplicate bugs were not caught).

The tests cover the pure modules, the MCP server and a grep of the build. Nothing loads the page, and
the Content-Security-Policy is injected only at build time (`vite.config.ts`), so a CSP break in the built
site (pdf.js worker, wasm, fonts) would reach production unseen.

Do: add a small Playwright suite against `vite preview` of the real build (base `/numerador-facturas/`):
1. Load three synthetic PDFs; the list shows F-0001..F-0003 and the preview canvas is drawn.
2. Reorder with ↓ and check the numbers follow.
3. Click the preview and check the mm fields change.
4. "Numerar y descargar" produces a ZIP whose entries are named as expected.
5. No CSP violation and no console error during the run; no request leaves the origin.
Run it in CI as a separate step after `make check` (install only chromium).

## Acceptance gate
```bash
npm run build && npx playwright test
```
