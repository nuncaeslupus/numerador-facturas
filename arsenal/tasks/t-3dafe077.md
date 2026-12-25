---
id: t-3dafe077
title: "Roll-up of small problems in the web page"
label: "small web fixes"
priority: 5
touches: [src/main.ts, src/i18n.ts, index.html, README.md, tests/]
---

Found in the 25 Dec 2026 error review (main 34133d0). All low; each is one small change.

1. `renderPreview` and `renderList` are started with `void` and have no `catch`: if stamping or pdf.js
   fails on a file, the old preview stays and nothing is shown. Show the error in the preview area.
2. `renderList` has no sequence guard (the preview has `renderSeq`): two refreshes can finish out of
   order on first load and leave stale numbers in the list.
3. The password is asked with `prompt()`, which shows it in clear text. Use a small `<dialog>` with
   `<input type="password">`.
4. With both outputs ticked, two downloads start back to back; some browsers block or ask about the
   second one. Not verified on Safari. Start the second after the first, or offer two buttons.
5. A file dropped outside the drop zone makes the browser open that PDF and the loaded list is lost.
   Cancel `dragover`/`drop` on `window`.
6. Files that are not PDFs are ignored without a word; say how many were ignored.
7. `README.md` says six languages; there are nine (ca, pt, ja missing from the list).
8. Start and end are restored from `localStorage`; a stale end gives a mismatch error on the next visit.
   Do not persist `end`. Idea: after a run, offer to continue from the last number plus one.
9. Error text from pdf-lib and the `Error` messages of `src/` reach the user untranslated.
10. The nine dictionaries (35 KB of source) load up front; load only the active language.

## Acceptance gate
```bash
! grep -q 'prompt(' src/main.ts && ! grep -q 'italiano, alemán y chino' README.md && make check
```
