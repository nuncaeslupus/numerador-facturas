---
id: t-cd02e17b
title: "Idea: one static page per language, so the other eight can be found"
label: "pages per language"
priority: 5
touches: [index.html, vite.config.ts, src/i18n.ts, public/sitemap.xml, tests/]
---

Found in the 25 Dec 2026 error review (main 34133d0). Kind: idea. **The choice is Ivan's.**

The page is translated in the browser: the HTML that search engines and link previews read is Spanish
only, with one URL and no `hreflang`. The eight other languages exist but cannot rank or be linked.

Proposal: generate `/<lang>/index.html` at build time from the same dictionaries (title, description,
Open Graph, static text), add `hreflang` links and the URLs to `sitemap.xml`; the language picker
navigates between them. Default if Ivan does not answer: leave as is.

## Acceptance gate
```bash
make check && test -f dist/en/index.html && grep -q hreflang dist/index.html
```
