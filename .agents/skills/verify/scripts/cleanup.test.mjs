import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const helper = fileURLToPath(new URL("./yoao-docs-verify.mjs", import.meta.url));
const stateRoot = "/tmp/yoao-docs-verify";

function expectRefusal(runId, reason, fixture) {
  // A regression must never let the cleanup subprocess write outside this test's directory.
  const permissions = ["--experimental-permission", `--allow-fs-read=${dirname(helper)}`];
  if (fixture) permissions.push(`--allow-fs-read=${stateRoot}`, `--allow-fs-write=${fixture}`);
  const result = spawnSync(process.execPath, [...permissions, helper, "cleanup", "--run-id", runId], {
    encoding: "utf8",
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, reason);
}

test("cleanup rejects non-child run IDs before accessing the filesystem", () => {
  for (const runId of [".", "..", "nested/run", "/absolute"]) {
    expectRefusal(runId, /Invalid --run-id/);
  }
});

test("cleanup preserves unregistered, mismatched and symlinked run state", (t) => {
  mkdirSync(stateRoot, { recursive: true, mode: 0o700 });
  const dir = mkdtempSync(join(stateRoot, "cleanup-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const runId = basename(dir);
  const marker = join(dir, "keep");
  const stateFile = join(dir, "state.json");
  writeFileSync(marker, "unrelated");
  expectRefusal(runId, /No active verification run/, dir);

  writeFileSync(stateFile, JSON.stringify({ runId, repoRoot: dir, session: `yoao-docs-${runId}`, pid: 2147483647 }));
  expectRefusal(runId, /mismatched verification state/, dir);
  rmSync(stateFile);
  symlinkSync(marker, stateFile);
  expectRefusal(runId, /Refusing symlink/, dir);
  assert.equal(readFileSync(marker, "utf8"), "unrelated");
});
