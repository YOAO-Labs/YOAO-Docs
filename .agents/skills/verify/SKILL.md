---
name: verify
description: "Verify the YOAO-Docs VitePress documentation site end to end: launch an isolated local dev or preview server, run health checks, drive real browser user journeys with agent-browser and the repo's layout/home quality harnesses, capture proof artifacts, and tear down cleanly. Use before claiming any UI, navigation, search, redirect, theme, or content change in YOAO-Docs works."
---

# Verify YOAO-Docs

This skill drives the live **YOAO-Docs** VitePress web app (`zh-CN`, published at `https://yoao-labs.github.io/YOAO-Docs/`) the way a reader uses it, using the repo's `agent-browser` toolchain and built-in verification scripts.

Read the feature map index at [`features/README.md`](./features/README.md) before driving a feature.

## Surface and isolation

- **Primary surface:** VitePress static/SPA documentation site (homepage with a scroll-revealed workbench and CLI/SDK terminal, domain hubs, reading pages, local MiniSearch modal, embedded Scalar OpenAPI reference, and legacy client-side redirects).
- **Secondary surface:** Static content and codegen validators in `package.json` (`pnpm check:*`, `pnpm test:references`).
- **Parallel isolation:** Multiple verification servers can run side by side as long as each uses a distinct `--run-id` (the helper allocates a free port on `127.0.0.1`, stores scratch state under `/tmp/yoao-docs-verify/<run-id>/`, and binds `agent-browser` to `--session yoao-docs-<run-id>`).
- **Shared-build constraint:** `pnpm exec vitepress build` writes to `.vitepress/dist` and `.vitepress/cache`; never run two concurrent builds in the same checkout.

## Launch

Use **preview mode (default)** against a built `.vitepress/dist` bundle — it matches GitHub Pages (`DOCS_BASE=/YOAO-Docs/` or `/`), ships the full MiniSearch index, and avoids Vite dev-server CJS interop issues (`fastdom` default export failure in `vitepress dev`):

1. **Preview mode (default — build once, then launch isolated preview server):**
   Build without `prebuild` when sibling repos (`YOAO`, `YOAO-Plugins`, `Plugin-SDK`) are absent:
   ```bash
   pnpm exec vitepress build
   node .agents/skills/verify/scripts/yoao-docs-verify.mjs launch --run-id "$RUN_ID" --mode preview
   ```
   To verify the GitHub Pages subpath build:
   ```bash
   DOCS_BASE=/YOAO-Docs/ pnpm exec vitepress build
   node .agents/skills/verify/scripts/yoao-docs-verify.mjs launch --run-id "$RUN_ID" --mode preview --base /YOAO-Docs/
   ```
   When sibling repos are present and you need fresh OpenAPI / changelog / generated stats, run the full synced build instead:
   ```bash
   YOAO_REPO_PATH=/path/to/YOAO DOCS_BASE=/YOAO-Docs/ pnpm build
   ```
2. **Dev mode (only if `.vitepress/config.ts` `optimizeDeps.include` resolves `fastdom` cleanly):**
   ```bash
   node .agents/skills/verify/scripts/yoao-docs-verify.mjs launch --run-id "$RUN_ID" --mode dev
   ```
   > Known dev-server gotcha: as of `vitepress 1.6.4` without `fastdom` in `vite.optimizeDeps.include`, `vitepress dev` fails client hydration with `SyntaxError: .../fastdom.js does not provide an export named 'default'`. Always verify in `preview` mode unless that config is fixed.

Why `pnpm exec vitepress` instead of `pnpm dev` / `pnpm build` in standalone checkouts: `package.json` hooks `predev` and `prebuild` run `scripts/sync-openapi.mjs` and `scripts/mirror-changelog.mjs`, which require `YOAO_REPO_PATH` (or `_sources/YOAO`, `../YOAO`). The helper invokes `pnpm exec vitepress ... --host 127.0.0.1 --port <port> --strictPort`, polls until HTTP 200 returns HTML containing `YOAO`, and prints JSON with `url`, `pid`, `session`, and `evidenceDir`.

Set `RUN_ID` once per verification run, e.g. `RUN_ID="verify-$(date +%s)"`.

## Doctor

Run this read-only check before driving and whenever anything looks off:

```bash
node .agents/skills/verify/scripts/yoao-docs-verify.mjs doctor --run-id "$RUN_ID"
```

Doctor exits `0` only when:
- the state record matches the run and checkout, and its recorded server PID is alive;
- `GET <url>` returns HTTP 200 with HTML containing `YOAO`;
- `agent-browser` is available on `PATH`.

It also reports `gitHead` and four asset flags (`hasDist`, `hasOpenApi`, `hasChangelog`, `hasLlmsTxt`). On a fresh standalone clone without synced artifacts, `hasOpenApi` or `hasChangelog` will be `false` — report those journeys as blocked by missing upstream sync rather than weakening assertions.

## Drive

Drive the browser through the helper wrapper (which binds `--session yoao-docs-$RUN_ID`):

```bash
V=".agents/skills/verify/scripts/yoao-docs-verify.mjs"
$V browser --run-id "$RUN_ID" -- set viewport 1440 960
$V browser --run-id "$RUN_ID" -- open "$URL"
$V browser --run-id "$RUN_ID" -- wait --fn "document.readyState === 'complete' && !!document.querySelector('.docs-home')"
$V browser --run-id "$RUN_ID" -- snapshot -i
```

Prefer semantic locators and ARIA roles over fragile CSS paths or coordinates:
- `find role button click --name "搜索文档"` — opens the MiniSearch modal
- `find role link click --name "使用指南"` — top navbar navigation
- `find role tab click --name "Python SDK" --exact` — selects the Python example in the homepage terminal
- `find placeholder "搜索文档" fill "SAM3"` — search input inside the search dialog
- `press Escape` / `press Control+k` (macOS: `Meta+k`) — keyboard shortcuts
- `console` and `errors` — check zero runtime/console errors after every journey

### Built-in repo harnesses

Run these against the live `$URL` returned by `launch`:

- **Homepage quality gate:** Use the [homepage recipe](./features/homepage.md#driving-it-with-yoao-docs-verify) for the current section order, workbench and chapter scroll checks, light/dark layouts, and media budgets.
- **Reading & hub layout gate** (12 hub/article routes × light/dark × desktop/mobile, anchor preservation, breadcrumbs, `.doc-theme-images` pairs, tablet hamburger contrast):
  ```bash
  node scripts/check-reading-layout.mjs capture "$URL" "/tmp/yoao-docs-verify/$RUN_ID/anchors.json"
  node scripts/check-reading-layout.mjs verify "$URL" "/tmp/yoao-docs-verify/$RUN_ID/anchors.json"
  ```
  (When checking against a known-good baseline before edits, capture before your change and verify after.)
- **Static link, frontmatter, nav, token, and diagram checks** (runnable standalone without `YOAO_REPO_PATH`):
  ```bash
  pnpm check:dead-links && pnpm check:frontmatter && pnpm check:navigation && pnpm check:tokens && pnpm check:diagrams && pnpm test:references
  ```

## Evidence

Write all proof artifacts into the `evidenceDir` printed by `launch`:

```text
/tmp/yoao-docs-verify-evidence/<run-id>/
```

Proof standards:
- Exercise the real user path (clicks, keyboard shortcuts, navigation links), never internal Vue state setters.
- Capture both the action and the resulting state: save an ARIA snapshot (`snapshot > "$EVIDENCE_DIR/<feature>.aria.txt"`), a screenshot (`screenshot "$EVIDENCE_DIR/<feature>.png"`), and browser error checks (`errors` + `console`).
- Record which feature ID and entry point were exercised, plus the `url`, `mode`, `base`, and `gitHead`.
- Verify side effects alongside visuals (e.g., URL changed after redirect, `document.documentElement.classList.contains('dark')` toggled, active sidebar branch updated, `iframe[title="API Reference"]` loaded HTTP 200 `/api-reference.html` and `/openapi.json`).
- Keep artifacts outside the repo working tree so `git status` stays clean.

## Cleanup

Always tear down every run — including failed iterations — so servers and Chromium sessions are never stranded:

```bash
node .agents/skills/verify/scripts/yoao-docs-verify.mjs cleanup --run-id "$RUN_ID"
```

Cleanup:
- closes only `--session yoao-docs-<run-id>` via `agent-browser`;
- terminates only the server process group recorded in `/tmp/yoao-docs-verify/<run-id>/state.json` (never `pkill` by process name);
- removes only the run's registered scratch directory; an absent directory needs no cleanup. Unsafe IDs, symlinked state paths, or existing scratch without a matching state record are refused before closing sessions or removing files;
- **never deletes** `/tmp/yoao-docs-verify-evidence/<run-id>/` (prints `evidenceFilesPreserved` to confirm proof survived teardown).

## Helpers

| File | Purpose | Example |
| :--- | :--- | :--- |
| [scripts/yoao-docs-verify.mjs](./scripts/yoao-docs-verify.mjs) | Isolated server lifecycle, doctor, and session-scoped `agent-browser` wrapper | `node .agents/skills/verify/scripts/yoao-docs-verify.mjs launch --run-id r1` |
| [features/README.md](./features/README.md) | Maintained user-facing feature map index | Read before picking a journey |
