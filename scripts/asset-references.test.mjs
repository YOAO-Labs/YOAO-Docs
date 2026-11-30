import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { collectAssetReferences } from "./asset-references.mjs";

const DOCS_ROOT = fileURLToPath(new URL("..", import.meta.url));
const CHECKER = "scripts/check-orphan-images.mjs";

test("collects user-guide video sources, posters, and image references", () => {
  const records = collectAssetReferences(DOCS_ROOT);
  for (const name of [
    "public/media/ai/candidate-keyboard-review.mp4",
    "public/media/ai/candidate-keyboard-review-poster.webp",
    "public/media/video/workbench-overview.mp4",
    "public/media/video/workbench-overview-poster.webp",
    "public/media/pointcloud/camera-seed-3d-box.mp4",
    "public/media/pointcloud/camera-seed-3d-box-poster.webp",
    "public/media/review/reject-flow.mp4",
    "public/media/review/reject-flow-poster.webp",
    "user-guide/images/projects/ai-pre-config-panel.png",
    "user-guide/images/getting-started/e2e.gif",
  ]) {
    assert.ok(records.has(name), name);
  }
  assert.ok(!records.has("user-guide/images/superadmin/model-market/list.png"));
});

test("strict checking accepts ad-hoc assets and fails for missing references and orphans", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "docs-references-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const file of [
    CHECKER,
    "scripts/asset-references.mjs",
    "scripts/image-reference-utils.mjs",
  ]) {
    const destination = path.join(root, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(DOCS_ROOT, file), destination);
  }

  const page = "user-guide/test.md";
  const images = "user-guide/images";
  const media = path.join(root, "public/media");
  fs.mkdirSync(path.join(root, images), { recursive: true });
  fs.mkdirSync(media, { recursive: true });
  const diagram = '<svg xmlns="http://www.w3.org/2000/svg" width="7" height="9"/>';
  fs.writeFileSync(path.join(root, images, "capture.svg"), diagram);
  fs.writeFileSync(path.join(media, "clip.mp4"), "");
  fs.writeFileSync(path.join(media, "poster.svg"), diagram);
  fs.writeFileSync(
    path.join(root, page),
    '![Ad-hoc screenshot](./images/capture.svg)\n<DocsVideo src="/media/clip.mp4" poster="/media/poster.svg" />\n',
  );
  const upstreamSkillDoc = path.join(root, "_sources/YOAO/.agents/skills/demo/imagery.md");
  fs.mkdirSync(path.dirname(upstreamSkillDoc), { recursive: true });
  fs.writeFileSync(
    upstreamSkillDoc,
    '<video poster="./assets/nonexistent.jpg"><source src="./assets/nonexistent.webm"></video>\n',
  );

  function check() {
    const result = spawnSync(process.execPath, [CHECKER, "--json", "--strict"], {
      cwd: root,
      encoding: "utf8",
    });
    assert.ifError(result.error);
    return { status: result.status, report: JSON.parse(result.stdout) };
  }
  const valid = check();
  assert.equal(valid.status, 0);
  assert.deepEqual(valid.report.orphans, []);
  assert.deepEqual(valid.report.brokenReferences, []);

  fs.writeFileSync(
    path.join(root, images, "orphan.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="9"/>',
  );
  fs.appendFileSync(
    path.join(root, page),
    [
      '<img src="./images/missing.webp">',
      "![Missing GIF](./images/missing.gif)",
      '<video poster="./images/missing-poster.webp"><source src="./missing.webm"></video>',
      "",
    ].join("\n"),
  );
  const broken = check();
  assert.equal(broken.status, 1);
  assert.deepEqual(broken.report.orphans, ["orphan.svg"]);
  assert.equal(broken.report.brokenReferences.length, 4);
  for (const file of [
    `${images}/missing.webp`,
    `${images}/missing.gif`,
    `${images}/missing-poster.webp`,
    "user-guide/missing.webm",
  ]) {
    assert.deepEqual(broken.report.brokenReferences.find((entry) => entry.file === file)?.sources, [
      page,
    ]);
  }
});
