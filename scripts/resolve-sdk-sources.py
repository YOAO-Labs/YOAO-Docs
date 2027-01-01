"""Select documentation sources for a PR in an SDK integration group."""

import json
import os
from pathlib import Path
import re
import sys

REQUIRED_REPOS = ("YOAO", "YOAO-Plugins")
COMMIT_SHA_RE = re.compile(r"^[a-f0-9]{40}$")


def _commit_sha(value: object, label: str) -> str:
    if not isinstance(value, str) or not COMMIT_SHA_RE.fullmatch(value):
        raise ValueError(f"Invalid commit SHA for {label}: {value!r}")
    return value


def resolve_sources(
    coordinator: Path,
    event_path: Path,
    output_path: Path,
) -> dict[str, str]:
    coordinator_ci = str(coordinator / "scripts/ci")
    if coordinator_ci not in sys.path:
        sys.path.insert(0, coordinator_ci)
    from sdk_integration import declaration, head, listed_declarations, resolve
    from sdk_registry import github

    pr = json.loads(event_path.read_bytes())["pull_request"]
    group = declaration(pr["body"])
    if not group:
        return {}
    roots = [n for n, marker in listed_declarations("YOAO", group) if marker.id == group.id]
    if not roots:
        linked = set(
            re.findall(r"https://github\.com/YOAO-Labs/YOAO/pull/([1-9][0-9]*)\b", pr["body"] or "")
        )
        for number in sorted(linked, key=int):
            candidate = github(f"YOAO-Labs/YOAO/pulls/{number}")
            if candidate.get("merged"):
                marker = declaration(candidate.get("body"))
                if marker and marker.id == group.id:
                    roots.append(int(number))
    if not roots:
        print(f"No paired root for {group.id}; checking default branches")
        return {}
    if len(roots) != 1:
        raise ValueError(f"Ambiguous roots for {group.id}: {roots}")

    sha = _commit_sha(head(coordinator), "coordinator")
    inputs = resolve(roots[0], sha)["inputs"]
    repos = inputs["repositories"]
    missing = [repo for repo in (*REQUIRED_REPOS, "YOAO-Docs") if repo not in repos]
    if missing:
        raise ValueError(f"SDK group snapshot is missing required repositories: {missing}")
    docs = repos["YOAO-Docs"]
    if inputs["declaration"]["id"] != group.id or repos["YOAO"]["base_sha"] != sha:
        raise ValueError("SDK group or coordinator changed during resolution")
    if docs["pr"] != pr["number"] or docs["checkout_sha"] != pr["head"]["sha"]:
        raise ValueError("SDK group does not select this documentation PR revision")

    selected: dict[str, str] = {}
    with output_path.open("a", encoding="utf-8") as outputs:
        for repo in REQUIRED_REPOS:
            revision = _commit_sha(repos[repo]["checkout_sha"], repo)
            selected[repo] = revision
            print(f"{group.id}: {repo}@{revision}")
            print(f"{repo}={revision}", file=outputs)
    return selected


def main() -> None:
    resolve_sources(
        coordinator=Path(os.environ["YOAO_REPO_PATH"]),
        event_path=Path(os.environ["GITHUB_EVENT_PATH"]),
        output_path=Path(os.environ["GITHUB_OUTPUT"]),
    )


if __name__ == "__main__":
    main()
