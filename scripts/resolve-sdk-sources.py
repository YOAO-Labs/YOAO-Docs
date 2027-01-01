"""Select documentation sources for a PR in an SDK integration group."""

import json
import os
from pathlib import Path
import re
import sys


def main():
    coordinator = Path(os.environ["YOAO_REPO_PATH"])
    sys.path.insert(0, str(coordinator / "scripts/ci"))
    from sdk_integration import declaration, head, listed_declarations, resolve
    from sdk_registry import github

    pr = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_bytes())["pull_request"]
    group = declaration(pr["body"])
    if not group:
        return
    roots = [n for n, marker in listed_declarations("YOAO", group) if marker.id == group.id]
    if not roots:
        linked = set(re.findall(r"https://github\.com/YOAO-Labs/YOAO/pull/([1-9][0-9]*)\b", pr["body"]))
        for number in linked:
            candidate = github(f"YOAO-Labs/YOAO/pulls/{number}")
            if candidate["merged"]:
                marker = declaration(candidate["body"])
                if marker and marker.id == group.id:
                    roots.append(int(number))
    if not roots:
        print(f"No paired root for {group.id}; checking default branches")
        return
    if len(roots) != 1:
        raise ValueError(f"Ambiguous roots for {group.id}: {roots}")
    sha = head(coordinator)
    inputs = resolve(roots[0], sha)["inputs"]
    repos = inputs["repositories"]
    docs = repos["YOAO-Docs"]
    if inputs["declaration"]["id"] != group.id or repos["YOAO"]["base_sha"] != sha:
        raise ValueError("SDK group or coordinator changed during resolution")
    if docs["pr"] != pr["number"] or docs["checkout_sha"] != pr["head"]["sha"]:
        raise ValueError("SDK group does not select this documentation PR revision")
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as outputs:
        for repo in ("YOAO", "YOAO-Plugins", "Plugin-SDK"):
            revision = repos[repo]["checkout_sha"]
            print(f"{group.id}: {repo}@{revision}")
            print(f"{repo}={revision}", file=outputs)


if __name__ == "__main__":
    main()
