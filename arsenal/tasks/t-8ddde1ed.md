---
id: t-8ddde1ed
title: "Harden the MCP release workflow and pin the actions"
label: "harden the release workflow"
priority: 10
touches: [.github/workflows/]
---

Found in the 25 Dec 2026 error review (main 34133d0). Kind: hardening, low.

- `release-mcp.yml`: install, build, test and publish share one job. Split it as `deploy.yml` already does
  (a build job with a read-only token that uploads the package tarball; a publish job that only
  downloads and publishes), or install with `--ignore-scripts` as the Dockerfile does.
- Check that the pushed tag points at a commit of `main` before publishing.
- Reference every action in `ci.yml`, `deploy.yml` and `release-mcp.yml` by full commit SHA with the
  version in a comment.

The tag check must use `git merge-base --is-ancestor` against `origin/main`.

## Acceptance gate
```bash
! grep -nE 'uses: [^#]+@v[0-9]' .github/workflows/ci.yml .github/workflows/deploy.yml .github/workflows/release-mcp.yml && grep -qE 'ignore-scripts|needs:' .github/workflows/release-mcp.yml && grep -q 'merge-base' .github/workflows/release-mcp.yml
```
