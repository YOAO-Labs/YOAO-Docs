import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SYNC_SCRIPT = fileURLToPath(new URL("./sync-generated-docs.sh", import.meta.url));
const BOT_NAME = "github-actions[bot]";
const BOT_EMAIL = "41898282+github-actions[bot]@users.noreply.github.com";

const TRACKED_FILES = [
  ".vitepress/theme/generated/home-stats.generated.json",
  "api/guides/_routes.generated.md",
  "dev/reference/env-vars.md",
  "plugins/official/index.md",
  "plugins/official/trainer/libreyolo.md",
  "plugins/official/trainer/ultralytics-yolo.md",
  "plugins/sdk/javascript.md",
  "plugins/sdk/python.md",
  "user-guide/workbench/hotkeys.generated.md",
  "user-guide/workbench/settings.generated.md",
];

function git(cwd, ...args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test Author",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test Author",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();
}

function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(resolve(abs, ".."), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
}

function createFakeGhScript(binDir) {
  const ghPath = join(binDir, "gh");
  const script = `#!/usr/bin/env python3
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
from zipfile import ZipFile

STATE_PATH = Path(os.environ["MOCK_GH_STATE"])
DOCS_BARE = Path(os.environ["MOCK_DOCS_BARE"])
YOAO_BARE = Path(os.environ["MOCK_YOAO_BARE"])
PLUGINS_BARE = Path(os.environ["MOCK_PLUGINS_BARE"])
REPO = os.environ["GITHUB_REPOSITORY"]
BOT_LOGIN = "github-actions[bot]"
BOT_ID = 41898282


def load_state():
    return json.loads(STATE_PATH.read_text(encoding="utf-8"))


def save_state(state):
    tmp = STATE_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2, sort_keys=True), encoding="utf-8")
    tmp.replace(STATE_PATH)


def git_out(repo, *args):
    return subprocess.check_output(["git", "-C", str(repo), *args], text=True).strip()


def advance_main(state, hook_name):
    actions = state.get("hooks", {}).get(hook_name, [])
    if not actions:
        return
    action = actions.pop(0)
    work = Path(state["scratch_dir"]) / f"advance-{state['next_id']}"
    state["next_id"] += 1
    subprocess.check_call(["git", "clone", "--quiet", str(DOCS_BARE), str(work)])
    subprocess.check_call(["git", "-C", str(work), "checkout", "--quiet", "main"])
    for rel, content in action.get("files", {}).items():
        target = work / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
    subprocess.check_call(["git", "-C", str(work), "add", "-A"])
    env = {
        **os.environ,
        "GIT_AUTHOR_NAME": "Maintainer",
        "GIT_AUTHOR_EMAIL": "maintainer@example.com",
        "GIT_COMMITTER_NAME": "Maintainer",
        "GIT_COMMITTER_EMAIL": "maintainer@example.com",
    }
    subprocess.check_call(
        ["git", "-C", str(work), "commit", "--quiet", "-m", action.get("message", "advance main")],
        env=env,
    )
    subprocess.check_call(["git", "-C", str(work), "push", "--quiet", "origin", "main"])
    new_main = git_out(DOCS_BARE, "rev-parse", "refs/heads/main")
    for pr in state["pulls"]:
        if pr["state"] == "open":
            pr["base"]["sha"] = new_main
            pr["mergeable_state"] = "behind"
    state["events"].append({"hook": hook_name, "new_main": new_main})


def make_receipt_zip(payload):
    buf = io.BytesIO()
    with ZipFile(buf, "w") as zf:
        zf.writestr("docs-validation-receipt.json", json.dumps(payload, indent=2, sort_keys=True) + "\\n")
    data = buf.getvalue()
    return data, "sha256:" + hashlib.sha256(data).hexdigest()


def parse_api_args(args):
    method = None
    fields = {}
    endpoint = None
    i = 0
    jq_expr = None
    while i < len(args):
        arg = args[i]
        if arg in ("-X", "--method"):
            method = args[i + 1]
            i += 2
        elif arg in ("-f", "-F"):
            k, v = args[i + 1].split("=", 1)
            fields[k] = v
            i += 2
        elif arg == "--jq":
            jq_expr = args[i + 1]
            i += 2
        elif arg.startswith("-"):
            i += 1
        else:
            endpoint = arg
            i += 1
    if method is None:
        method = "POST" if fields else "GET"
    return method, endpoint, fields, jq_expr


def emit(data, jq_expr):
    raw = json.dumps(data)
    if jq_expr:
        res = subprocess.run(["jq", "-r", jq_expr], input=raw, text=True, capture_output=True)
        if res.returncode != 0:
            sys.stderr.write(res.stderr)
            sys.exit(res.returncode)
        sys.stdout.write(res.stdout)
    else:
        sys.stdout.write(raw + "\\n")


def main():
    args = sys.argv[1:]
    state = load_state()

    if args and args[0] == "run" and args[1] == "watch":
        run_id = int(args[2])
        run = state["runs"][str(run_id)]
        if run["event"] == "workflow_dispatch":
            advance_main(state, "during_watch")
            save_state(state)
        sys.stdout.write(f"Run Docs validation ({run_id}) completed with '{run['conclusion']}'\\n")
        sys.stdout.flush()
        if run["conclusion"] != "success":
            sys.exit(1)
        return

    if not args or args[0] != "api":
        raise SystemExit(f"Unsupported mock gh invocation: {args}")

    method, endpoint, fields, jq_expr = parse_api_args(args[1:])
    prefix = f"repos/{REPO}/"
    assert endpoint.startswith(prefix), f"Unexpected endpoint: {endpoint}"
    rel = endpoint[len(prefix):]
    path, _, query = rel.partition("?")
    params = {}
    if query:
        for part in query.split("&"):
            k, _, v = part.partition("=")
            params[k] = v

    if path == "git/ref/heads/main" and method == "GET":
        sha = git_out(DOCS_BARE, "rev-parse", "refs/heads/main")
        emit({"object": {"sha": sha, "type": "commit"}}, jq_expr)
        return

    if path == "pulls" and method == "GET":
        pulls = [p for p in state["pulls"] if p["state"] == params.get("state", "open")]
        emit(pulls, jq_expr)
        return

    if path == "pulls" and method == "POST":
        number = state["next_pr"]
        state["next_pr"] += 1
        head_ref = fields["head"]
        head_sha = git_out(DOCS_BARE, "rev-parse", f"refs/heads/{head_ref}")
        base_sha = git_out(DOCS_BARE, "rev-parse", "refs/heads/main")
        pr = {
            "number": number,
            "state": "open",
            "draft": False,
            "title": fields["title"],
            "body": fields.get("body", ""),
            "mergeable": True,
            "mergeable_state": state.get("pr_mergeable_state", "clean"),
            "user": {"login": BOT_LOGIN, "id": BOT_ID},
            "head": {"ref": head_ref, "sha": head_sha, "repo": {"full_name": REPO}},
            "base": {"ref": fields["base"], "sha": base_sha},
        }
        state["pulls"].append(pr)
        state["events"].append({"type": "pr_opened", "number": number, "head": head_sha, "base": base_sha})
        save_state(state)
        emit(pr, jq_expr)
        return

    if path.startswith("pulls/") and method == "GET":
        num = int(path.split("/")[1])
        pr = next(p for p in state["pulls"] if p["number"] == num)
        if state.get("hooks", {}).get("before_ff_push") and pr["mergeable_state"] == "clean":
            state["pull_reads_clean"] = state.get("pull_reads_clean", 0) + 1
            if state["pull_reads_clean"] >= 2:
                advance_main(state, "before_ff_push")
                save_state(state)
                # Return the pre-advance clean snapshot to simulate a real TOCTOU push race!
                stale = dict(pr)
                stale["base"] = dict(pr["base"])
                stale["base"]["sha"] = git_out(DOCS_BARE, "rev-parse", "refs/heads/main~1")
                stale["mergeable_state"] = "clean"
                emit(stale, jq_expr)
                return
        save_state(state)
        emit(pr, jq_expr)
        return

    if path.startswith("pulls/") and method == "PATCH":
        num = int(path.split("/")[1])
        pr = next(p for p in state["pulls"] if p["number"] == num)
        pr["state"] = fields.get("state", pr["state"])
        state["events"].append({"type": "pr_patched", "number": num, "state": pr["state"]})
        save_state(state)
        emit(pr, jq_expr)
        return

    if path.startswith("issues/") and path.endswith("/comments") and method == "POST":
        num = int(path.split("/")[1])
        state["comments"].append({"pr": num, "body": fields["body"]})
        save_state(state)
        emit({"id": len(state["comments"])}, jq_expr)
        return

    if path.startswith("commits/") and path.endswith("/check-runs") and method == "GET":
        sha = path.split("/")[1]
        advance_main(state, "during_gate_poll")
        save_state(state)
        gate_override = state.get("gate_override")
        if gate_override:
            check = gate_override
        else:
            check = {
                "id": 9001,
                "name": "SDK integration",
                "status": "completed",
                "conclusion": "success",
                "external_id": "unrelated",
                "app": {"slug": "yoao-sdk-gate", "owner": {"login": "YOAO-Labs"}},
            }
        runs = [check]
        if not params.get("check_name"):
            runs.append(
                {
                    "id": 9002,
                    "name": "Docs site validation",
                    "status": "completed",
                    "conclusion": "success",
                    "app": {"slug": "github-actions", "owner": {"login": "github"}},
                }
            )
            runs.extend(state.get("extra_check_runs", []))
        emit({"check_runs": runs}, jq_expr)
        return

    if path.startswith("commits/") and path.endswith("/check-suites") and method == "GET":
        suites = state.get("check_suites") or [
            {"id": 1, "app": {"slug": "yoao-sdk-gate"}, "status": "completed", "conclusion": "success", "latest_check_runs_count": 1},
            {"id": 2, "app": {"slug": "github-actions"}, "status": "completed", "conclusion": "success", "latest_check_runs_count": 1},
            {"id": 3, "app": {"slug": "github-actions"}, "status": "completed", "conclusion": "action_required", "latest_check_runs_count": 0},
        ]
        emit({"check_suites": suites}, jq_expr)
        return

    if path.startswith("commits/") and path.endswith("/status") and method == "GET":
        payload = state.get("commit_status_override") or {
            "state": "pending",
            "total_count": len(state.get("commit_statuses", [])),
            "statuses": state.get("commit_statuses", []),
        }
        emit(payload, jq_expr)
        return

    if path.startswith("commits/") and method == "GET":
        sha = path.split("/")[1]
        raw = git_out(DOCS_BARE, "show", "-s", "--format=%H%n%T%n%P%n%ae%n%ce", sha).splitlines()
        parents = [{"sha": p} for p in raw[2].split() if p]
        emit(
            {
                "sha": raw[0],
                "parents": parents,
                "commit": {
                    "tree": {"sha": raw[1]},
                    "author": {"email": raw[3]},
                    "committer": {"email": raw[4]},
                },
            },
            jq_expr,
        )
        return

    if path == "actions/workflows/docs-validate.yml/dispatches" and method == "POST":
        assert "inputs[sdk_ref]" not in fields, "sdk_ref must not be passed to docs-validate.yml"
        ref = fields["ref"]
        head_sha = git_out(DOCS_BARE, "rev-parse", f"refs/heads/{ref}")
        run_id = state["next_run"]
        state["next_run"] += 1
        yoao_ref = fields["inputs[yoao_ref]"]
        plugins_ref = fields["inputs[plugins_ref]"]
        receipt_yoao = state.get("tamper_receipt_yoao_sha") or yoao_ref
        receipt_payload = {
            "docs_sha": head_sha,
            "yoao_sha": receipt_yoao,
            "plugins_sha": plugins_ref,
            "event": "workflow_dispatch",
            "ref": f"refs/heads/{ref}",
            "run_id": run_id,
            "run_attempt": 1,
        }
        zip_bytes, digest = make_receipt_zip(receipt_payload)
        art_id = state["next_artifact"]
        state["next_artifact"] += 1
        art_file = Path(state["scratch_dir"]) / f"artifact-{art_id}.zip"
        art_file.write_bytes(zip_bytes)
        state["artifacts"][str(art_id)] = {
            "id": art_id,
            "run_id": run_id,
            "name": "docs-validation-receipt-1",
            "expired": False,
            "digest": digest,
            "path": str(art_file),
        }
        state["runs"][str(run_id)] = {
            "id": run_id,
            "run_attempt": 1,
            "head_sha": head_sha,
            "head_branch": ref,
            "status": "completed",
            "conclusion": "success",
            "event": "workflow_dispatch",
            "path": ".github/workflows/docs-validate.yml",
            "actor": {"login": BOT_LOGIN, "id": BOT_ID},
            "inputs": {"yoao_ref": yoao_ref, "plugins_ref": plugins_ref},
        }
        state["events"].append({"type": "validate_dispatched", "run_id": run_id, "ref": ref, "head_sha": head_sha, "yoao_ref": yoao_ref, "plugins_ref": plugins_ref})
        save_state(state)
        emit({"workflow_run_id": run_id}, jq_expr)
        return

    if path == "dispatches" and method == "POST":
        assert fields["event_type"] == "docs-synced"
        main_sha = git_out(DOCS_BARE, "rev-parse", "refs/heads/main")
        yoao_default = git_out(YOAO_BARE, "rev-parse", "refs/heads/dev")
        plugins_default = git_out(PLUGINS_BARE, "rev-parse", "refs/heads/main")
        run_id = state["next_run"]
        state["next_run"] += 1
        receipt_payload = {
            "docs_sha": state.get("tamper_post_sync_docs_sha") or main_sha,
            "yoao_sha": yoao_default,
            "plugins_sha": plugins_default,
            "event": "repository_dispatch",
            "ref": "refs/heads/main",
            "run_id": run_id,
            "run_attempt": 1,
        }
        zip_bytes, digest = make_receipt_zip(receipt_payload)
        art_id = state["next_artifact"]
        state["next_artifact"] += 1
        art_file = Path(state["scratch_dir"]) / f"artifact-{art_id}.zip"
        art_file.write_bytes(zip_bytes)
        state["artifacts"][str(art_id)] = {
            "id": art_id,
            "run_id": run_id,
            "name": "docs-validation-receipt-1",
            "expired": False,
            "digest": digest,
            "path": str(art_file),
        }
        state["runs"][str(run_id)] = {
            "id": run_id,
            "run_attempt": 1,
            "head_sha": main_sha,
            "head_branch": "main",
            "status": "completed",
            "conclusion": "success",
            "event": "repository_dispatch",
            "path": ".github/workflows/docs-validate.yml",
            "actor": {"login": BOT_LOGIN, "id": BOT_ID},
        }
        state["events"].append({"type": "docs_synced_dispatched", "run_id": run_id, "main_sha": main_sha, "payload": fields})
        save_state(state)
        emit({}, jq_expr)
        return

    if path == "actions/workflows/docs-validate.yml/runs" and method == "GET":
        runs = [
            r for r in state["runs"].values()
            if (not params.get("event") or r["event"] == params["event"])
            and (not params.get("branch") or r["head_branch"] == params["branch"])
            and (not params.get("head_sha") or r["head_sha"] == params["head_sha"])
        ]
        emit({"workflow_runs": runs}, jq_expr)
        return

    if path.startswith("actions/runs/") and path.endswith("/jobs") and method == "GET":
        run_id = path.split("/")[2]
        run = state["runs"][run_id]
        emit(
            {
                "jobs": [
                    {
                        "name": "Docs site validation",
                        "head_sha": run["head_sha"],
                        "status": "completed",
                        "conclusion": run["conclusion"],
                    }
                ]
            },
            jq_expr,
        )
        return

    if path.startswith("actions/runs/") and path.endswith("/artifacts") and method == "GET":
        run_id = int(path.split("/")[2])
        wanted = params.get("name")
        arts = [
            {k: v for k, v in a.items() if k != "path"}
            for a in state["artifacts"].values()
            if a["run_id"] == run_id and (not wanted or a["name"] == wanted)
        ]
        emit({"artifacts": arts}, jq_expr)
        return

    if path.startswith("actions/artifacts/") and path.endswith("/zip") and method == "GET":
        art_id = path.split("/")[2]
        sys.stdout.buffer.write(Path(state["artifacts"][art_id]["path"]).read_bytes())
        return

    if path.startswith("actions/runs/") and method == "GET":
        run_id = path.split("/")[2]
        emit(state["runs"][run_id], jq_expr)
        return

    raise SystemExit(f"Unhandled mock gh api call: {method} {endpoint} {fields}")


if __name__ == "__main__":
    main()
`;
  writeFileSync(ghPath, script, "utf8");
  chmodSync(ghPath, 0o755);
}

function createHarness(t, opts = {}) {
  const root = mkdtempSync(join(tmpdir(), "yoao-docs-sync-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const binDir = join(root, "bin");
  const scratchDir = join(root, "scratch");
  mkdirSync(binDir, { recursive: true });
  mkdirSync(scratchDir, { recursive: true });
  createFakeGhScript(binDir);

  const docsBare = join(root, "docs.git");
  const yoaoBare = join(root, "yoao.git");
  const pluginsBare = join(root, "plugins.git");
  execFileSync("git", ["init", "--bare", "--initial-branch=main", docsBare]);
  execFileSync("git", ["init", "--bare", "--initial-branch=dev", yoaoBare]);
  execFileSync("git", ["init", "--bare", "--initial-branch=main", pluginsBare]);

  const yoaoWork = join(root, "yoao");
  execFileSync("git", ["clone", "--quiet", yoaoBare, yoaoWork]);
  writeFiles(yoaoWork, { "version.txt": "0.5.0\n" });
  git(yoaoWork, "add", "-A");
  git(yoaoWork, "commit", "-m", "yoao initial");
  git(yoaoWork, "push", "origin", "HEAD:refs/heads/dev");
  const yoaoInitialSha = git(yoaoWork, "rev-parse", "HEAD");

  const pluginsWork = join(root, "plugins");
  execFileSync("git", ["clone", "--quiet", pluginsBare, pluginsWork]);
  writeFiles(pluginsWork, { "catalog.txt": "13\n" });
  git(pluginsWork, "add", "-A");
  git(pluginsWork, "commit", "-m", "plugins initial");
  git(pluginsWork, "push", "origin", "HEAD:refs/heads/main");
  const pluginsInitialSha = git(pluginsWork, "rev-parse", "HEAD");

  const docsWork = join(root, "docs");
  execFileSync("git", ["clone", "--quiet", docsBare, docsWork]);
  const initialTracked = Object.fromEntries(TRACKED_FILES.map((f) => [f, "initial\n"]));
  writeFiles(docsWork, {
    ...initialTracked,
    "README.md": "readme\n",
  });
  git(docsWork, "add", "-A");
  git(docsWork, "commit", "-m", "docs initial");
  git(docsWork, "push", "origin", "HEAD:refs/heads/main");
  const docsInitialSha = git(docsWork, "rev-parse", "HEAD");

  const statePath = join(root, "gh-state.json");
  const state = {
    next_pr: 10,
    next_run: 1000,
    next_artifact: 5000,
    next_id: 1,
    scratch_dir: scratchDir,
    pulls: [],
    runs: {},
    artifacts: {},
    comments: [],
    events: [],
    hooks: opts.hooks ?? {},
    gate_override: opts.gateOverride ?? null,
    pr_mergeable_state: opts.prMergeableState ?? "clean",
    extra_check_runs: opts.extraCheckRuns ?? [],
    check_suites: opts.checkSuites ?? null,
    commit_statuses: opts.commitStatuses ?? [],
    commit_status_override: opts.commitStatusOverride ?? null,
    tamper_receipt_yoao_sha: opts.tamperReceiptYoaoSha ?? null,
    tamper_post_sync_docs_sha: opts.tamperPostSyncDocsSha ?? null,
  };
  writeFileSync(statePath, JSON.stringify(state, null, 2), "utf8");

  const outputPath = join(root, "github-output.txt");
  const summaryPath = join(root, "github-summary.md");
  const receiptPath = join(root, "docs-synced-receipt.json");
  const failurePath = join(root, "docs-sync-failure.json");
  writeFileSync(outputPath, "", "utf8");
  writeFileSync(summaryPath, "", "utf8");

  const defaultGenerateCmd = `
    y=$(cat "$YOAO_REPO_PATH/version.txt")
    p=$(cat "$YOAO_PLUGINS_REPO_PATH/catalog.txt")
    printf 'yoao=%s plugins=%s\\n' "$y" "$p" > plugins/sdk/python.md
  `;

  function runSync(extraEnv = {}) {
    return spawnSync("bash", [SYNC_SCRIPT], {
      cwd: docsWork,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH}`,
        GITHUB_REPOSITORY: "YOAO-Labs/YOAO-Docs",
        GITHUB_SERVER_URL: "https://github.com",
        GITHUB_RUN_ID: "777",
        GITHUB_RUN_ATTEMPT: "1",
        GITHUB_OUTPUT: outputPath,
        GITHUB_STEP_SUMMARY: summaryPath,
        YOAO_REPO_PATH: yoaoWork,
        YOAO_PLUGINS_REPO_PATH: pluginsWork,
        SOURCE_REPO: "yoao-docs-sync",
        SOURCE_REF: "dev",
        DOCS_SYNC_MODE: "auto",
        DOCS_SYNC_MAX_ATTEMPTS: "3",
        DOCS_SYNC_POLL_INTERVAL: "0",
        DOCS_SYNC_GATE_TIMEOUT: "10",
        DOCS_SYNC_DISPATCH_TIMEOUT: "10",
        DOCS_SYNC_RECEIPT_PATH: receiptPath,
        DOCS_SYNC_FAILURE_PATH: failurePath,
        DOCS_SYNC_GENERATE_CMD: defaultGenerateCmd,
        MOCK_GH_STATE: statePath,
        MOCK_DOCS_BARE: docsBare,
        MOCK_YOAO_BARE: yoaoBare,
        MOCK_PLUGINS_BARE: pluginsBare,
        ...extraEnv,
      },
    });
  }

  function readState() {
    return JSON.parse(readFileSync(statePath, "utf8"));
  }

  function writeState(next) {
    writeFileSync(statePath, JSON.stringify(next, null, 2), "utf8");
  }

  function readOutputs() {
    return Object.fromEntries(
      readFileSync(outputPath, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("=", 2)),
    );
  }

  return {
    root,
    docsBare,
    docsWork,
    yoaoBare,
    yoaoWork,
    pluginsBare,
    pluginsWork,
    docsInitialSha,
    yoaoInitialSha,
    pluginsInitialSha,
    receiptPath,
    failurePath,
    summaryPath,
    runSync,
    readState,
    writeState,
    readOutputs,
  };
}

function seedPull(harness, { branch, files, baseSha, userLogin = BOT_NAME, userId = 41898282, authorEmail = BOT_EMAIL, extraHumanCommit = false }) {
  const cloneDir = mkdtempSync(join(harness.root, "seed-pr-"));
  execFileSync("git", ["clone", "--quiet", harness.docsBare, cloneDir]);
  git(cloneDir, "checkout", "--quiet", "-b", branch, baseSha);
  writeFiles(cloneDir, files);
  git(cloneDir, "add", "-A");
  execFileSync("git", ["commit", "--quiet", "-m", "chore(docs): seeded bot sync"], {
    cwd: cloneDir,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: userLogin,
      GIT_AUTHOR_EMAIL: authorEmail,
      GIT_COMMITTER_NAME: userLogin,
      GIT_COMMITTER_EMAIL: authorEmail,
    },
  });
  if (extraHumanCommit) {
    writeFiles(cloneDir, { "README.md": "human edit on bot branch\n" });
    git(cloneDir, "add", "-A");
    execFileSync("git", ["commit", "--quiet", "-m", "human follow-up"], {
      cwd: cloneDir,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Human",
        GIT_AUTHOR_EMAIL: "human@example.com",
        GIT_COMMITTER_NAME: "Human",
        GIT_COMMITTER_EMAIL: "human@example.com",
      },
    });
  }
  const headSha = git(cloneDir, "rev-parse", "HEAD");
  git(cloneDir, "push", "--quiet", "origin", `${headSha}:refs/heads/${branch}`);

  const st = harness.readState();
  const number = st.next_pr++;
  const currentMain = git(harness.docsBare, "rev-parse", "refs/heads/main");
  st.pulls.push({
    number,
    state: "open",
    draft: false,
    title: "chore(docs): seeded PR",
    body: "seeded",
    mergeable_state: currentMain === baseSha ? "clean" : "behind",
    user: { login: userLogin, id: userId },
    head: { ref: branch, sha: headSha, repo: { full_name: "YOAO-Labs/YOAO-Docs" } },
    base: { ref: "main", sha: currentMain },
  });
  harness.writeState(st);
  return { number, headSha, branch };
}

test("no-diff skips PR creation and closes only confirmed stale bot PRs while preserving human PRs", (t) => {
  const h = createHarness(t);
  // Seed an older-base pure bot PR, then advance main so it is strictly behind main.
  const staleBot = seedPull(h, {
    branch: "automation/docs-sync-111-1-a1",
    files: { "plugins/sdk/python.md": "old\n" },
    baseSha: h.docsInitialSha,
  });
  const humanOnBotBranch = seedPull(h, {
    branch: "automation/docs-sync-112-1-a1",
    files: { "plugins/sdk/python.md": "old\n" },
    baseSha: h.docsInitialSha,
    extraHumanCommit: true,
  });
  const humanPr = seedPull(h, {
    branch: "docs/manual-edit",
    files: { "README.md": "manual\n" },
    baseSha: h.docsInitialSha,
    userLogin: "maintainer",
    userId: 7,
    authorEmail: "maintainer@example.com",
  });

  // Advance origin/main to already match generated content.
  const adv = mkdtempSync(join(h.root, "adv-"));
  execFileSync("git", ["clone", "--quiet", h.docsBare, adv]);
  writeFiles(adv, { "plugins/sdk/python.md": "yoao=0.5.0 plugins=13\n" });
  git(adv, "add", "-A");
  git(adv, "commit", "-m", "already synced");
  git(adv, "push", "origin", "main");
  const mainBefore = git(h.docsBare, "rev-parse", "refs/heads/main");

  const res = h.runSync();
  assert.equal(res.status, 0, res.stderr);
  assert.equal(git(h.docsBare, "rev-parse", "refs/heads/main"), mainBefore);
  assert.equal(h.readOutputs().changed, "false");

  const st = h.readState();
  assert.equal(st.events.filter((e) => e.type === "pr_opened").length, 0);
  assert.equal(st.events.filter((e) => e.type === "validate_dispatched").length, 0);
  assert.equal(st.events.filter((e) => e.type === "docs_synced_dispatched").length, 0);

  const byNum = Object.fromEntries(st.pulls.map((p) => [p.number, p.state]));
  assert.equal(byNum[staleBot.number], "closed");
  assert.equal(byNum[humanOnBotBranch.number], "open");
  assert.equal(byNum[humanPr.number], "open");
});

test("dual-source auto refresh generates from latest YOAO & YOAO-Plugins SHAs, fast-forwards, and verifies docs-synced receipt", (t) => {
  const h = createHarness(t);

  // Push new commits to BOTH upstream bare remotes after initial checkout.
  const yPush = mkdtempSync(join(h.root, "ypush-"));
  execFileSync("git", ["clone", "--quiet", h.yoaoBare, yPush]);
  git(yPush, "checkout", "--quiet", "dev");
  writeFiles(yPush, { "version.txt": "0.5.1\n" });
  git(yPush, "add", "-A");
  git(yPush, "commit", "-m", "bump yoao");
  git(yPush, "push", "origin", "dev");
  const expectedYoaoSha = git(yPush, "rev-parse", "HEAD");

  const pPush = mkdtempSync(join(h.root, "ppush-"));
  execFileSync("git", ["clone", "--quiet", h.pluginsBare, pPush]);
  git(pPush, "checkout", "--quiet", "main");
  writeFiles(pPush, { "catalog.txt": "14\n" });
  git(pPush, "add", "-A");
  git(pPush, "commit", "-m", "bump plugins");
  git(pPush, "push", "origin", "main");
  const expectedPluginsSha = git(pPush, "rev-parse", "HEAD");

  const res = h.runSync();
  assert.equal(res.status, 0, res.stderr);

  const outputs = h.readOutputs();
  assert.equal(outputs.changed, "true");
  assert.equal(outputs.yoao_sha, expectedYoaoSha);
  assert.equal(outputs.plugins_sha, expectedPluginsSha);

  const newMain = git(h.docsBare, "rev-parse", "refs/heads/main");
  assert.equal(outputs.synced_sha, newMain);
  assert.equal(
    git(h.docsBare, "show", `${newMain}:plugins/sdk/python.md`),
    "yoao=0.5.1 plugins=14",
  );

  const receipt = JSON.parse(readFileSync(h.receiptPath, "utf8"));
  assert.equal(receipt.event_type, "docs-synced");
  assert.equal(receipt.synced_sha, newMain);
  assert.equal(receipt.yoao_sha, expectedYoaoSha);
  assert.equal(receipt.plugins_sha, expectedPluginsSha);
  assert.equal(receipt.docs_synced_yoao_sha, expectedYoaoSha);
  assert.equal(receipt.docs_synced_plugins_sha, expectedPluginsSha);
  assert.equal(receipt.reused_pr, false);
});

test("repeated identical input reuses existing bot PR without opening a duplicate PR", (t) => {
  const h = createHarness(t);
  const existing = seedPull(h, {
    branch: "automation/docs-sync-555-1-a1",
    files: { "plugins/sdk/python.md": "yoao=0.5.0 plugins=13\n" },
    baseSha: h.docsInitialSha,
  });

  const res = h.runSync();
  assert.equal(res.status, 0, res.stderr);

  const st = h.readState();
  assert.equal(st.events.filter((e) => e.type === "pr_opened").length, 0);
  const validateEvents = st.events.filter((e) => e.type === "validate_dispatched");
  assert.equal(validateEvents.length, 1);
  assert.equal(validateEvents[0].head_sha, existing.headSha);

  const newMain = git(h.docsBare, "rev-parse", "refs/heads/main");
  assert.equal(newMain, existing.headSha);
  const receipt = JSON.parse(readFileSync(h.receiptPath, "utf8"));
  assert.equal(receipt.pr, existing.number);
  assert.equal(receipt.reused_pr, true);
});

test("main advancing mid-validation regenerates on new main, re-validates new commit, closes superseded PR, and never reuses stale check", (t) => {
  const h = createHarness(t, {
    hooks: {
      during_watch: [
        {
          files: { "README.md": "concurrent human doc update\n" },
          message: "human doc update mid-validation",
        },
      ],
    },
  });

  const res = h.runSync();
  assert.equal(res.status, 0, res.stderr);

  const st = h.readState();
  const opened = st.events.filter((e) => e.type === "pr_opened");
  const validated = st.events.filter((e) => e.type === "validate_dispatched");
  assert.equal(opened.length, 2);
  assert.equal(validated.length, 2);
  assert.notEqual(validated[0].head_sha, validated[1].head_sha);

  const byNum = Object.fromEntries(st.pulls.map((p) => [p.number, p.state]));
  assert.equal(byNum[opened[0].number], "closed");

  const newMain = git(h.docsBare, "rev-parse", "refs/heads/main");
  assert.equal(newMain, opened[1].head);
  assert.equal(git(h.docsBare, "show", `${newMain}:README.md`), "concurrent human doc update");
  assert.equal(git(h.docsBare, "show", `${newMain}:plugins/sdk/python.md`), "yoao=0.5.0 plugins=13");

  const receipt = JSON.parse(readFileSync(h.receiptPath, "utf8"));
  assert.equal(receipt.attempt, 2);
  assert.equal(receipt.synced_sha, newMain);
});

test("fast-forward rejection at push time retries cleanly without force-pushing", (t) => {
  const h = createHarness(t, {
    hooks: {
      before_ff_push: [
        {
          files: { "README.md": "last-millisecond main advance\n" },
          message: "toctou race commit",
        },
      ],
    },
  });

  const res = h.runSync();
  assert.equal(res.status, 0, res.stderr);

  const st = h.readState();
  const opened = st.events.filter((e) => e.type === "pr_opened");
  assert.equal(opened.length, 2);
  const byNum = Object.fromEntries(st.pulls.map((p) => [p.number, p.state]));
  assert.equal(byNum[opened[0].number], "closed");

  const newMain = git(h.docsBare, "rev-parse", "refs/heads/main");
  assert.equal(git(h.docsBare, "show", `${newMain}:README.md`), "last-millisecond main advance");
  assert.equal(git(h.docsBare, "show", `${newMain}:plugins/sdk/python.md`), "yoao=0.5.0 plugins=13");
});

test("exceeding retry limit stops with structured failure evidence and retains latest open bot PR", (t) => {
  const h = createHarness(t, {
    hooks: {
      during_gate_poll: [
        { files: { "README.md": "advance 1\n" }, message: "advance 1" },
        { files: { "README.md": "advance 2\n" }, message: "advance 2" },
      ],
    },
  });

  const res = h.runSync({ DOCS_SYNC_MAX_ATTEMPTS: "2" });
  assert.notEqual(res.status, 0);

  const failure = JSON.parse(readFileSync(h.failurePath, "utf8"));
  assert.equal(failure.status, "failed");
  assert.equal(failure.max_attempts, 2);
  assert.equal(failure.attempts.length, 2);
  assert.match(failure.reason, /Exceeded retry limit/);

  const st = h.readState();
  const opened = st.events.filter((e) => e.type === "pr_opened");
  assert.equal(opened.length, 2);
  const byNum = Object.fromEntries(st.pulls.map((p) => [p.number, p.state]));
  assert.equal(byNum[opened[0].number], "closed");
  assert.equal(byNum[opened[1].number], "open");
});

test("refuses fast-forward when validation receipt source SHA does not match", (t) => {
  const h = createHarness(t, {
    tamperReceiptYoaoSha: "f".repeat(40),
  });

  const res = h.runSync();
  assert.notEqual(res.status, 0);
  assert.equal(git(h.docsBare, "rev-parse", "refs/heads/main"), h.docsInitialSha);
  const failure = JSON.parse(readFileSync(h.failurePath, "utf8"));
  assert.match(failure.reason, /did not match commit/);
});

test("pinned mode keeps resolved source SHAs fixed even when upstream default branches advance", (t) => {
  const h = createHarness(t);

  const yPush = mkdtempSync(join(h.root, "ypush-pinned-"));
  execFileSync("git", ["clone", "--quiet", h.yoaoBare, yPush]);
  git(yPush, "checkout", "--quiet", "dev");
  writeFiles(yPush, { "version.txt": "0.6.0\n" });
  git(yPush, "add", "-A");
  git(yPush, "commit", "-m", "newer yoao commit");
  git(yPush, "push", "origin", "dev");

  const res = h.runSync({ DOCS_SYNC_MODE: "pinned" });
  assert.equal(res.status, 0, res.stderr);

  const outputs = h.readOutputs();
  assert.equal(outputs.yoao_sha, h.yoaoInitialSha);
  assert.equal(outputs.plugins_sha, h.pluginsInitialSha);
  const newMain = git(h.docsBare, "rev-parse", "refs/heads/main");
  assert.equal(git(h.docsBare, "show", `${newMain}:plugins/sdk/python.md`), "yoao=0.5.0 plugins=13");
});

test("refuses fast-forward when yoao-sdk-gate reports an unexpected SDK group", (t) => {
  const h = createHarness(t, {
    gateOverride: {
      id: 9002,
      name: "SDK integration",
      status: "completed",
      conclusion: "success",
      external_id: "309:1",
      app: { slug: "yoao-sdk-gate", owner: { login: "YOAO-Labs" } },
    },
  });

  const res = h.runSync();
  assert.notEqual(res.status, 0);
  assert.equal(git(h.docsBare, "rev-parse", "refs/heads/main"), h.docsInitialSha);
  const failure = JSON.parse(readFileSync(h.failurePath, "utf8"));
  assert.match(failure.reason, /unexpected SDK group/);
});

test("fast-forward rejection converges to no-diff and closes superseded PR when main already matches", (t) => {
  const h = createHarness(t, {
    hooks: {
      before_ff_push: [
        {
          files: { "plugins/sdk/python.md": "yoao=0.5.0 plugins=13\n" },
          message: "manual sync landed first",
        },
      ],
    },
  });

  const res = h.runSync();
  assert.equal(res.status, 0, res.stderr);
  assert.equal(h.readOutputs().changed, "false");

  const st = h.readState();
  const opened = st.events.filter((e) => e.type === "pr_opened");
  assert.equal(opened.length, 1);
  const byNum = Object.fromEntries(st.pulls.map((p) => [p.number, p.state]));
  assert.equal(byNum[opened[0].number], "closed");
  assert.equal(st.events.filter((e) => e.type === "docs_synced_dispatched").length, 0);
});

test("propagates post-sync docs-synced receipt verification failure and writes failure evidence", (t) => {
  const h = createHarness(t, {
    tamperPostSyncDocsSha: "e".repeat(40),
  });

  const res = h.runSync();
  assert.notEqual(res.status, 0);
  const failure = JSON.parse(readFileSync(h.failurePath, "utf8"));
  assert.equal(failure.status, "failed");
  assert.match(failure.reason, /docs-synced/);
  const outputs = h.readOutputs();
  assert.notEqual(outputs.changed, "true");
});

test("allows unstable bot PR only when caused solely by untriggered zero-run github-actions check suites", (t) => {
  const h = createHarness(t, {
    prMergeableState: "unstable",
  });

  const res = h.runSync();
  assert.equal(res.status, 0, res.stderr);
  assert.equal(h.readOutputs().changed, "true");
  const newMain = git(h.docsBare, "rev-parse", "refs/heads/main");
  assert.notEqual(newMain, h.docsInitialSha);
});

test("refuses unstable bot PR when any actual check run failed", (t) => {
  const h = createHarness(t, {
    prMergeableState: "unstable",
    extraCheckRuns: [
      {
        id: 9003,
        name: "Optional lint",
        status: "completed",
        conclusion: "failure",
        app: { slug: "github-actions", owner: { login: "github" } },
      },
    ],
  });

  const res = h.runSync();
  assert.notEqual(res.status, 0);
  assert.equal(git(h.docsBare, "rev-parse", "refs/heads/main"), h.docsInitialSha);
  const failure = JSON.parse(readFileSync(h.failurePath, "utf8"));
  assert.match(failure.reason, /mergeable_state=unstable/);
});

test("refuses unstable bot PR when aggregate commit status reports failure beyond first page", (t) => {
  const h = createHarness(t, {
    prMergeableState: "unstable",
    commitStatusOverride: {
      state: "failure",
      total_count: 31,
      statuses: [{ context: "ci/ok", state: "success" }],
    },
  });

  const res = h.runSync();
  assert.notEqual(res.status, 0);
  assert.equal(git(h.docsBare, "rev-parse", "refs/heads/main"), h.docsInitialSha);
  const failure = JSON.parse(readFileSync(h.failurePath, "utf8"));
  assert.match(failure.reason, /mergeable_state=unstable/);
});
