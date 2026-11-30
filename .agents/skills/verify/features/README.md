# YOAO-Docs verification map

This directory is the maintained source for verifying the user-facing behavior of **YOAO-Docs**. Read this index before driving the site, then follow the matching feature file as the recipe.

## Baseline preconditions

- Launch an isolated server with `node .agents/skills/verify/scripts/yoao-docs-verify.mjs launch --run-id "$RUN_ID"` (defaults to `--mode preview` against `.vitepress/dist`; pass `--base /YOAO-Docs/` when built with `DOCS_BASE=/YOAO-Docs/`).
- Capture `URL` and `EVIDENCE_DIR` from the launch JSON output (scratch state lives under `/tmp/yoao-docs-verify/$RUN_ID/`, proof artifacts under `/tmp/yoao-docs-verify-evidence/$RUN_ID/`).
- Run `node .agents/skills/verify/scripts/yoao-docs-verify.mjs doctor --run-id "$RUN_ID"` and confirm `ok: true`, HTTP 200, and the expected `gitHead` and asset flags.
- Never drive a server instance or browser session that was not started by this verification run.

## Driving conventions

- Start every recipe from the baseline state unless its preconditions say otherwise.
- Prefer ARIA roles and accessible names (`find role ...`, `find placeholder ...`) over fragile CSS selectors or coordinates.
- Run every browser action through `node .agents/skills/verify/scripts/yoao-docs-verify.mjs browser --run-id "$RUN_ID" -- <agent-browser args...>` so the browser session stays isolated to this run.
- Check `errors` and `console` after each journey; zero uncaught page errors and zero console errors are required.
- Always run `cleanup --run-id "$RUN_ID"` at the end, including after failed runs. Cleanup never removes files in `$EVIDENCE_DIR`.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- UI proof includes an ARIA snapshot (`snapshot`) and a screenshot (`screenshot`) with YOAO branding or route context visible, plus error checks (`errors` and `console`).
- Automated harness proof (`check-home-quality.mjs`, `check-reading-layout.mjs`) includes the command, JSON/stdout report, and exit code.
- Record the feature ID, entry point used, `url`, `mode`, `base`, and `gitHead` with every proof bundle.
- Report an unreachable path (for example missing `public/openapi.json` or `changelog/` on a fresh standalone clone) with the exact attempted command and unmet precondition. Never weaken a journey to make it pass.
- Do not report a skipped entry point as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order:

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with yoao-docs-verify` starts with `Preconditions:` and uses labeled bullets that pair each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

## Features

- [Homepage](./homepage.md) covers the five-section landing page, system theme preference, scroll-revealed workbench and capability chapters, terminal tabs, brand menu, and responsive quality gate.
- [Local search](./local-search.md) covers navbar button and keyboard search, matching results, opening a hit, empty state, and clearing/closing the modal.
- [Reading and navigation](./reading-and-navigation.md) covers domain hubs, sidebar active branches, breadcrumbs, light/dark theme switching with paired screenshots, and tablet navigation contrast.
- [API reference](./api-reference.md) covers the `/api/` hub, embedded Scalar OpenAPI iframe, fullscreen link, static `openapi.json` contract, and generated route index.
- [Legacy redirects](./legacy-redirects.md) covers client-side route migrations rewritten from `redirects/*.md`, hash preservation, and exclusion from search and sitemap.
