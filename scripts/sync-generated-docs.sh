#!/usr/bin/env bash
set -euo pipefail

: "${GITHUB_REPOSITORY:?}"
: "${YOAO_REPO_PATH:?}"
: "${YOAO_PLUGINS_REPO_PATH:?}"

GITHUB_SERVER_URL="${GITHUB_SERVER_URL:-https://github.com}"
GITHUB_RUN_ID="${GITHUB_RUN_ID:-0}"
GITHUB_RUN_ATTEMPT="${GITHUB_RUN_ATTEMPT:-1}"
GITHUB_STEP_SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/null}"
GITHUB_OUTPUT="${GITHUB_OUTPUT:-/dev/null}"
SOURCE_REPO="${SOURCE_REPO:-manual}"
SOURCE_REF="${SOURCE_REF:-dev}"
DOCS_SYNC_MODE="${DOCS_SYNC_MODE:-auto}"
DOCS_SYNC_MAX_ATTEMPTS="${DOCS_SYNC_MAX_ATTEMPTS:-3}"
DOCS_SYNC_POLL_INTERVAL="${DOCS_SYNC_POLL_INTERVAL:-15}"
DOCS_SYNC_GATE_TIMEOUT="${DOCS_SYNC_GATE_TIMEOUT:-900}"
DOCS_SYNC_DISPATCH_TIMEOUT="${DOCS_SYNC_DISPATCH_TIMEOUT:-180}"
DOCS_SYNC_RECEIPT_PATH="${DOCS_SYNC_RECEIPT_PATH:-${RUNNER_TEMP:-/tmp}/docs-synced-receipt.json}"
DOCS_SYNC_FAILURE_PATH="${DOCS_SYNC_FAILURE_PATH:-${RUNNER_TEMP:-/tmp}/docs-sync-failure.json}"

BOT_LOGIN="github-actions[bot]"
BOT_ID="41898282"
BOT_EMAIL="41898282+github-actions[bot]@users.noreply.github.com"
BRANCH_PREFIX="automation/docs-sync-"
API="repos/$GITHUB_REPOSITORY"

TRACKED_GENERATED_FILES=(
  .vitepress/theme/generated/home-stats.generated.json
  api/guides/_routes.generated.md
  dev/reference/env-vars.md
  plugins/official/index.md
  plugins/official/trainer/libreyolo.md
  plugins/official/trainer/ultralytics-yolo.md
  plugins/sdk/javascript.md
  plugins/sdk/python.md
  user-guide/workbench/hotkeys.generated.md
  user-guide/workbench/settings.generated.md
)

if ! [[ "$DOCS_SYNC_MAX_ATTEMPTS" =~ ^[1-9][0-9]*$ ]]; then
  echo "::error::DOCS_SYNC_MAX_ATTEMPTS must be a positive integer, got: $DOCS_SYNC_MAX_ATTEMPTS" >&2
  exit 1
fi
if [[ "$DOCS_SYNC_MODE" != "auto" && "$DOCS_SYNC_MODE" != "pinned" ]]; then
  echo "::error::DOCS_SYNC_MODE must be 'auto' or 'pinned', got: $DOCS_SYNC_MODE" >&2
  exit 1
fi

is_sha() {
  [[ "${1:-}" =~ ^[a-f0-9]{40}$ ]]
}

require_sha() {
  if ! is_sha "${1:-}"; then
    echo "::error::Expected 40-hex commit SHA for $2, got: ${1:-<empty>}" >&2
    exit 1
  fi
}

write_output() {
  printf '%s=%s\n' "$1" "$2" >> "$GITHUB_OUTPUT"
}

write_summary() {
  printf '%s\n' "$1" >> "$GITHUB_STEP_SUMMARY"
}

write_json_atomic() {
  local target="$1"
  local tmp="${target}.tmp.$$"
  mkdir -p "$(dirname "$target")"
  cat > "$tmp"
  mv -f "$tmp" "$target"
}

remote_main_sha() {
  local sha
  sha=$(gh api "$API/git/ref/heads/main" --jq .object.sha)
  require_sha "$sha" "origin/main"
  printf '%s\n' "$sha"
}

PINNED_YOAO_SHA=""
PINNED_PLUGINS_SHA=""

resolve_and_verify_sources() {
  if [[ "$DOCS_SYNC_MODE" == "auto" ]]; then
    if git -C "$YOAO_REPO_PATH" remote get-url origin >/dev/null 2>&1; then
      git -C "$YOAO_REPO_PATH" fetch --quiet origin dev
      git -C "$YOAO_REPO_PATH" checkout --quiet --force --detach FETCH_HEAD
    fi
    if git -C "$YOAO_PLUGINS_REPO_PATH" remote get-url origin >/dev/null 2>&1; then
      git -C "$YOAO_PLUGINS_REPO_PATH" fetch --quiet origin main
      git -C "$YOAO_PLUGINS_REPO_PATH" checkout --quiet --force --detach FETCH_HEAD
    fi
  fi

  local y_sha p_sha
  y_sha=$(git -C "$YOAO_REPO_PATH" rev-parse HEAD)
  p_sha=$(git -C "$YOAO_PLUGINS_REPO_PATH" rev-parse HEAD)
  require_sha "$y_sha" "YOAO_REPO_PATH HEAD"
  require_sha "$p_sha" "YOAO_PLUGINS_REPO_PATH HEAD"

  if [[ "$DOCS_SYNC_MODE" == "pinned" ]]; then
    if [[ -z "$PINNED_YOAO_SHA" ]]; then
      PINNED_YOAO_SHA="$y_sha"
      PINNED_PLUGINS_SHA="$p_sha"
    elif [[ "$y_sha" != "$PINNED_YOAO_SHA" || "$p_sha" != "$PINNED_PLUGINS_SHA" ]]; then
      echo "::error::Pinned source checkouts drifted (YOAO: $y_sha vs $PINNED_YOAO_SHA, YOAO-Plugins: $p_sha vs $PINNED_PLUGINS_SHA)." >&2
      exit 1
    fi
  fi

  YOAO_SHA="$y_sha"
  PLUGINS_SHA="$p_sha"
}

verify_local_sources() {
  local expected_yoao="$1"
  local expected_plugins="$2"
  local current_yoao current_plugins
  current_yoao=$(git -C "$YOAO_REPO_PATH" rev-parse HEAD)
  current_plugins=$(git -C "$YOAO_PLUGINS_REPO_PATH" rev-parse HEAD)
  if [[ "$current_yoao" != "$expected_yoao" || "$current_plugins" != "$expected_plugins" ]]; then
    echo "::error::Source checkouts changed before fast-forward (YOAO: $current_yoao vs $expected_yoao; YOAO-Plugins: $current_plugins vs $expected_plugins)." >&2
    return 1
  fi
}

generate_tracked_docs() {
  if [[ -n "${DOCS_SYNC_GENERATE_CMD:-}" ]]; then
    bash -c "$DOCS_SYNC_GENERATE_CMD"
  else
    pnpm gen:plugins
    pnpm gen
    pnpm gen:env-vars
    python3 scripts/generate-training-reference.py
  fi
}

list_pure_bot_prs() {
  local pulls_json
  pulls_json=$(gh api "$API/pulls?state=open&base=main&per_page=100")
  local candidates
  candidates=$(jq -r \
    --arg repo "$GITHUB_REPOSITORY" \
    --arg prefix "$BRANCH_PREFIX" \
    --arg bot_login "$BOT_LOGIN" \
    --argjson bot_id "$BOT_ID" '
    [.[] | select(
      .state == "open" and
      .draft == false and
      .base.ref == "main" and
      (.head.repo.full_name // "") == $repo and
      (.head.ref | startswith($prefix)) and
      ((.user.login // "") == $bot_login or (.user.id // 0) == $bot_id)
    )]
    | sort_by(.number) | reverse[]
    | [.number, .head.ref, .head.sha, .base.sha] | @tsv' <<< "$pulls_json")

  [[ -z "$candidates" ]] && return 0

  local pr_num pr_branch pr_head pr_base commit_json parent_and_tree parent_sha tree_sha
  while IFS=$'\t' read -r pr_num pr_branch pr_head pr_base; do
    [[ -z "$pr_num" ]] && continue
    is_sha "$pr_head" || continue
    is_sha "$pr_base" || continue
    commit_json=$(gh api "$API/commits/$pr_head" 2>/dev/null) || continue
    parent_and_tree=$(jq -r \
      --arg head "$pr_head" \
      --arg email "$BOT_EMAIL" '
      if .sha == $head and
         (.parents | length) == 1 and
         (.commit.author.email // "") == $email and
         (.commit.committer.email // "") == $email
      then [.parents[0].sha, .commit.tree.sha] | @tsv
      else empty end' <<< "$commit_json")
    [[ -z "$parent_and_tree" ]] && continue
    IFS=$'\t' read -r parent_sha tree_sha <<< "$parent_and_tree"
    if is_sha "$parent_sha" && is_sha "$tree_sha"; then
      printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$pr_num" "$pr_branch" "$pr_head" "$parent_sha" "$pr_base" "$tree_sha"
    fi
  done <<< "$candidates"
}

CREATED_PRS=()

is_created_this_run() {
  local needle="$1"
  local item
  for item in ${CREATED_PRS[@]+"${CREATED_PRS[@]}"}; do
    if [[ "$item" == "$needle" ]]; then
      return 0
    fi
  done
  return 1
}

close_superseded_pr() {
  local old_pr="$1"
  local old_branch="$2"
  local old_head="$3"
  local reason="$4"

  local live_pull
  live_pull=$(gh api "$API/pulls/$old_pr" 2>/dev/null) || return 0
  if ! jq -e \
    --arg head "$old_head" \
    --arg branch "$old_branch" '
    .state == "open" and .head.sha == $head and .head.ref == $branch' <<< "$live_pull" >/dev/null; then
    return 0
  fi

  gh api "$API/issues/$old_pr/comments" -f body="$reason" >/dev/null
  gh api -X PATCH "$API/pulls/$old_pr" -f state=closed >/dev/null
  git push --force-with-lease="refs/heads/$old_branch:$old_head" origin ":refs/heads/$old_branch" >/dev/null 2>&1 || true
  write_summary "Closed confirmed superseded bot PR #$old_pr ($old_branch): $reason"
}

close_confirmed_superseded_bot_prs() {
  local keep_pr="$1"
  local ancestor_ref="$2"
  local include_equal_base="$3"
  local reason="$4"

  local bot_prs
  bot_prs=$(list_pure_bot_prs)
  [[ -z "$bot_prs" ]] && return 0

  local old_pr old_branch old_head old_parent _pr_base _tree
  while IFS=$'\t' read -r old_pr old_branch old_head old_parent _pr_base _tree; do
    [[ -z "$old_pr" ]] && continue
    [[ "$old_pr" == "$keep_pr" ]] && continue

    local confirmed="false"
    if is_created_this_run "$old_pr"; then
      confirmed="true"
    else
      if ! git cat-file -e "${old_parent}^{commit}" 2>/dev/null; then
        git fetch --quiet origin "$old_parent" 2>/dev/null || true
      fi
      if git cat-file -e "${old_parent}^{commit}" 2>/dev/null && git merge-base --is-ancestor "$old_parent" "$ancestor_ref" 2>/dev/null; then
        if [[ "$include_equal_base" == "true" || "$old_parent" != "$ancestor_ref" ]]; then
          confirmed="true"
        fi
      fi
    fi

    if [[ "$confirmed" == "true" ]]; then
      close_superseded_pr "$old_pr" "$old_branch" "$old_head" "$reason"
    fi
  done <<< "$bot_prs"
}

verify_validation_run_and_receipt() {
  local run_id="$1"
  local expected_event="$2"
  local expected_docs_sha="$3"
  local expected_branch="$4"
  local expected_yoao_sha="$5"
  local expected_plugins_sha="$6"

  local run_json
  if ! run_json=$(gh api "$API/actions/runs/$run_id"); then
    echo "::error::Failed to fetch Docs validation run $run_id." >&2
    return 1
  fi
  if ! jq -e \
    --arg sha "$expected_docs_sha" \
    --arg branch "$expected_branch" \
    --arg event "$expected_event" \
    --arg bot_login "$BOT_LOGIN" \
    --argjson bot_id "$BOT_ID" '
    .head_sha == $sha and
    .head_branch == $branch and
    .status == "completed" and
    .conclusion == "success" and
    .event == $event and
    .path == ".github/workflows/docs-validate.yml" and
    ($event != "repository_dispatch" or (.actor.login // "") == $bot_login or (.actor.id // 0) == $bot_id)
  ' <<< "$run_json" >/dev/null; then
    echo "::error::Docs validation run $run_id failed identity or conclusion verification." >&2
    return 1
  fi

  local run_attempt
  run_attempt=$(jq -r '.run_attempt // 1' <<< "$run_json")
  if ! [[ "$run_attempt" =~ ^[1-9][0-9]*$ ]]; then
    echo "::error::Invalid run_attempt for Docs validation run $run_id: $run_attempt" >&2
    return 1
  fi

  local jobs_json
  if ! jobs_json=$(gh api "$API/actions/runs/$run_id/attempts/$run_attempt/jobs?per_page=100"); then
    echo "::error::Failed to fetch jobs for Docs validation run $run_id attempt $run_attempt." >&2
    return 1
  fi
  if ! jq -e \
    --arg sha "$expected_docs_sha" '
    [.jobs[] | select(
      .name == "Docs site validation" and
      .head_sha == $sha and
      .status == "completed" and
      .conclusion == "success"
    )] | length == 1' <<< "$jobs_json" >/dev/null; then
    echo "::error::Docs site validation job did not pass for run $run_id attempt $run_attempt on $expected_docs_sha." >&2
    return 1
  fi

  local artifact_name="docs-validation-receipt-$run_attempt"
  local artifacts_json art_id art_digest
  if ! artifacts_json=$(gh api "$API/actions/runs/$run_id/artifacts?name=$artifact_name"); then
    echo "::error::Failed to list artifacts for Docs validation run $run_id." >&2
    return 1
  fi
  art_id=$(jq -r \
    --arg name "$artifact_name" '
    [.artifacts[] | select(.name == $name and .expired == false)]
    | if length == 1 then .[0].id else empty end' <<< "$artifacts_json")
  if ! [[ "$art_id" =~ ^[1-9][0-9]*$ ]]; then
    echo "::error::Missing or ambiguous $artifact_name artifact for run $run_id." >&2
    return 1
  fi
  art_digest=$(jq -r \
    --arg name "$artifact_name" '
    [.artifacts[] | select(.name == $name and .expired == false)][0].digest // ""' <<< "$artifacts_json")

  local zip_tmp
  zip_tmp=$(mktemp "${TMPDIR:-/tmp}/docs-val-receipt.XXXXXX.zip")
  if ! gh api "$API/actions/artifacts/$art_id/zip" > "$zip_tmp"; then
    rm -f "$zip_tmp"
    echo "::error::Failed to download $artifact_name artifact $art_id." >&2
    return 1
  fi

  local verified_line
  if ! verified_line=$(python3 - "$zip_tmp" "$art_digest" "$expected_event" "$expected_docs_sha" "$run_id" "$run_attempt" "$expected_yoao_sha" "$expected_plugins_sha" <<'PY'
import hashlib
import json
import re
import sys
from pathlib import Path
from zipfile import ZipFile

zip_path, digest, event, docs_sha, run_id, run_attempt, exp_yoao, exp_plugins = sys.argv[1:]
raw = Path(zip_path).read_bytes()
if digest:
    actual = "sha256:" + hashlib.sha256(raw).hexdigest()
    if actual != digest:
        raise SystemExit(f"Receipt archive digest mismatch: {actual} != {digest}")

sha_re = re.compile(r"^[a-f0-9]{40}$")
with ZipFile(zip_path) as archive:
    names = archive.namelist()
    if names != ["docs-validation-receipt.json"]:
        raise SystemExit(f"Unexpected receipt archive entries: {names}")
    info = archive.getinfo("docs-validation-receipt.json")
    if info.file_size <= 0 or info.file_size > 65536:
        raise SystemExit(f"Invalid receipt size: {info.file_size}")
    receipt = json.loads(archive.read("docs-validation-receipt.json").decode("utf-8"))

if receipt.get("docs_sha") != docs_sha:
    raise SystemExit(f"Receipt docs_sha mismatch: {receipt.get('docs_sha')} != {docs_sha}")
if receipt.get("event") != event:
    raise SystemExit(f"Receipt event mismatch: {receipt.get('event')} != {event}")
if receipt.get("run_id") != int(run_id) or receipt.get("run_attempt") != int(run_attempt):
    raise SystemExit(f"Receipt run mismatch: {receipt.get('run_id')}/{receipt.get('run_attempt')} != {run_id}/{run_attempt}")

yoao_sha = receipt.get("yoao_sha", "")
plugins_sha = receipt.get("plugins_sha", "")
if not sha_re.fullmatch(str(yoao_sha)) or not sha_re.fullmatch(str(plugins_sha)):
    raise SystemExit(f"Invalid source SHAs in receipt: yoao={yoao_sha!r}, plugins={plugins_sha!r}")

if event == "workflow_dispatch":
    if yoao_sha != exp_yoao or plugins_sha != exp_plugins:
        raise SystemExit(
            f"Receipt source SHA mismatch: got ({yoao_sha}, {plugins_sha}), expected ({exp_yoao}, {exp_plugins})"
        )
elif event == "repository_dispatch":
    if receipt.get("ref") != "refs/heads/main":
        raise SystemExit(f"docs-synced receipt ref mismatch: {receipt.get('ref')!r}")

print(f"{yoao_sha}\t{plugins_sha}\t{run_attempt}")
PY
  ); then
    rm -f "$zip_tmp"
    echo "::error::Docs validation receipt verification failed for run $run_id." >&2
    return 1
  fi
  rm -f "$zip_tmp"
  printf '%s\n' "$verified_line"
}

check_sdk_gate_status() {
  local sha="$1"
  gh api "$API/commits/$sha/check-runs?check_name=SDK%20integration&filter=latest" --jq '
    [.check_runs[] | select(.app.slug == "yoao-sdk-gate" and .app.owner.login == "YOAO-Labs")]
    | if length == 0 then "pending"
      else max_by(.id)
        | if .status != "completed" then "pending"
          elif .external_id != "unrelated" then "unexpected SDK group"
          else .conclusion end
      end'
}

check_bot_unstable_safe() {
  local sha="$1"
  local pull_json="$2"
  if ! jq -e '.mergeable == true and .mergeable_state == "unstable"' <<< "$pull_json" >/dev/null; then
    return 1
  fi
  local runs_json suites_json status_json
  if ! runs_json=$(gh api "$API/commits/$sha/check-runs?per_page=100"); then
    return 1
  fi
  if ! jq -e '
    ((.total_count // (.check_runs | length)) == (.check_runs | length)) and
    (.check_runs | length) >= 2 and
    ([.check_runs[] | select(.name == "SDK integration" and .app.slug == "yoao-sdk-gate" and .app.owner.login == "YOAO-Labs" and .status == "completed" and .conclusion == "success" and .external_id == "unrelated")] | length) >= 1 and
    ([.check_runs[] | select(.name == "Docs site validation" and .app.slug == "github-actions" and .status == "completed" and .conclusion == "success")] | length) >= 1 and
    (.check_runs | all(.status == "completed" and (.conclusion == "success" or .conclusion == "neutral" or .conclusion == "skipped")))
  ' <<< "$runs_json" >/dev/null; then
    return 1
  fi
  if ! suites_json=$(gh api "$API/commits/$sha/check-suites?per_page=100"); then
    return 1
  fi
  if ! jq -e '
    ((.total_count // (.check_suites | length)) == (.check_suites | length)) and
    (.check_suites | length) >= 1 and
    (.check_suites | all(
      .status == "completed" and (
        .conclusion == "success" or
        .conclusion == "neutral" or
        .conclusion == "skipped" or
        (.app.slug == "github-actions" and .conclusion == "action_required" and (.latest_check_runs_count // 0) == 0)
      )
    ))
  ' <<< "$suites_json" >/dev/null; then
    return 1
  fi
  if ! status_json=$(gh api "$API/commits/$sha/status"); then
    return 1
  fi
  if ! jq -e '
    (((.total_count // (.statuses | length)) == 0) and ((.statuses // []) | length == 0)) or
    (.state == "success" and ((.total_count // (.statuses | length)) == (.statuses | length)) and ((.statuses // []) | all(.state == "success")))
  ' <<< "$status_json" >/dev/null; then
    return 1
  fi
  return 0
}

dispatch_and_verify_docs_synced() {
  local synced_sha="$1"
  local yoao_sha="$2"
  local plugins_sha="$3"

  local before_ids
  before_ids=$(gh api "$API/actions/workflows/docs-validate.yml/runs?event=repository_dispatch&branch=main&head_sha=$synced_sha&per_page=20" \
    --jq '[.workflow_runs[].id] | @csv' 2>/dev/null || echo "")

  if ! gh api "$API/dispatches" \
    -f event_type=docs-synced \
    -f "client_payload[synced_sha]=$synced_sha" \
    -f "client_payload[yoao_sha]=$yoao_sha" \
    -f "client_payload[plugins_sha]=$plugins_sha" >/dev/null; then
    echo "::error::Failed to dispatch docs-synced event for main@$synced_sha." >&2
    return 1
  fi

  local deadline=$((SECONDS + DOCS_SYNC_DISPATCH_TIMEOUT))
  local synced_run=""
  while :; do
    local runs_json
    if ! runs_json=$(gh api "$API/actions/workflows/docs-validate.yml/runs?event=repository_dispatch&branch=main&head_sha=$synced_sha&per_page=20"); then
      echo "::error::Failed to list docs-synced validation runs for main@$synced_sha." >&2
      return 1
    fi
    synced_run=$(jq -r \
      --arg sha "$synced_sha" \
      --arg bot_login "$BOT_LOGIN" \
      --argjson bot_id "$BOT_ID" \
      --arg before ",${before_ids}," '
      [.workflow_runs[] | select(
        .head_sha == $sha and
        .head_branch == "main" and
        .event == "repository_dispatch" and
        .path == ".github/workflows/docs-validate.yml" and
        ((.actor.login // "") == $bot_login or (.actor.id // 0) == $bot_id) and
        (.id as $id | ($before | contains("," + ($id | tostring) + ",")) | not)
      )]
      | sort_by(.id) | last | .id // empty' <<< "$runs_json")
    if [[ -n "$synced_run" ]]; then
      break
    fi
    if (( SECONDS >= deadline )); then
      echo "::error::Timed out waiting for docs-synced Docs validation run on main@$synced_sha." >&2
      return 1
    fi
    sleep "$DOCS_SYNC_POLL_INTERVAL"
  done

  write_summary "[Post-sync docs-synced validation]($GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$synced_run)"
  if ! gh run watch "$synced_run" --exit-status --compact --interval "$DOCS_SYNC_POLL_INTERVAL" >&2; then
    echo "::error::Post-sync docs-synced Docs validation run $synced_run failed." >&2
    return 1
  fi
  local verified_line
  if ! verified_line=$(verify_validation_run_and_receipt "$synced_run" "repository_dispatch" "$synced_sha" "main" "" ""); then
    return 1
  fi
  printf '%s\t%s\n' "$synced_run" "$verified_line"
}

ATTEMPT_LOG_FILE=$(mktemp "${TMPDIR:-/tmp}/docs-sync-attempts.XXXXXX.jsonl")
cleanup_tmp() {
  rm -f "$ATTEMPT_LOG_FILE"
}
trap cleanup_tmp EXIT

record_attempt() {
  python3 - "$ATTEMPT_LOG_FILE" "$@" <<'PY'
import json
import sys
from pathlib import Path

log_path = Path(sys.argv[1])
entry = {
    "attempt": int(sys.argv[2]),
    "base_sha": sys.argv[3],
    "pr": int(sys.argv[4]) if sys.argv[4] else None,
    "branch": sys.argv[5] or None,
    "head_sha": sys.argv[6] or None,
    "reused_pr": sys.argv[7] == "true",
    "yoao_sha": sys.argv[8],
    "plugins_sha": sys.argv[9],
    "validation_run_id": int(sys.argv[10]) if sys.argv[10] else None,
    "outcome": sys.argv[11],
    "reason": sys.argv[12],
}
with log_path.open("a", encoding="utf-8") as fh:
    fh.write(json.dumps(entry, sort_keys=True) + "\n")
PY
}

emit_failure_and_exit() {
  local reason="$1"
  python3 - "$ATTEMPT_LOG_FILE" "$reason" "$DOCS_SYNC_MAX_ATTEMPTS" "$GITHUB_REPOSITORY" "$GITHUB_RUN_ID" "$GITHUB_RUN_ATTEMPT" <<'PY' | write_json_atomic "$DOCS_SYNC_FAILURE_PATH"
import json
import sys
from pathlib import Path

log_path, reason, max_attempts, repo, run_id, run_attempt = sys.argv[1:]
attempts = [
    json.loads(line)
    for line in Path(log_path).read_text(encoding="utf-8").splitlines()
    if line.strip()
]
payload = {
    "schema_version": 1,
    "status": "failed",
    "repository": repo,
    "run_id": run_id,
    "run_attempt": run_attempt,
    "max_attempts": int(max_attempts),
    "reason": reason,
    "attempts": attempts,
}
print(json.dumps(payload, indent=2, sort_keys=True))
PY
  write_summary "### Docs sync failed"
  write_summary "- Reason: $reason"
  write_summary "- Failure evidence: \`$DOCS_SYNC_FAILURE_PATH\`"
  echo "::error::Docs sync failed: $reason" >&2
  exit 1
}

LAST_REASON=""
attempt=1
while (( attempt <= DOCS_SYNC_MAX_ATTEMPTS )); do
  git fetch --quiet origin main
  git checkout --quiet --force --detach origin/main
  base=$(git rev-parse HEAD)
  require_sha "$base" "origin/main"

  resolve_and_verify_sources
  yoao_sha="$YOAO_SHA"
  plugins_sha="$PLUGINS_SHA"

  generate_tracked_docs

  git add -u -- "${TRACKED_GENERATED_FILES[@]}"
  if ! git diff --quiet || [[ -n "$(git ls-files --others --exclude-standard)" ]]; then
    record_attempt "$attempt" "$base" "" "" "" "false" "$yoao_sha" "$plugins_sha" "" "failed" "unexpected changes outside generated documentation"
    emit_failure_and_exit "Unexpected changes outside generated documentation on base $base."
  fi

  if git diff --cached --quiet; then
    close_confirmed_superseded_bot_prs "" "$base" "false" \
      "Superseded: origin/main ($base) already matches generated docs for YOAO@$yoao_sha and YOAO-Plugins@$plugins_sha."
    record_attempt "$attempt" "$base" "" "" "" "false" "$yoao_sha" "$plugins_sha" "" "no_diff" "generated docs already up to date"
    write_output "changed" "false"
    write_output "synced_sha" "$base"
    write_output "yoao_sha" "$yoao_sha"
    write_output "plugins_sha" "$plugins_sha"
    write_summary "No generated documentation changes on \`main@$base\` (\`YOAO@$yoao_sha\`, \`YOAO-Plugins@$plugins_sha\`)."
    exit 0
  fi

  tree_sha=$(git write-tree)
  require_sha "$tree_sha" "generated tree"

  pr=""
  branch=""
  head=""
  reused="false"

  bot_prs=$(list_pure_bot_prs)
  if [[ -n "$bot_prs" ]]; then
    while IFS=$'\t' read -r cand_pr cand_branch cand_head cand_parent cand_base cand_tree; do
      [[ -z "$cand_pr" ]] && continue
      if [[ "$cand_parent" == "$base" && "$cand_base" == "$base" && "$cand_tree" == "$tree_sha" ]]; then
        if git fetch --quiet origin "$cand_branch" 2>/dev/null; then
          fetched_head=$(git rev-parse FETCH_HEAD)
          if [[ "$fetched_head" == "$cand_head" ]] &&
             [[ "$(git rev-parse "${cand_head}^{tree}")" == "$tree_sha" ]] &&
             [[ "$(git rev-parse "${cand_head}^")" == "$base" ]] &&
             [[ "$(git rev-list --count "${base}..${cand_head}")" == "1" ]]; then
            pr="$cand_pr"
            branch="$cand_branch"
            head="$cand_head"
            reused="true"
            git checkout --quiet --force --detach "$head"
            break
          fi
        fi
      fi
    done <<< "$bot_prs"
  fi

  if [[ "$reused" != "true" ]]; then
    branch="${BRANCH_PREFIX}${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}-a${attempt}"
    title="chore(docs): sync generated docs ($SOURCE_REPO @ $SOURCE_REF)"
    git config user.name "$BOT_LOGIN"
    git config user.email "$BOT_EMAIL"
    git commit --quiet -m "$title" -m "YOAO: $yoao_sha" -m "YOAO-Plugins: $plugins_sha"
    head=$(git rev-parse HEAD)
    require_sha "$head" "generated commit"
    git push origin "$head:refs/heads/$branch"
    pr_body=$(cat <<EOF
Generated by $GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID (attempt $attempt). Only the verified commit will be fast-forwarded.

- Base: \`$base\`
- YOAO: \`$yoao_sha\`
- YOAO-Plugins: \`$plugins_sha\`

<!-- docs-sync-meta: {"version":1,"base_sha":"$base","tree_sha":"$tree_sha","yoao_sha":"$yoao_sha","plugins_sha":"$plugins_sha"} -->
EOF
)
    pr=$(gh api "$API/pulls" -f title="$title" -f base=main -f head="$branch" -f body="$pr_body" --jq .number)
    CREATED_PRS+=("$pr")
    write_summary "[Generated docs PR #$pr]($GITHUB_SERVER_URL/$GITHUB_REPOSITORY/pull/$pr) (attempt $attempt, base \`$base\`)"
  else
    write_summary "Reused matching bot PR [#$pr]($GITHUB_SERVER_URL/$GITHUB_REPOSITORY/pull/$pr) (attempt $attempt, base \`$base\`)"
  fi

  # Close any bot PRs whose base is strictly behind current main or created in earlier attempts of this run.
  close_confirmed_superseded_bot_prs "$pr" "$base" "false" \
    "Superseded by #$pr on main@$base (YOAO@$yoao_sha, YOAO-Plugins@$plugins_sha)."

  current_main=$(remote_main_sha)
  if [[ "$current_main" != "$base" ]]; then
    LAST_REASON="origin/main advanced from $base to $current_main before Docs validation"
    record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "" "retry" "$LAST_REASON"
    attempt=$((attempt + 1))
    continue
  fi

  # A PR created with GITHUB_TOKEN cannot be relied on to start pull_request CI.
  run=$(gh api "$API/actions/workflows/docs-validate.yml/dispatches" -f ref="$branch" \
    -f "inputs[yoao_ref]=$yoao_sha" -f "inputs[plugins_ref]=$plugins_sha" \
    -F return_run_details=true --jq .workflow_run_id)
  write_summary "[Docs validation]($GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$run) (attempt $attempt, PR #$pr)"

  if ! gh run watch "$run" --exit-status --compact --interval "$DOCS_SYNC_POLL_INTERVAL"; then
    current_main=$(remote_main_sha)
    if [[ "$current_main" != "$base" ]]; then
      LAST_REASON="Docs validation run $run failed after origin/main advanced from $base to $current_main"
      record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "retry" "$LAST_REASON"
      attempt=$((attempt + 1))
      continue
    fi
    record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "failed" "Docs validation failed on current main"
    emit_failure_and_exit "Docs validation run $run failed for PR #$pr ($head) on main@$base."
  fi

  if ! val_receipt=$(verify_validation_run_and_receipt "$run" "workflow_dispatch" "$head" "$branch" "$yoao_sha" "$plugins_sha"); then
    record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "failed" "Docs validation receipt verification failed"
    emit_failure_and_exit "Docs validation run $run did not match commit $head and source SHAs ($yoao_sha, $plugins_sha)."
  fi
  val_attempt=$(printf '%s' "$val_receipt" | cut -f3)

  # Docs validation also wakes the SDK controller. Poll with a hard timeout and detect main moving.
  gate_deadline=$((SECONDS + DOCS_SYNC_GATE_TIMEOUT))
  need_retry="false"
  while :; do
    current_main=$(remote_main_sha)
    if [[ "$current_main" != "$base" ]]; then
      LAST_REASON="origin/main advanced from $base to $current_main while waiting for SDK integration"
      need_retry="true"
      break
    fi

    gate=$(check_sdk_gate_status "$head")
    case "$gate" in
      pending)
        if (( SECONDS >= gate_deadline )); then
          record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "failed" "timed out waiting for SDK integration"
          emit_failure_and_exit "Timed out waiting for yoao-sdk-gate SDK integration check on PR #$pr ($head)."
        fi
        sleep "$DOCS_SYNC_POLL_INTERVAL"
        continue
        ;;
      success) ;;
      *)
        record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "failed" "SDK integration: $gate"
        emit_failure_and_exit "SDK integration check for PR #$pr ($head) reported: $gate."
        ;;
    esac

    pull=$(gh api "$API/pulls/$pr")
    pull_base=$(jq -r '.base.sha // ""' <<< "$pull")
    if [[ "$pull_base" != "$base" ]]; then
      current_main=$(remote_main_sha)
      if [[ "$current_main" != "$base" ]]; then
        LAST_REASON="origin/main advanced from $base to $current_main while verifying PR #$pr"
        need_retry="true"
        break
      fi
      record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "failed" "PR base SHA mismatch"
      emit_failure_and_exit "Generated docs PR #$pr base SHA changed unexpectedly ($pull_base vs $base)."
    fi

    if ! jq -e --arg sha "$head" --arg base "$base" --arg branch "$branch" '
      .state == "open" and .draft == false and .head.sha == $sha and .head.ref == $branch and
      .base.ref == "main" and .base.sha == $base' <<< "$pull" >/dev/null; then
      record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "failed" "PR identity or state changed"
      emit_failure_and_exit "Generated docs PR #$pr state or head changed before merge."
    fi

    mergeable_state=$(jq -r '.mergeable_state // "unknown"' <<< "$pull")
    case "$mergeable_state" in
      clean) break ;;
      unstable)
        if check_bot_unstable_safe "$head" "$pull"; then
          break
        fi
        current_main=$(remote_main_sha)
        if [[ "$current_main" != "$base" ]]; then
          LAST_REASON="PR #$pr mergeable_state=unstable after main advanced ($base -> $current_main)"
          need_retry="true"
          break
        fi
        record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "failed" "PR mergeable_state=unstable with unsafe checks"
        emit_failure_and_exit "Generated docs PR #$pr is not ready to merge (mergeable_state=unstable)."
        ;;
      behind)
        current_main=$(remote_main_sha)
        if [[ "$current_main" != "$base" ]]; then
          LAST_REASON="PR #$pr became behind main ($base -> $current_main)"
          need_retry="true"
          break
        fi
        if (( SECONDS >= gate_deadline )); then
          record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "failed" "PR stayed behind main"
          emit_failure_and_exit "Generated docs PR #$pr stayed in mergeable_state=behind."
        fi
        sleep "$DOCS_SYNC_POLL_INTERVAL"
        ;;
      unknown|blocked)
        if (( SECONDS >= gate_deadline )); then
          record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "failed" "PR stayed $mergeable_state"
          emit_failure_and_exit "Timed out waiting for PR #$pr to become mergeable (last state: $mergeable_state)."
        fi
        sleep "$DOCS_SYNC_POLL_INTERVAL"
        ;;
      *)
        current_main=$(remote_main_sha)
        if [[ "$current_main" != "$base" ]]; then
          LAST_REASON="PR #$pr mergeable_state=$mergeable_state after main advanced ($base -> $current_main)"
          need_retry="true"
          break
        fi
        record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "failed" "PR mergeable_state=$mergeable_state"
        emit_failure_and_exit "Generated docs PR #$pr is not ready to merge (mergeable_state=$mergeable_state)."
        ;;
    esac
  done

  if [[ "$need_retry" == "true" ]]; then
    record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "retry" "$LAST_REASON"
    attempt=$((attempt + 1))
    continue
  fi

  # Final re-verification immediately before fast-forward:
  # 1) local source SHAs, 2) origin/main, 3) Docs validation run+receipt, 4) SDK integration, 5) PR head/state.
  if ! verify_local_sources "$yoao_sha" "$plugins_sha"; then
    record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "failed" "local source SHAs drifted before fast-forward"
    emit_failure_and_exit "Local source checkouts drifted before fast-forward."
  fi

  current_main=$(remote_main_sha)
  if [[ "$current_main" != "$base" ]]; then
    LAST_REASON="origin/main advanced from $base to $current_main immediately before fast-forward"
    record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "retry" "$LAST_REASON"
    attempt=$((attempt + 1))
    continue
  fi

  if ! gh api "$API/actions/runs/$run" | jq -e \
    --arg sha "$head" --arg branch "$branch" --argjson att "$val_attempt" '
    .head_sha == $sha and .head_branch == $branch and .run_attempt == $att and
    .status == "completed" and .conclusion == "success" and
    .event == "workflow_dispatch" and .path == ".github/workflows/docs-validate.yml"' >/dev/null; then
    record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "failed" "Docs validation status drifted before fast-forward"
    emit_failure_and_exit "Docs validation run $run no longer matches verified state before fast-forward."
  fi

  gate=$(check_sdk_gate_status "$head")
  if [[ "$gate" != "success" ]]; then
    record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "failed" "SDK integration changed to $gate before fast-forward"
    emit_failure_and_exit "SDK integration check changed to '$gate' immediately before fast-forward."
  fi

  pull=$(gh api "$API/pulls/$pr")
  if ! jq -e --arg sha "$head" --arg base "$base" --arg branch "$branch" '
    .state == "open" and .draft == false and .head.sha == $sha and .head.ref == $branch and
    .base.ref == "main" and .base.sha == $base' <<< "$pull" >/dev/null || (
    ! jq -e '.mergeable_state == "clean"' <<< "$pull" >/dev/null &&
    ! check_bot_unstable_safe "$head" "$pull"
  ); then
    current_main=$(remote_main_sha)
    if [[ "$current_main" != "$base" ]]; then
      LAST_REASON="PR #$pr became stale because origin/main moved from $base to $current_main"
      record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "retry" "$LAST_REASON"
      attempt=$((attempt + 1))
      continue
    fi
    record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "failed" "PR no longer clean before fast-forward"
    emit_failure_and_exit "Generated docs PR #$pr is no longer clean right before fast-forward."
  fi

  # Fast-forward main strictly without --force.
  if ! git push origin "$head:refs/heads/main"; then
    git fetch --quiet origin main
    new_main=$(git rev-parse origin/main)
    if [[ "$new_main" != "$base" ]]; then
      LAST_REASON="fast-forward push rejected because origin/main moved from $base to $new_main"
      record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "retry" "$LAST_REASON"
      attempt=$((attempt + 1))
      continue
    fi
    record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "failed" "fast-forward push rejected without main moving"
    emit_failure_and_exit "Fast-forward push to refs/heads/main was rejected while main remained at $base."
  fi

  # Clean up the temporary bot branch and close any remaining superseded pure bot PRs.
  git push --force-with-lease="refs/heads/$branch:$head" origin ":refs/heads/$branch" >/dev/null 2>&1 || true
  close_confirmed_superseded_bot_prs "$pr" "$head" "true" \
    "Superseded after fast-forwarding verified generated docs commit $head (PR #$pr) to main."

  # Dispatch and verify the post-sync docs-synced validation receipt on main.
  if ! synced_info=$(dispatch_and_verify_docs_synced "$head" "$yoao_sha" "$plugins_sha"); then
    record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "failed" "docs-synced receipt verification failed"
    emit_failure_and_exit "Fast-forwarded main to $head (PR #$pr), but post-sync docs-synced validation receipt failed verification."
  fi
  synced_run_id=$(printf '%s' "$synced_info" | cut -f1)
  synced_yoao_sha=$(printf '%s' "$synced_info" | cut -f2)
  synced_plugins_sha=$(printf '%s' "$synced_info" | cut -f3)

  record_attempt "$attempt" "$base" "$pr" "$branch" "$head" "$reused" "$yoao_sha" "$plugins_sha" "$run" "synced" "fast-forwarded and verified docs-synced receipt"

  python3 - "$head" "$base" "$pr" "$branch" "$reused" "$attempt" "$yoao_sha" "$plugins_sha" "$run" "$synced_run_id" "$synced_yoao_sha" "$synced_plugins_sha" <<'PY' | write_json_atomic "$DOCS_SYNC_RECEIPT_PATH"
import json
import sys

(
    synced_sha,
    base_sha,
    pr,
    branch,
    reused,
    attempt,
    yoao_sha,
    plugins_sha,
    validation_run_id,
    docs_synced_run_id,
    docs_synced_yoao_sha,
    docs_synced_plugins_sha,
) = sys.argv[1:]

receipt = {
    "schema_version": 1,
    "event_type": "docs-synced",
    "synced_sha": synced_sha,
    "base_sha": base_sha,
    "pr": int(pr),
    "branch": branch,
    "reused_pr": reused == "true",
    "attempt": int(attempt),
    "yoao_sha": yoao_sha,
    "plugins_sha": plugins_sha,
    "validation_run_id": int(validation_run_id),
    "docs_synced_run_id": int(docs_synced_run_id),
    "docs_synced_yoao_sha": docs_synced_yoao_sha,
    "docs_synced_plugins_sha": docs_synced_plugins_sha,
}
print(json.dumps(receipt, indent=2, sort_keys=True))
PY

  write_output "changed" "true"
  write_output "synced_sha" "$head"
  write_output "yoao_sha" "$yoao_sha"
  write_output "plugins_sha" "$plugins_sha"
  write_output "pr" "$pr"
  write_output "validation_run_id" "$run"
  write_output "docs_synced_run_id" "$synced_run_id"
  write_summary "Verified \`docs-synced\` receipt for \`main@$head\` (PR #$pr, validation run $run, post-sync run $synced_run_id, \`YOAO@$yoao_sha\`, \`YOAO-Plugins@$plugins_sha\`)."
  exit 0
done

emit_failure_and_exit "Exceeded retry limit ($DOCS_SYNC_MAX_ATTEMPTS attempts). Last reason: ${LAST_REASON:-unknown}"
