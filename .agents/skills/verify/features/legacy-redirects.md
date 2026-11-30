# Legacy redirects

Retired documentation URLs rewritten from `redirects/*.md` in `.vitepress/content.mjs` render `<RedirectPage />` and automatically redirect readers client-side to the current canonical route while preserving URL hash fragments and staying out of search and sitemap indexes.

## Sub-features

- `redirect-client-nav` automatically navigates from a legacy URL (e.g., `/dev/sdk/cli`) to its canonical destination (`/sdk/cli`) on mount.
- `redirect-hash-preserve` keeps any URL fragment (`#...`) intact across the redirect.
- `redirect-base-prefix` respects `DOCS_BASE` (e.g., `/YOAO-Docs/dev/sdk/cli` redirects to `/YOAO-Docs/sdk/cli`).
- `redirect-no-index` excludes redirect routes from local search (`search: false`) and production `sitemap.xml`.

## How to get to it (user POV)

- Open a bookmarked or external legacy URL listed in `.vitepress/content.mjs` `rewrites`, such as:
  - `/dev/sdk/cli` → `/sdk/cli`
  - `/user-guide/projects/annotation-guide` → `/user-guide/workbench/` (or target declared in `redirects/projects-annotation-guide.md`)
  - `/dev/how-to/trainer-plugins` → target declared in `redirects/dev-how-to-trainer-plugins.md`

## Driving it with yoao-docs-verify

Preconditions:

- `node .agents/skills/verify/scripts/yoao-docs-verify.mjs doctor --run-id "$RUN_ID"` returns `ok: true`.
- `V=".agents/skills/verify/scripts/yoao-docs-verify.mjs"` and `URL` / `EVIDENCE_DIR` come from `launch`.

- **Follow a legacy route with hash fragment.** Open `${URL}dev/sdk/cli#verify-anchor`. Run `$V browser --run-id "$RUN_ID" -- set viewport 1440 960 && $V browser --run-id "$RUN_ID" -- open "${URL}dev/sdk/cli#verify-anchor" && $V browser --run-id "$RUN_ID" -- wait --fn "location.pathname.endsWith('/sdk/cli') && !!document.querySelector('.vp-doc h1')" && $V browser --run-id "$RUN_ID" -- get url`. Browser lands on `${URL}sdk/cli#verify-anchor` with the canonical CLI documentation heading visible and no `.redirect-notice` remaining.
- **Verify sitemap exclusion (preview/build mode).** When `.vitepress/dist/sitemap.xml` exists after a build, check that rewritten redirect paths are excluded. Run `test -f .vitepress/dist/sitemap.xml && ! grep -q "dev/sdk/cli" .vitepress/dist/sitemap.xml`. Command exits `0`.
- **Proof.** Capture ARIA snapshot, screenshot, current URL, and error check after redirect completes. Run `$V browser --run-id "$RUN_ID" -- snapshot -s ".VPDoc" > "$EVIDENCE_DIR/legacy-redirect.aria.txt" && $V browser --run-id "$RUN_ID" -- screenshot "$EVIDENCE_DIR/legacy-redirect.png" && $V browser --run-id "$RUN_ID" -- errors && $V browser --run-id "$RUN_ID" -- console`. Artifacts show the canonical `/sdk/cli` document and zero errors.

## Gotchas

- Redirects happen on the client inside Vue's `onMounted` hook (`router.go`), not via HTTP 301/302 headers — `curl` against `${URL}dev/sdk/cli` returns HTTP 200 with the fallback `<div class="redirect-notice">` HTML (`页面已迁移`), so only a real browser run proves the automatic navigation.
- Do not add `.md` to legacy URLs because `.vitepress/config.ts` enables `cleanUrls: true`.
- Sitemap exclusion can only be checked against `.vitepress/dist/sitemap.xml` after running `vitepress build`; in `dev` mode, report sitemap verification as skipped unless a fresh build was run.
