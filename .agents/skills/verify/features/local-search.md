# Local search

Built-in VitePress MiniSearch lets readers search across documentation pages by Chinese or English terms, jump directly to a matching page, distinguish no-match queries from broken indexing, and dismiss the search dialog cleanly.

## Sub-features

- `search-button-open` opens the local search modal from the top navbar `搜索文档` button.
- `search-shortcut-open` opens the local search modal via keyboard shortcut (`Meta+k` on macOS, `Control+k` on Linux/Windows).
- `search-match-and-open` returns relevant hits for a real topic (e.g., `SAM3`) and navigates to the selected page.
- `search-empty-state` displays `没有找到相关文档` when a query matches nothing.
- `search-clear-and-close` clears the search input via `清除搜索` and closes the modal via `Escape`.

## How to get to it (user POV)

- Click the `搜索文档` button in the top navigation bar.
- Press `Cmd+K` (macOS) or `Ctrl+K` (Linux/Windows) while viewing any documentation page.

## Driving it with yoao-docs-verify

Preconditions:

- `node .agents/skills/verify/scripts/yoao-docs-verify.mjs doctor --run-id "$RUN_ID"` returns `ok: true`.
- `V=".agents/skills/verify/scripts/yoao-docs-verify.mjs"` and `URL` / `EVIDENCE_DIR` come from `launch`.

- **Navbar button entry.** Open the site and click the search button. Run `$V browser --run-id "$RUN_ID" -- set viewport 1440 960 && $V browser --run-id "$RUN_ID" -- open "$URL" && $V browser --run-id "$RUN_ID" -- wait --fn "document.readyState === 'complete'" && $V browser --run-id "$RUN_ID" -- find role button click --name "搜索文档"`. The `.VPLocalSearchBox` dialog opens and focuses the search input.
- **Query matching docs.** Fill a known term such as `SAM3`. Run `$V browser --run-id "$RUN_ID" -- find placeholder "搜索文档" fill "SAM3" && $V browser --run-id "$RUN_ID" -- wait --fn "document.querySelectorAll('.VPLocalSearchBox .result').length > 0"`. Matching results appear in the list.
- **Capture populated results proof.** Snapshot and screenshot before navigating away. Run `$V browser --run-id "$RUN_ID" -- snapshot -s ".VPLocalSearchBox" > "$EVIDENCE_DIR/local-search-results.aria.txt" && $V browser --run-id "$RUN_ID" -- screenshot "$EVIDENCE_DIR/local-search-results.png"`. Both artifacts show the query `SAM3` and matching YOAO documentation results.
- **Open a search result.** Click the first result link. Run `$V browser --run-id "$RUN_ID" -- click ".VPLocalSearchBox .result" && $V browser --run-id "$RUN_ID" -- wait --fn "!document.querySelector('.VPLocalSearchBox') && !!document.querySelector('.vp-doc h1')" && $V browser --run-id "$RUN_ID" -- get url`. The dialog closes and the browser navigates to the matching document route.
- **Keyboard shortcut & empty state.** Reopen search with keyboard shortcut and enter a guaranteed miss. Run `$V browser --run-id "$RUN_ID" -- press Meta+k && $V browser --run-id "$RUN_ID" -- wait --fn "!!document.querySelector('.VPLocalSearchBox')" && $V browser --run-id "$RUN_ID" -- find placeholder "搜索文档" fill "zzznonexistentquery999" && $V browser --run-id "$RUN_ID" -- wait --fn "document.querySelector('.VPLocalSearchBox')?.textContent.includes('没有找到相关文档')"`. The modal shows `没有找到相关文档`.
- **Clear and close.** Clear the query and dismiss via Escape. Run `$V browser --run-id "$RUN_ID" -- find title "清除搜索" click && $V browser --run-id "$RUN_ID" -- press Escape && $V browser --run-id "$RUN_ID" -- wait --fn "!document.querySelector('.VPLocalSearchBox')"`. The modal closes cleanly.
- **Verify zero errors.** Run `$V browser --run-id "$RUN_ID" -- errors && $V browser --run-id "$RUN_ID" -- console`. No page or console errors are reported.

## Gotchas

- Redirect stubs (`redirects/*.md`) set `search: false` in frontmatter and must not appear in search results.
- In `dev` mode VitePress builds the MiniSearch index on first search request, so the first query can take a couple of seconds; always wait on `.VPLocalSearchBox .result` or `没有找到相关文档` rather than using a fixed sleep.
- On Linux/Windows use `Control+k` instead of `Meta+k` for the keyboard shortcut check.
- If the navbar search button is collapsed to an icon on mobile viewports, its accessible name is still `搜索文档` (`buttonAriaLabel` in `.vitepress/config.ts`).
