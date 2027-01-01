"""Behavior tests for scripts/resolve-sdk-sources.py across 4-repo and 3-repo snapshots."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import types
import unittest

sys.dont_write_bytecode = True
SCRIPT_PATH = Path(__file__).resolve().with_name("resolve-sdk-sources.py")


def load_module():
    spec = importlib.util.spec_from_file_location("resolve_sdk_sources", SCRIPT_PATH)
    module = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(module)
    return module


def sha(ch: str) -> str:
    return ch * 40


class ResolveSdkSourcesTest(unittest.TestCase):
    def setUp(self):
        self.module = load_module()
        self.saved_modules = {
            name: sys.modules.get(name)
            for name in ("sdk_integration", "sdk_registry")
        }

    def tearDown(self):
        for name, mod in self.saved_modules.items():
            if mod is None:
                sys.modules.pop(name, None)
            else:
                sys.modules[name] = mod

    def _install_fake_coordinator(
        self,
        *,
        coordinator_sha: str,
        open_roots: list[tuple[int, str]],
        merged_pulls: dict[int, dict] | None = None,
        snapshot_repos: dict[str, dict],
        snapshot_group_id: str = "repatriate-sdk",
    ):
        sdk_integration = types.ModuleType("sdk_integration")
        sdk_registry = types.ModuleType("sdk_registry")

        class FakeDecl:
            def __init__(self, group_id: str):
                self.id = group_id

        def declaration(body):
            if not body:
                return None
            for line in body.splitlines():
                line = line.strip()
                if line.startswith("id:"):
                    return FakeDecl(line.split(":", 1)[1].strip())
            return None

        def listed_declarations(repo, group):
            assert repo == "YOAO"
            return [(num, FakeDecl(gid)) for num, gid in open_roots]

        def head(_coordinator):
            return coordinator_sha

        def resolve(root, sha_arg):
            assert sha_arg == coordinator_sha
            return {
                "inputs": {
                    "root": root,
                    "declaration": {"id": snapshot_group_id},
                    "repositories": snapshot_repos,
                }
            }

        def github(endpoint):
            prefix = "YOAO-Labs/YOAO/pulls/"
            if endpoint.startswith(prefix):
                num = int(endpoint[len(prefix) :])
                if merged_pulls and num in merged_pulls:
                    return merged_pulls[num]
            raise AssertionError(f"Unexpected github API call: {endpoint}")

        sdk_integration.declaration = declaration
        sdk_integration.listed_declarations = listed_declarations
        sdk_integration.head = head
        sdk_integration.resolve = resolve
        sdk_registry.github = github

        sys.modules["sdk_integration"] = sdk_integration
        sys.modules["sdk_registry"] = sdk_registry

    def _run(self, pr_payload: dict) -> tuple[dict[str, str], str]:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            coordinator = root / "YOAO"
            (coordinator / "scripts/ci").mkdir(parents=True)
            event_path = root / "event.json"
            output_path = root / "github_output.txt"
            event_path.write_text(
                json.dumps({"pull_request": pr_payload}), encoding="utf-8"
            )
            output_path.write_text("", encoding="utf-8")
            selected = self.module.resolve_sources(coordinator, event_path, output_path)
            return selected, output_path.read_text(encoding="utf-8")

    def test_selects_only_yoao_and_plugins_from_four_repo_snapshot(self):
        self._install_fake_coordinator(
            coordinator_sha=sha("a"),
            open_roots=[(301, "repatriate-sdk")],
            snapshot_repos={
                "YOAO": {"base_sha": sha("a"), "checkout_sha": sha("1")},
                "YOAO-Plugins": {"base_sha": sha("b"), "checkout_sha": sha("2")},
                "Plugin-SDK": {"base_sha": sha("c"), "checkout_sha": sha("3")},
                "YOAO-Docs": {"pr": 44, "checkout_sha": sha("4")},
            },
        )
        selected, raw_output = self._run(
            {
                "number": 44,
                "body": "id: repatriate-sdk\n",
                "head": {"sha": sha("4")},
            }
        )
        self.assertEqual(selected, {"YOAO": sha("1"), "YOAO-Plugins": sha("2")})
        self.assertEqual(
            raw_output.splitlines(),
            [f"YOAO={sha('1')}", f"YOAO-Plugins={sha('2')}"],
        )
        self.assertNotIn("Plugin-SDK", raw_output)

    def test_selects_yoao_and_plugins_from_three_repo_snapshot_without_plugin_sdk(self):
        self._install_fake_coordinator(
            coordinator_sha=sha("a"),
            open_roots=[(320, "monorepo-cutover")],
            snapshot_group_id="monorepo-cutover",
            snapshot_repos={
                "YOAO": {"base_sha": sha("a"), "checkout_sha": sha("5")},
                "YOAO-Plugins": {"base_sha": sha("b"), "checkout_sha": sha("6")},
                "YOAO-Docs": {"pr": 50, "checkout_sha": sha("7")},
            },
        )
        selected, raw_output = self._run(
            {
                "number": 50,
                "body": "id: monorepo-cutover\n",
                "head": {"sha": sha("7")},
            }
        )
        self.assertEqual(selected, {"YOAO": sha("5"), "YOAO-Plugins": sha("6")})
        self.assertEqual(
            raw_output.splitlines(),
            [f"YOAO={sha('5')}", f"YOAO-Plugins={sha('6')}"],
        )

    def test_resolves_linked_merged_root_when_no_open_root_exists(self):
        self._install_fake_coordinator(
            coordinator_sha=sha("a"),
            open_roots=[],
            merged_pulls={
                315: {"merged": True, "body": "id: repatriate-sdk\n"},
            },
            snapshot_repos={
                "YOAO": {"base_sha": sha("a"), "checkout_sha": sha("a")},
                "YOAO-Plugins": {"base_sha": sha("b"), "checkout_sha": sha("8")},
                "YOAO-Docs": {"pr": 51, "checkout_sha": sha("9")},
            },
        )
        selected, _ = self._run(
            {
                "number": 51,
                "body": "id: repatriate-sdk\nPaired: https://github.com/YOAO-Labs/YOAO/pull/315\n",
                "head": {"sha": sha("9")},
            }
        )
        self.assertEqual(selected, {"YOAO": sha("a"), "YOAO-Plugins": sha("8")})

    def test_rejects_docs_pr_or_head_mismatch(self):
        self._install_fake_coordinator(
            coordinator_sha=sha("a"),
            open_roots=[(301, "repatriate-sdk")],
            snapshot_repos={
                "YOAO": {"base_sha": sha("a"), "checkout_sha": sha("1")},
                "YOAO-Plugins": {"base_sha": sha("b"), "checkout_sha": sha("2")},
                "YOAO-Docs": {"pr": 44, "checkout_sha": sha("e")},
            },
        )
        with self.assertRaisesRegex(ValueError, "does not select this documentation PR"):
            self._run(
                {
                    "number": 44,
                    "body": "id: repatriate-sdk\n",
                    "head": {"sha": sha("f")},
                }
            )

    def test_rejects_coordinator_drift(self):
        self._install_fake_coordinator(
            coordinator_sha=sha("a"),
            open_roots=[(301, "repatriate-sdk")],
            snapshot_repos={
                "YOAO": {"base_sha": sha("b"), "checkout_sha": sha("1")},
                "YOAO-Plugins": {"base_sha": sha("c"), "checkout_sha": sha("2")},
                "YOAO-Docs": {"pr": 44, "checkout_sha": sha("4")},
            },
        )
        with self.assertRaisesRegex(ValueError, "changed during resolution"):
            self._run(
                {
                    "number": 44,
                    "body": "id: repatriate-sdk\n",
                    "head": {"sha": sha("4")},
                }
            )

    def test_no_declaration_emits_nothing(self):
        self._install_fake_coordinator(
            coordinator_sha=sha("a"),
            open_roots=[],
            snapshot_repos={},
        )
        selected, raw_output = self._run(
            {
                "number": 52,
                "body": "Ordinary docs PR without sdk group",
                "head": {"sha": sha("4")},
            }
        )
        self.assertEqual(selected, {})
        self.assertEqual(raw_output, "")


if __name__ == "__main__":
    unittest.main()
