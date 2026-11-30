# Homepage

The homepage introduces YOAO through a scroll-revealed workbench, three workflow chapters, CLI and Python examples, a protocol ledger, and a documentation index. On a first visit the theme follows the system preference.

## Sub-features

- `home-sections` shows `#intro`, `#capabilities`, `#terminal`, `#architecture`, and `#docs` in that order.
- `home-system-theme` follows light and dark system preferences in a fresh session with no saved override.
- `home-scroll` unlocks the workbench tabs as the introduction fades, advances one capability chapter at a time, and restores the introduction when scrolling back.
- `home-terminal` switches the visible code example between `yoao CLI` and `Python SDK`.
- `home-brand-menu` opens the brand asset context menu on right-clicking the navbar title and closes on `Escape`.
- `home-responsive-quality` maintains zero horizontal overflow across desktop (`1440x960`), tablet (`768x960`), and mobile (`390x844`) in both light and dark themes within strict DOM and SVG node budgets.

## How to get to it (user POV)

- Visit the site root URL (`/` locally or `/YOAO-Docs/` in production).
- Click the `YOAO` brand logo in the top-left navbar from any documentation page.
- Right-click the `YOAO` brand logo in the top-left navbar to open the brand asset context menu.

## Driving it with yoao-docs-verify

Preconditions:

- `node .agents/skills/verify/scripts/yoao-docs-verify.mjs doctor --run-id "$RUN_ID"` returns `ok: true`.
- `V=".agents/skills/verify/scripts/yoao-docs-verify.mjs"` and `URL` / `EVIDENCE_DIR` come from `launch`.

- **Open a first-visit session.** Run `$V browser --run-id "$RUN_ID" -- set viewport 1440 960 && $V browser --run-id "$RUN_ID" -- set media light && $V browser --run-id "$RUN_ID" -- open "$URL" && $V browser --run-id "$RUN_ID" -- wait --fn "!!document.querySelector('#intro [data-workbench-sim]') && !document.documentElement.classList.contains('dark')"`. The heading reads `多模态标注，一次确认为止。` with links `阅读文档` and `CLI 与 SDK`. Save the initial view with `$V browser --run-id "$RUN_ID" -- screenshot "$EVIDENCE_DIR/homepage-light.png"`.
- **Change the system preference, not the page class.** Run `$V browser --run-id "$RUN_ID" -- set media dark && $V browser --run-id "$RUN_ID" -- wait --fn "matchMedia('(prefers-color-scheme: dark)').matches && document.documentElement.classList.contains('dark')" && $V browser --run-id "$RUN_ID" -- screenshot "$EVIDENCE_DIR/homepage-dark.png"`. Do this before clicking the site's theme switch: a reader's saved preference takes precedence.
- **Open brand logo context menu.** Right-click the top-left brand link. Run `$V browser --run-id "$RUN_ID" -- click ".VPNavBarTitle a.title" --button right`. A menu with `role="menu"` and accessible name `YOAO 品牌快捷操作` appears with `复制站点名称 (YOAO)` and `复制品牌图标链接`.
- **Dismiss brand menu via keyboard.** Press Escape. Run `$V browser --run-id "$RUN_ID" -- press Escape`. `[data-brand-logo-menu]` is removed from the DOM.
- **Switch terminal examples.** Run `$V browser --run-id "$RUN_ID" -- scrollintoview '#terminal [role=tablist]' && $V browser --run-id "$RUN_ID" -- find role tab click --name 'Python SDK' --exact && $V browser --run-id "$RUN_ID" -- wait --fn "document.querySelector('#terminal-tab-python')?.getAttribute('aria-selected') === 'true' && document.querySelector('#terminal-panel-python')?.textContent.includes('from yoao import Client')"`. The CLI transcript is replaced by Python code.
- **Verify layout and scroll in both directions.** Run `node scripts/check-home-quality.mjs "$URL" --expect-sections intro,capabilities,terminal,architecture,docs --check-scroll --max-dom-nodes 950 --max-svg-nodes 220 --max-initial-video-requests 0 --json > "$EVIDENCE_DIR/home-quality.json"`. Require exit `0` and `ok: true`. The report covers six viewport/theme combinations. `tabClickChecks` records the click target and selected panel. Separate scroll-only visits (`scrollCheck`, `reducedMotionCheck`) compare requested and actual positions, veil and workbench state, and selected versus mounted chapters in the sequence `workbench → review → learning → workbench`. Under reduced motion the workbench must be usable without scrolling.
- **Capture the selected panel and runtime errors.** Run `$V browser --run-id "$RUN_ID" -- snapshot -s '#terminal' > "$EVIDENCE_DIR/home-terminal.aria.txt" && $V browser --run-id "$RUN_ID" -- errors && $V browser --run-id "$RUN_ID" -- console`. Keep the snapshot with both first-visit screenshots and the quality report; require zero page and console errors.

## Gotchas

- `scripts/check-home-quality.mjs` spawns its own isolated `agent-browser` session (`home-quality-<pid>`) and closes it on exit; pass the exact `$URL` (including `/YOAO-Docs/` when in subpath preview mode).
- Clicking the clipboard items in `BrandLogoMenu` relies on `navigator.clipboard.writeText`, which can silently fall back to closing the menu in headless contexts without clipboard permission.
