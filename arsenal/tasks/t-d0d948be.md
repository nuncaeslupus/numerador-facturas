---
id: t-d0d948be
title: "The .mcpb on the site is rebuilt on every push but keeps the same version"
label: "mcpb matches its version"
priority: 10
touches: [.github/workflows/deploy.yml, package.json, scripts/pack-mcpb.mjs, mcp/README.md, tests/]
---

Found in the 25 Dec 2026 error review (main 34133d0). Severity: low.

`deploy.yml` runs `npm run build` on each push to `main`; `prebuild` packs `public/numerador-facturas.mcpb`
from the current `src/` and `mcp/`. Its manifest says 0.1.1 until someone bumps it, so two different
bundles can both call themselves 0.1.1, and neither needs to match `numerador-facturas-mcp@0.1.1` on npm.
The deploy also runs only the build, not the tests.

Do (pick the simplest that holds): a test or CI step that fails when `src/` or `mcp/` changed since the
tag `mcp-v<version>` without a version bump; or build the served `.mcpb` from the latest `mcp-v*` tag
instead of from `main`. Document the rule in `mcp/README.md` § Publicar.

## Acceptance gate
```bash
make check
```
