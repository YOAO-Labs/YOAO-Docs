#!/usr/bin/env node

import { execFileSync } from "node:child_process";

const USAGE =
  "Usage: node scripts/check-home-quality.mjs <url> [--route /] [--json] [--check-scroll] " +
  "[--max-dom-nodes N] [--max-svg-nodes N] [--max-scroll-height N] " +
  "[--max-transfer-bytes N] [--max-media-bytes N] [--max-initial-video-requests N] " +
  "[--expect-sections a,b,c]";

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 960 },
  { name: "tablet", width: 768, height: 960 },
  { name: "mobile", width: 390, height: 844 },
];

const THEMES = [
  { name: "light", dark: false },
  { name: "dark", dark: true },
];

function parseNonNegativeNumber(flag, raw) {
  if (raw === undefined || raw.startsWith("--")) {
    throw new Error(`${flag} requires a numeric value`);
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${flag} must be a non-negative number, got "${raw}"`);
  }
  return parsed;
}

function parseCliArgs(argv) {
  const opts = {
    url: null,
    route: null,
    json: false,
    checkScroll: false,
    maxDomNodes: null,
    maxSvgNodes: null,
    maxScrollHeight: null,
    maxTransferBytes: null,
    maxMediaBytes: null,
    maxInitialVideoRequests: null,
    expectSections: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--json":
        opts.json = true;
        break;
      case "--check-scroll":
        opts.checkScroll = true;
        break;
      case "--route": {
        const val = argv[++i];
        if (!val || val.startsWith("--")) throw new Error("--route requires a path");
        opts.route = val;
        break;
      }
      case "--max-dom-nodes":
        opts.maxDomNodes = parseNonNegativeNumber(arg, argv[++i]);
        break;
      case "--max-svg-nodes":
        opts.maxSvgNodes = parseNonNegativeNumber(arg, argv[++i]);
        break;
      case "--max-scroll-height":
        opts.maxScrollHeight = parseNonNegativeNumber(arg, argv[++i]);
        break;
      case "--max-transfer-bytes":
        opts.maxTransferBytes = parseNonNegativeNumber(arg, argv[++i]);
        break;
      case "--max-media-bytes":
        opts.maxMediaBytes = parseNonNegativeNumber(arg, argv[++i]);
        break;
      case "--max-initial-video-requests":
        opts.maxInitialVideoRequests = parseNonNegativeNumber(arg, argv[++i]);
        break;
      case "--expect-sections": {
        const val = argv[++i];
        if (!val || val.startsWith("--")) {
          throw new Error("--expect-sections requires a comma-separated list");
        }
        opts.expectSections = val
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        if (opts.expectSections.length === 0) {
          throw new Error("--expect-sections cannot be empty");
        }
        break;
      }
      default:
        if (arg.startsWith("-")) {
          throw new Error(`Unknown option: ${arg}\n${USAGE}`);
        }
        if (opts.url !== null) {
          throw new Error(`Unexpected extra argument: ${arg}\n${USAGE}`);
        }
        opts.url = arg;
    }
  }

  if (!opts.url) {
    throw new Error(`Missing target URL.\n${USAGE}`);
  }

  const target = resolveTargetUrl(opts.url, opts.route);
  return { ...opts, targetUrl: target };
}

function resolveTargetUrl(inputUrl, route) {
  const parsed = new URL(inputUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Target URL must use http or https, got "${parsed.protocol}"`);
  }
  if (!route) return parsed.href;

  const normalizedRoute = route.startsWith("/") ? route : `/${route}`;
  if (normalizedRoute === "/") {
    return parsed.href;
  }

  const trimmedPath = parsed.pathname.replace(/\/+$/, "");
  const trimmedRoute = normalizedRoute.replace(/\/+$/, "");
  if (trimmedPath.endsWith(trimmedRoute)) {
    return parsed.href;
  }

  const baseHref = parsed.href.endsWith("/") ? parsed.href : `${parsed.href}/`;
  return new URL(normalizedRoute.replace(/^\/+/, ""), baseHref).href;
}

function createBrowser(session) {
  return function browser(...args) {
    const raw = execFileSync("agent-browser", ["--session", session, "--json", ...args], {
      encoding: "utf8",
      timeout: 60_000,
      maxBuffer: 8 * 1024 * 1024,
    });
    const response = JSON.parse(raw);
    if (!response.success) {
      throw new Error(`agent-browser ${args.join(" ")} failed: ${JSON.stringify(response.error)}`);
    }
    return response.data;
  };
}

function normalizeConsoleErrors(consoleData) {
  const list = Array.isArray(consoleData?.messages)
    ? consoleData.messages
    : Array.isArray(consoleData)
      ? consoleData
      : [];
  return list
    .filter((entry) => {
      if (!entry || typeof entry !== "object") return false;
      const level = String(entry.type ?? entry.level ?? "").toLowerCase();
      return level === "error";
    })
    .map((entry) => String(entry.text ?? entry.message ?? JSON.stringify(entry)));
}

function normalizePageErrors(errorsData) {
  const list = Array.isArray(errorsData?.errors)
    ? errorsData.errors
    : Array.isArray(errorsData)
      ? errorsData
      : [];
  return list.map((entry) =>
    typeof entry === "string" ? entry : String(entry.message ?? entry.text ?? JSON.stringify(entry)),
  );
}

function checkMaxThreshold(failures, name, observed, limit) {
  if (limit === null) return;
  if (observed > limit) {
    failures.push(
      `${name} exceeded threshold: observed ${observed} > max ${limit} (+${observed - limit})`,
    );
  }
}

// These functions run in the browser. Arguments are data or closure-free probes.
function inPage(browser, fn, ...args) {
  const params = args.map((arg) => typeof arg === "function" ? `(${arg})` : JSON.stringify(arg));
  return browser("eval", `(${fn})(${params.join(",")})`).result;
}

async function untilSettled(sample, input) {
  const start = performance.now();
  let changedAt = start;
  let previous;
  for (;;) {
    const state = sample(input);
    const now = performance.now();
    const key = JSON.stringify(state);
    if (key !== previous) {
      changedAt = now;
      previous = key;
    }
    const stableMs = Math.round(now - changedAt);
    const elapsedMs = Math.round(now - start);
    const settled = state.matches && stableMs >= 160;
    if (settled || elapsedMs >= 3000) return { ...state, settled, stableMs, elapsedMs };
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

function freshVisit(browser, url, reduced = false) {
  // A new document, not a reload with restored scroll, focused tabs or pending transitions.
  browser("open", "about:blank");
  browser("set", "viewport", "1440", "960");
  browser("set", "media", "light", ...(reduced ? ["reduced-motion"] : []));
  browser("open", url);
  browser("wait", "--fn", `document.readyState === 'complete' && !!document.querySelector('#app > *')
    && (!document.querySelector('[data-workbench-stage]') || !!document.querySelector('[data-workbench-sim]'))`);
  inPage(browser, async () => { await document.fonts.ready; return true; });
}

function listTabs() {
  return [...document.querySelectorAll('[role="tab"]')].map((el, index) => {
    const list = el.closest('[role="tablist"]');
    const rect = el.getBoundingClientRect();
    return {
      index,
      label: (el.getAttribute("aria-label") || el.textContent).trim(),
      section: el.closest("section[id]")?.id ?? null,
      position: list ? [...list.querySelectorAll('[role="tab"]')].indexOf(el) : -1,
      workbench: !!el.closest("[data-workbench-stage]"),
      available: !el.closest("[inert]") && rect.width > 0 && rect.height > 0 &&
        getComputedStyle(el).visibility === "visible",
    };
  });
}

function tabHitPoint({ index }) {
  const el = document.querySelectorAll('[role="tab"]')[index];
  const rect = el?.getBoundingClientRect();
  const x = rect ? Math.round(rect.left + rect.width / 2) : -1;
  const y = rect ? Math.round(rect.top + rect.height / 2) : -1;
  const hit = document.elementFromPoint(x, y);
  return {
    x, y, scrollY, hit: hit?.tagName ?? null,
    matches: !!hit && !!el?.contains(hit) && !el.closest('[inert], :disabled'),
  };
}

function tabResult({ index, section, position, workbench }) {
  const el = document.querySelectorAll('[role="tab"]')[index];
  const ariaSelected = el?.getAttribute("aria-selected") ?? null;
  const dataState = el?.getAttribute("data-state") ?? null;
  const active = ariaSelected === "true" || dataState === "active";
  const controls = el?.getAttribute("aria-controls");
  let panel = null;
  let panelMatches = null;
  if (workbench) {
    const stage = el?.closest("[data-workbench-stage]");
    panel = [...(stage?.querySelectorAll("svg[aria-label]") ?? [])]
      .filter((svg) => svg.getBoundingClientRect().width > 0)
      .map((svg) => svg.getAttribute("aria-label"));
    const expected = ["图像交互分割演示画布", "视频轨迹跨帧演示", "3D 点云与相机投影演示"][position];
    panelMatches = panel.length === 1 && panel[0] === expected;
  } else if (section === "capabilities") {
    panel = [...document.querySelectorAll("#capabilities [data-active-chapter]")]
      .map((node) => node.dataset.activeChapter);
    panelMatches = panel.length === 1 && panel[0] === ["workbench", "review", "learning"][position];
  } else if (controls || section === "terminal") {
    const node = controls ? document.getElementById(controls) : null;
    panel = node?.id ?? null;
    panelMatches = !!node && node.getBoundingClientRect().height > 0 && !!node.innerText.trim();
    if (section === "terminal") {
      const snippet = ["yoao login", "from yoao import Client"][position];
      panelMatches &&= node.getAttribute("aria-labelledby") === el.id && node.innerText.includes(snippet);
    }
  }
  const click = window.__hqTabClick;
  return { scrollY, click, ariaSelected, dataState, active, panel, panelMatches,
    matches: click?.matched === true && click.trusted && active && panelMatches !== false };
}

function clickTab(browser, tab) {
  if (!tab.workbench) {
    inPage(browser, (index) => {
      document.querySelectorAll('[role="tab"]')[index]?.scrollIntoView({ block: "center", behavior: "instant" });
    }, tab.index);
  }
  const hitPoint = inPage(browser, untilSettled, tabHitPoint, tab);
  if (!hitPoint.settled) return { ...tab, hitPoint, settled: false, error: "target not hittable" };
  inPage(browser, (index) => {
    const intended = document.querySelectorAll('[role="tab"]')[index];
    window.__hqTabClick = null;
    document.addEventListener("click", (event) => {
      const hit = event.target.closest?.('[role="tab"]');
      window.__hqTabClick = { matched: hit === intended, label: hit?.textContent.trim() ?? null,
        trusted: event.isTrusted, x: event.clientX, y: event.clientY };
    }, { capture: true, once: true });
  }, tab.index);
  try {
    browser("mouse", "move", String(hitPoint.x), String(hitPoint.y));
    browser("mouse", "down", "left");
    browser("mouse", "up", "left");
  } catch (error) {
    return { ...tab, hitPoint, ...inPage(browser, tabResult, tab), settled: false, error: error.message };
  }
  return { ...tab, hitPoint, ...inPage(browser, untilSettled, tabResult, tab) };
}

function homeGeometry() {
  const bounds = (id) => {
    const rect = document.getElementById(id)?.getBoundingClientRect();
    return rect ? { top: rect.top + scrollY, height: rect.height } : null;
  };
  return {
    intro: bounds("intro"), capabilities: bounds("capabilities"), viewportHeight: innerHeight,
    reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
    sectionTopBorders: [...document.querySelectorAll(".docs-home section")].map((s) => getComputedStyle(s).borderTopWidth),
  };
}

function scrollTarget(bounds, viewportHeight, fraction) {
  return Math.round(bounds.top + (bounds.height - viewportHeight) * fraction);
}

function scrollToY(y) {
  window.scrollTo({ top: y, behavior: "instant" });
}

function scrollResult({ targetY, phase, expectedChapter }) {
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const veil = document.querySelector("[data-hero-veil]");
  const intro = document.querySelector("[data-hero-intro]");
  const stage = document.querySelector("[data-workbench-stage]");
  const opacity = (el) => el ? Number(getComputedStyle(el).opacity) : null;
  const veilOpacity = opacity(veil);
  const introOpacity = opacity(intro);
  const introPointerEvents = intro ? getComputedStyle(intro).pointerEvents : null;
  const stageInert = stage?.inert ?? null;
  const nodes = document.querySelectorAll("#capabilities [data-active-chapter]");
  const activeId = nodes[0]?.dataset.activeChapter ?? null;
  const tabs = [...document.querySelectorAll('#capabilities [role="tab"]')];
  const selected = tabs.filter((tab) => tab.getAttribute("aria-selected") === "true");
  const selectedChapter = selected.length === 1 ? ["workbench", "review", "learning"][tabs.indexOf(selected[0])] : null;
  const targetReached = Math.abs(scrollY - targetY) <= 1;
  let matches;
  if (expectedChapter) {
    matches = nodes.length === 1 && activeId === expectedChapter && selectedChapter === expectedChapter;
  } else if (phase === "clear" || reducedMotion) {
    matches = veil && intro && veilOpacity <= 0.05 && introOpacity <= 0.05 && introPointerEvents === "none" && stageInert === false;
  } else {
    matches = veilOpacity >= 0.9 && introOpacity >= 0.9 && introPointerEvents !== "none" && stageInert === true;
  }
  return { targetY, scrollY, targetReached, reducedMotion, visibility: document.visibilityState,
    veilOpacity, introOpacity, introPointerEvents, stageInert, selectedChapter, activeId,
    mountedCount: nodes.length, matches: targetReached && !!matches };
}

function checkScroll(browser, requestedReduced, failures) {
  const geometry = inPage(browser, homeGeometry);
  const mode = requestedReduced ? "reduced" : "normal";
  if (geometry.reducedMotion !== requestedReduced) failures.push(`scroll/${mode}: motion preference not applied`);
  if (!geometry.intro || !geometry.capabilities) {
    failures.push(`scroll/${mode}: missing #intro or #capabilities`);
    return geometry;
  }
  if (geometry.sectionTopBorders.some((w) => w !== "0px")) failures.push(`scroll/${mode}: sections are not borderless`);
  inPage(browser, () => {
    window.__hqScrollCls = 0;
    if (PerformanceObserver.supportedEntryTypes.includes("layout-shift")) {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.__hqScrollCls += entry.value;
      }).observe({ type: "layout-shift" });
    }
  });
  function sample(phase, targetY, expectedChapter = null) {
    if (phase !== "initial") inPage(browser, scrollToY, targetY);
    const state = inPage(browser, untilSettled, scrollResult, { targetY, phase, expectedChapter });
    if (!state.settled) failures.push(`scroll/${mode}/${phase}${expectedChapter ? `/${expectedChapter}` : ""}: ${JSON.stringify(state)}`);
    return { expectedChapter, ...state };
  }
  const initial = sample("initial", 0);
  const heroCleared = sample("clear", scrollTarget(geometry.intro, geometry.viewportHeight, 0.72));
  const chapterTransitions = [[0.05, "workbench"], [0.42, "review"], [0.78, "learning"], [0.05, "workbench"]]
    .map(([frac, chapter]) => ({ frac, ...sample("chapter", scrollTarget(geometry.capabilities, geometry.viewportHeight, frac), chapter) }));
  const heroReversed = sample("return", 0);
  const scrollCls = inPage(browser, () => window.__hqScrollCls);
  if (scrollCls > 0.01) failures.push(`scroll/${mode}: CLS exceeded 0.01: ${scrollCls}`);
  return { ...geometry, initial, heroCleared, chapterTransitions, heroReversed, scrollCls };
}

function run() {
  const opts = parseCliArgs(process.argv.slice(2));
  const session = `home-quality-${process.pid}`;
  const browser = createBrowser(session);
  let browserOpened = false;

  try {
    browserOpened = true;
    freshVisit(browser, opts.targetUrl);

    const initialMetrics = browser(
      "eval",
      `(() => {
        const navEntries = performance.getEntriesByType('navigation');
        const resEntries = performance.getEntriesByType('resource');
        const allEntries = [...navEntries, ...resEntries];
        const byteSize = (entry) => entry.transferSize || entry.encodedBodySize || 0;
        const transferTotalBytes = allEntries.reduce((sum, entry) => sum + byteSize(entry), 0);

        const mediaRe = /\\.(webp|png|jpe?g|gif|avif|mp4|webm|ogg)(\\?|$)/i;
        const videoRe = /\\.(mp4|webm|ogg|m3u8)(\\?|$)/i;
        const initialMediaBytes = resEntries
          .filter((entry) => mediaRe.test(entry.name))
          .reduce((sum, entry) => sum + byteSize(entry), 0);
        const initialVideoRequests = resEntries.filter((entry) => videoRe.test(entry.name)).length;

        return {
          domNodes: document.querySelectorAll('*').length,
          svgNodes: document.querySelectorAll('svg *').length,
          scrollHeight: document.documentElement.scrollHeight,
          transferTotalBytes,
          initialMediaBytes,
          initialVideoRequests,
          sectionIds: [...document.querySelectorAll('section[id]')].map((el) => el.id),
        };
      })()`,
    ).result;

    const viewportChecks = [];
    for (const theme of THEMES) {
      browser("set", "media", theme.name);
      browser("wait", "--fn", `document.documentElement.classList.contains('dark') === ${theme.dark}`);
      for (const vp of VIEWPORTS) {
        browser("set", "viewport", String(vp.width), String(vp.height));
        const layout = browser(
          "eval",
          `(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            scrollHeight: document.documentElement.scrollHeight,
            overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
          }))()`,
        ).result;
        viewportChecks.push({
          viewport: `${vp.width}x${vp.height}`,
          theme: theme.name,
          ...layout,
        });
      }
    }

    const pageErrors = [];
    const consoleErrors = [];
    function collectErrors() {
      for (const e of normalizePageErrors(browser("errors"))) if (!pageErrors.includes(e)) pageErrors.push(e);
      for (const e of normalizeConsoleErrors(browser("console"))) if (!consoleErrors.includes(e)) consoleErrors.push(e);
    }
    collectErrors();

    const failures = [];
    freshVisit(browser, opts.targetUrl);
    const tabs = inPage(browser, listTabs);
    const tabClickChecks = [];
    let workbenchPrepared = false;
    for (const tab of tabs) {
      if (!tab.available && !(opts.checkScroll && tab.workbench && tab.label === "视频追踪")) continue;
      if (opts.checkScroll && tab.workbench && !workbenchPrepared) {
        const { intro, viewportHeight } = inPage(browser, homeGeometry);
        if (intro) inPage(browser, scrollToY, scrollTarget(intro, viewportHeight, 0.72));
        workbenchPrepared = true;
      }
      const result = clickTab(browser, tab);
      tabClickChecks.push(result);
      if (!result.settled) failures.push(`tab "${tab.label}": ${JSON.stringify(result)}`);
    }
    if (opts.checkScroll) {
      for (const [section, label] of [["intro", "视频追踪"], ["capabilities", "在线学习"], ["terminal", "Python SDK"]]) {
        if (!tabClickChecks.some((tab) => tab.section === section && tab.label.endsWith(label))) {
          failures.push(`missing required tab: #${section} / ${label}`);
        }
      }
    }
    collectErrors();

    let scrollCheck, reducedMotionCheck;
    if (opts.checkScroll) {
      freshVisit(browser, opts.targetUrl);
      scrollCheck = checkScroll(browser, false, failures);
      collectErrors();
      freshVisit(browser, opts.targetUrl, true);
      reducedMotionCheck = checkScroll(browser, true, failures);
      collectErrors();
    }
    for (const vp of viewportChecks) {
      if (vp.overflow) {
        failures.push(
          `horizontal overflow at ${vp.viewport} ${vp.theme}: scrollWidth ${vp.scrollWidth} > innerWidth ${vp.innerWidth} (+${vp.scrollWidth - vp.innerWidth})`,
        );
      }
    }

    if (pageErrors.length > 0) {
      failures.push(`uncaught page errors (${pageErrors.length}): ${pageErrors.join("; ")}`);
    }
    if (consoleErrors.length > 0) {
      failures.push(`console errors (${consoleErrors.length}): ${consoleErrors.join("; ")}`);
    }

    checkMaxThreshold(failures, "domNodes", initialMetrics.domNodes, opts.maxDomNodes);
    checkMaxThreshold(failures, "svgNodes", initialMetrics.svgNodes, opts.maxSvgNodes);
    checkMaxThreshold(failures, "scrollHeight", initialMetrics.scrollHeight, opts.maxScrollHeight);
    checkMaxThreshold(
      failures,
      "transferTotalBytes",
      initialMetrics.transferTotalBytes,
      opts.maxTransferBytes,
    );
    checkMaxThreshold(
      failures,
      "initialMediaBytes",
      initialMetrics.initialMediaBytes,
      opts.maxMediaBytes,
    );
    checkMaxThreshold(
      failures,
      "initialVideoRequests",
      initialMetrics.initialVideoRequests,
      opts.maxInitialVideoRequests,
    );

    if (opts.expectSections !== null) {
      const expected = opts.expectSections.join(",");
      const observed = initialMetrics.sectionIds.join(",");
      if (expected !== observed) {
        failures.push(
          `sectionIds mismatch: expected [${expected}], observed [${observed}]`,
        );
      }
    }

    const report = {
      url: opts.targetUrl,
      ok: failures.length === 0,
      ...initialMetrics,
      tabClickChecks,
      viewportChecks,
      ...(opts.checkScroll ? { scrollCheck, reducedMotionCheck } : {}),
      consoleErrors,
      pageErrors,
      failures,
    };

    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(
        `[check-home-quality] ${report.ok ? "PASS" : "FAIL"} ${report.url}\n` +
          `  domNodes=${report.domNodes} svgNodes=${report.svgNodes} scrollHeight=${report.scrollHeight}px\n` +
          `  transferTotalBytes=${report.transferTotalBytes} initialMediaBytes=${report.initialMediaBytes} initialVideoRequests=${report.initialVideoRequests}\n` +
          `  sections=[${report.sectionIds.join(", ")}] tabsChecked=${report.tabClickChecks.length}`,
      );
    }

    if (failures.length > 0) {
      for (const failure of failures) {
        console.error(`[check-home-quality] FAIL: ${failure}`);
      }
      process.exitCode = 1;
    }
  } finally {
    if (browserOpened) {
      try {
        browser("close");
      } catch {}
    }
  }
}

try {
  run();
} catch (error) {
  console.error(`[check-home-quality] ERROR: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
