#!/usr/bin/env node

import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../../../..");
const STATE_ROOT = "/tmp/yoao-docs-verify";
const EVIDENCE_ROOT = "/tmp/yoao-docs-verify-evidence";

function usage() {
  return [
    "Usage: node .agents/skills/verify/scripts/yoao-docs-verify.mjs <command> [options]",
    "",
    "Commands:",
    "  launch  [--run-id <id>] [--mode dev|preview] [--port <port>] [--base <path>]",
    "  doctor  --run-id <id>",
    "  browser --run-id <id> -- <agent-browser args...>",
    "  cleanup --run-id <id>",
  ].join("\n");
}

function fail(msg) {
  console.error(`[yoao-docs-verify] ${msg}`);
  process.exit(1);
}

function normalizeBase(raw) {
  if (!raw || raw === "/") return "/";
  let base = raw.trim();
  if (!base.startsWith("/")) base = `/${base}`;
  if (!base.endsWith("/")) base = `${base}/`;
  return base;
}

function statePaths(runId) {
  if (!runId || runId === "." || runId === ".." || /[^a-zA-Z0-9._-]/.test(runId)) {
    fail("Invalid --run-id: expected a single directory name using [a-zA-Z0-9._-], not . or ..");
  }
  const dir = join(STATE_ROOT, runId);
  const stateFile = join(dir, "state.json");
  for (const path of [STATE_ROOT, dir, stateFile]) {
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
      fail(`Refusing symlink in verification state: ${path}`);
    }
  }
  return {
    dir,
    stateFile,
    logFile: join(dir, "server.log"),
    evidenceDir: join(EVIDENCE_ROOT, runId),
  };
}

function loadState(runId, { stateFile } = statePaths(runId)) {
  if (!existsSync(stateFile)) {
    fail(`No active verification run found for --run-id "${runId}" (${stateFile} missing)`);
  }
  const state = JSON.parse(readFileSync(stateFile, "utf8"));
  if (
    state?.runId !== runId || state.repoRoot !== REPO_ROOT ||
    state.session !== `yoao-docs-${runId}` || !Number.isSafeInteger(state.pid) || state.pid <= 1
  ) {
    fail(`Refusing mismatched verification state for "${runId}" in ${stateFile}`);
  }
  return state;
}

function getFreePort() {
  return new Promise((resolvePort, rejectPort) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", rejectPort);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => rejectPort(new Error("Unable to allocate TCP port")));
        return;
      }
      const { port } = addr;
      srv.close(() => resolvePort(port));
    });
  });
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killProcessGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    try {
      process.kill(pid, signal);
      return true;
    } catch {
      return false;
    }
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForReady(url, pid, logFile, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "no response yet";
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) {
      const logTail = existsSync(logFile)
        ? readFileSync(logFile, "utf8").split("\n").slice(-30).join("\n")
        : "(no log)";
      throw new Error(`VitePress exited before becoming ready.\n--- server.log ---\n${logTail}`);
    }
    try {
      const res = await fetch(url, { redirect: "manual" });
      if (res.status === 200) {
        const body = await res.text();
        if (body.includes("YOAO") && body.includes("<html")) {
          return { status: res.status, bytes: body.length };
        }
        lastError = `HTTP 200 but unexpected body (${body.length} bytes)`;
      } else {
        lastError = `HTTP ${res.status}`;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await sleep(300);
  }
  const logTail = existsSync(logFile)
    ? readFileSync(logFile, "utf8").split("\n").slice(-30).join("\n")
    : "(no log)";
  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for ${url} (${lastError}).\n--- server.log ---\n${logTail}`,
  );
}

function parseFlagArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--run-id") {
      opts.runId = argv[++i];
    } else if (arg === "--mode") {
      opts.mode = argv[++i];
    } else if (arg === "--port") {
      opts.port = Number(argv[++i]);
    } else if (arg === "--base") {
      opts.base = argv[++i];
    } else if (arg === "-h" || arg === "--help") {
      console.log(usage());
      process.exit(0);
    } else {
      fail(`Unknown option: ${arg}\n${usage()}`);
    }
  }
  return opts;
}

async function cmdLaunch(argv) {
  const opts = parseFlagArgs(argv);
  const runId = opts.runId ?? `${Date.now().toString(36)}-${process.pid}`;
  const paths = statePaths(runId);
  const mode = opts.mode ?? "preview";
  if (mode !== "dev" && mode !== "preview") {
    fail(`--mode must be "dev" or "preview", got "${mode}"`);
  }
  const base = normalizeBase(opts.base ?? process.env.DOCS_BASE ?? "/");
  if (mode === "preview" && !existsSync(join(REPO_ROOT, ".vitepress/dist/index.html"))) {
    fail(
      `Preview mode requires a built site at .vitepress/dist/index.html. ` +
        `Build first with: DOCS_BASE=${base} pnpm exec vitepress build`,
    );
  }

  const port = opts.port ? opts.port : await getFreePort();
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    fail(`Invalid --port "${opts.port}"`);
  }

  mkdirSync(STATE_ROOT, { recursive: true, mode: 0o700 });
  try {
    mkdirSync(paths.dir, { mode: 0o700 });
  } catch (error) {
    if (error.code === "EEXIST") {
      fail(`Scratch already exists for "${runId}". Use a fresh --run-id or clean up its original run.`);
    }
    throw error;
  }
  mkdirSync(paths.evidenceDir, { recursive: true });

  const logFd = openSync(paths.logFile, "w");
  const args = [
    "exec",
    "vitepress",
    mode,
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "--strictPort",
  ];
  const child = spawn("pnpm", args, {
    cwd: REPO_ROOT,
    env: { ...process.env, DOCS_BASE: base },
    detached: true,
    stdio: ["ignore", logFd, logFd],
  });
  closeSync(logFd);
  child.unref();

  const url = `http://127.0.0.1:${port}${base}`;
  const session = `yoao-docs-${runId}`;

  try {
    await waitForReady(url, child.pid, paths.logFile);
  } catch (err) {
    killProcessGroup(child.pid, "SIGTERM");
    await sleep(300);
    if (isPidAlive(child.pid)) killProcessGroup(child.pid, "SIGKILL");
    rmSync(paths.dir, { recursive: true, force: true });
    fail(err instanceof Error ? err.message : String(err));
  }

  const state = {
    runId,
    mode,
    base,
    host: "127.0.0.1",
    port,
    url,
    pid: child.pid,
    session,
    logPath: paths.logFile,
    evidenceDir: paths.evidenceDir,
    repoRoot: REPO_ROOT,
    startedAt: new Date().toISOString(),
  };
  writeFileSync(paths.stateFile, `${JSON.stringify(state, null, 2)}\n`);
  console.log(JSON.stringify(state, null, 2));
}

async function cmdDoctor(argv) {
  const opts = parseFlagArgs(argv);
  if (!opts.runId) fail("doctor requires --run-id <id>");
  const state = loadState(opts.runId);
  const failures = [];

  const pidAlive = isPidAlive(state.pid);
  if (!pidAlive) {
    failures.push(`Server process ${state.pid} is not running`);
  }

  let httpStatus = null;
  let titleMatched = false;
  if (pidAlive) {
    try {
      const res = await fetch(state.url, { redirect: "manual" });
      httpStatus = res.status;
      const html = await res.text();
      titleMatched = res.status === 200 && html.includes("YOAO");
      if (!titleMatched) {
        failures.push(`Expected HTTP 200 with YOAO HTML at ${state.url}, got HTTP ${res.status}`);
      }
    } catch (err) {
      failures.push(`HTTP check failed for ${state.url}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  let agentBrowserVersion = null;
  try {
    agentBrowserVersion = execFileSync("agent-browser", ["--version"], {
      encoding: "utf8",
      timeout: 5_000,
    }).trim();
  } catch {
    failures.push("agent-browser CLI not found on PATH");
  }

  let gitHead = null;
  try {
    gitHead = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      timeout: 5_000,
    }).trim();
  } catch {}

  const assets = {
    hasDist: existsSync(join(REPO_ROOT, ".vitepress/dist/index.html")),
    hasOpenApi: existsSync(join(REPO_ROOT, "public/openapi.json")),
    hasChangelog: existsSync(join(REPO_ROOT, "changelog/index.md")),
    hasLlmsTxt: existsSync(join(REPO_ROOT, "public/llms.txt")),
  };

  const report = {
    ok: failures.length === 0,
    runId: state.runId,
    mode: state.mode,
    base: state.base,
    url: state.url,
    pid: state.pid,
    pidAlive,
    httpStatus,
    titleMatched,
    session: state.session,
    evidenceDir: state.evidenceDir,
    agentBrowserVersion,
    gitHead,
    assets,
    failures,
  };
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

function cmdBrowser(argv) {
  const sep = argv.indexOf("--");
  if (sep === -1) {
    fail("browser requires `--` before agent-browser arguments.\nExample: browser --run-id <id> -- open <url>");
  }
  const flagArgs = argv.slice(0, sep);
  const browserArgs = argv.slice(sep + 1);
  if (browserArgs.length === 0) {
    fail("No agent-browser command provided after `--`");
  }
  const opts = parseFlagArgs(flagArgs);
  if (!opts.runId) fail("browser requires --run-id <id>");
  const state = loadState(opts.runId);

  const res = spawnSync("agent-browser", ["--session", state.session, ...browserArgs], {
    stdio: "inherit",
    cwd: REPO_ROOT,
  });
  process.exit(res.status ?? 1);
}

async function cmdCleanup(argv) {
  const opts = parseFlagArgs(argv);
  if (!opts.runId) fail("cleanup requires --run-id <id>");
  const paths = statePaths(opts.runId);

  const state = existsSync(paths.dir) ? loadState(opts.runId, paths) : null;

  let browserClosed = false;
  if (state) {
    const res = spawnSync("agent-browser", ["--session", state.session, "close"], {
      stdio: "ignore",
      timeout: 10_000,
    });
    browserClosed = res.status === 0;
  }

  let serverStopped = false;
  if (state?.pid && isPidAlive(state.pid)) {
    killProcessGroup(state.pid, "SIGTERM");
    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline && isPidAlive(state.pid)) {
      await sleep(100);
    }
    if (isPidAlive(state.pid)) {
      killProcessGroup(state.pid, "SIGKILL");
      await sleep(200);
    }
    serverStopped = !isPidAlive(state.pid);
  } else {
    serverStopped = true;
  }

  if (state && serverStopped) {
    rmSync(paths.dir, { recursive: true, force: true });
  }

  const evidenceFiles = existsSync(paths.evidenceDir)
    ? readdirSync(paths.evidenceDir)
    : [];

  console.log(
    JSON.stringify(
      {
        ok: serverStopped,
        runId: opts.runId,
        browserClosed,
        serverStopped,
        scratchRemoved: !existsSync(paths.dir),
        evidenceDir: paths.evidenceDir,
        evidenceFilesPreserved: evidenceFiles.length,
      },
      null,
      2,
    ),
  );
  if (!serverStopped) process.exit(1);
}

const [command, ...rest] = process.argv.slice(2);
if (!command || command === "-h" || command === "--help") {
  console.log(usage());
  process.exit(0);
}

switch (command) {
  case "launch":
    await cmdLaunch(rest);
    break;
  case "doctor":
    await cmdDoctor(rest);
    break;
  case "browser":
    cmdBrowser(rest);
    break;
  case "cleanup":
    await cmdCleanup(rest);
    break;
  default:
    fail(`Unknown command "${command}".\n${usage()}`);
}
