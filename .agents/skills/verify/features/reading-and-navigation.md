# Reading and navigation

Readers navigate across the seven documentation domains (`使用指南`, `插件生态`, `API 与 SDK`, `核心开发`, `部署运维`, `更新日志`) through the top navbar, domain hub cards, collapsible sidebars, breadcrumbs, and light/dark theme toggle while preserving readable layout and theme-matched screenshots at every breakpoint.

## Sub-features

- `nav-top-bar` navigates between top-level domain hubs (`使用指南`, `插件生态`, `API 与 SDK`, `核心开发`, and `...` dropdown items `部署运维` / `更新日志`).
- `nav-hub-and-sidebar` renders domain hub cards (`DocLinkCard`) without an outline aside column, highlights the active sidebar branch (`.VPSidebarItem.is-active`), and renders `.doc-section` / `.doc-kind` breadcrumbs on articles.
- `nav-theme-images` toggles light and dark mode (`html.dark`) and shows exactly one matching light or `.dark.` screenshot inside `.doc-theme-images`.
- `nav-tablet-menu` collapses `.VPNavBarMenu` cleanly at `768px` and opens `.VPNavScreen` via `.VPNavBarHamburger` with WCAG AA contrast (`>= 4.5:1`) in both light and dark modes.
- `nav-static-integrity` confirms zero dead links, valid frontmatter, full navigation coverage, and valid theme tokens.

## How to get to it (user POV)

- Click any top-level navbar item (`使用指南`, `插件生态`, `API 与 SDK`, `核心开发`, or `...` → `部署运维` / `更新日志`).
- Click a `DocLinkCard` on a domain hub page (e.g., `/user-guide/`) or any item in the left sidebar.
- Toggle the light/dark theme switch (`主题` / `VPSwitchAppearance`) in the navbar.
- On tablet/mobile viewports (`<= 768px`), tap the hamburger button (`.VPNavBarHamburger`).

## Driving it with yoao-docs-verify

Preconditions:

- `node .agents/skills/verify/scripts/yoao-docs-verify.mjs doctor --run-id "$RUN_ID"` returns `ok: true`.
- `V=".agents/skills/verify/scripts/yoao-docs-verify.mjs"` and `URL` / `EVIDENCE_DIR` come from `launch`.
- For the full `scripts/check-reading-layout.mjs` pass, `doctor` reports `assets.hasChangelog: true` (otherwise `/changelog/` is absent and that sub-check must be reported as blocked).

- **Navigate via top navbar to a domain hub.** Open the site and click `使用指南`. Run `$V browser --run-id "$RUN_ID" -- set viewport 1440 960 && $V browser --run-id "$RUN_ID" -- open "$URL" && $V browser --run-id "$RUN_ID" -- find role link click --name "使用指南" && $V browser --run-id "$RUN_ID" -- wait --fn "location.pathname.includes('/user-guide') && !!document.querySelector('.vp-doc h1')"`. The user-guide hub loads with `.doc-link-card` entries visible above the fold and no `.VPDoc .aside`.
- **Open an article and verify breadcrumbs & active sidebar.** Navigate to `user-guide/getting-started`. Run `$V browser --run-id "$RUN_ID" -- open "${URL}user-guide/getting-started" && $V browser --run-id "$RUN_ID" -- wait --fn "!!document.querySelector('.doc-section') && !!document.querySelector('.VPSidebarItem.is-active') && !!document.querySelector('.doc-theme-images')"`. `.doc-section` shows `使用指南`, `.doc-kind` shows the Diátaxis document type, and the sidebar highlights the active page.
- **Toggle theme and verify paired screenshot.** Record the initial mode with `$V browser --run-id "$RUN_ID" -- eval "document.documentElement.classList.contains('dark')"`. Run `$V browser --run-id "$RUN_ID" -- click ".VPSwitchAppearance" && $V browser --run-id "$RUN_ID" -- eval "({ dark: document.documentElement.classList.contains('dark'), visibleImgs: [...document.querySelectorAll('.doc-theme-images img')].filter(i => i.getBoundingClientRect().width > 0).map(i => i.src) })"`. The mode is the opposite of the initial one; only the matching light or `.dark.` image in each pair is visible.
- **Run built-in 12-route reading & layout harness.** Capture anchors and verify all 12 routes, breakpoints (`1440`, `1280`, `1024`, `768`, `390`), themes, image pairs, and tablet hamburger contrast. Run `node scripts/check-reading-layout.mjs capture "$URL" "/tmp/yoao-docs-verify/$RUN_ID/anchors.json" && node scripts/check-reading-layout.mjs verify "$URL" "/tmp/yoao-docs-verify/$RUN_ID/anchors.json" > "$EVIDENCE_DIR/reading-layout.log"`. Exit code is `0` and stdout logs every verified route plus `Passed homepage tablet menu and light/dark contrast.`.
- **Run static link & navigation checks.** Run `pnpm check:dead-links && pnpm check:navigation && pnpm check:frontmatter && pnpm check:tokens`. Exit code is `0`.
- **Proof.** Save ARIA snapshot, screenshot, and error check on the reading page. Run `$V browser --run-id "$RUN_ID" -- snapshot -s ".VPDoc" > "$EVIDENCE_DIR/reading-page.aria.txt" && $V browser --run-id "$RUN_ID" -- screenshot "$EVIDENCE_DIR/reading-page.png" && $V browser --run-id "$RUN_ID" -- errors && $V browser --run-id "$RUN_ID" -- console`. Artifacts confirm rendered doc content, theme, and zero errors.

## Gotchas

- `scripts/check-reading-layout.mjs capture` writes the baseline with `{ flag: "wx" }`, so it fails if the target file already exists; use a fresh path under `/tmp/yoao-docs-verify/$RUN_ID/`.
- When validating edits to existing pages, run `capture` before your change (or against `main`) and `verify` after your change so anchor-regression checks compare old vs. new IDs.
- In `DOCS_BASE=/YOAO-Docs/` preview mode, `check-reading-layout.mjs` asserts that `.doc-section a` and `.doc-link-card` `href` values keep the `/YOAO-Docs/` base prefix.
- `changelog/index.md` omits `type` frontmatter intentionally; `DocsLayout.vue` must not render an empty `.doc-kind` span there.
