import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const DOCS_ROOT = fileURLToPath(new URL("..", import.meta.url));
const MATH_PATH = path.join(DOCS_ROOT, ".vitepress/theme/components/home/motion-math.ts");
const STATS_PATH = path.join(DOCS_ROOT, ".vitepress/theme/generated/home-stats.generated.json");

const { clamp01, lerpRange, resolveChapterIndex, chapterSegmentProgress } = await import(
  `file://${MATH_PATH}`
);

test("clamp01 bounds finite and non-finite values cleanly", () => {
  assert.equal(clamp01(-0.5), 0);
  assert.equal(clamp01(0), 0);
  assert.equal(clamp01(0.42), 0.42);
  assert.equal(clamp01(1.8), 1);
  assert.equal(clamp01(Number.NaN), 0);
  assert.equal(clamp01(Number.POSITIVE_INFINITY), 0);
});

test("lerpRange interpolates and clamps input bounds", () => {
  assert.equal(lerpRange(0, 0, 0.5, 1, 0), 1);
  assert.equal(lerpRange(0.25, 0, 0.5, 1, 0), 0.5);
  assert.equal(lerpRange(0.5, 0, 0.5, 1, 0), 0);
  assert.equal(lerpRange(0.9, 0, 0.5, 1, 0), 0);
  assert.equal(lerpRange(0.5, 0.5, 0.5, 1, 0), 0);
});

test("resolveChapterIndex maps scroll progress across chapters symmetrically", () => {
  assert.equal(resolveChapterIndex(-0.2, 3), 0);
  assert.equal(resolveChapterIndex(0, 3), 0);
  assert.equal(resolveChapterIndex(0.33, 3), 0);
  assert.equal(resolveChapterIndex(0.34, 3), 1);
  assert.equal(resolveChapterIndex(0.66, 3), 1);
  assert.equal(resolveChapterIndex(0.67, 3), 2);
  assert.equal(resolveChapterIndex(1, 3), 2);
  assert.equal(resolveChapterIndex(1.5, 3), 2);
  assert.equal(resolveChapterIndex(0.5, 1), 0);
});

test("chapterSegmentProgress splits 0..1 into disjoint chapter slices", () => {
  assert.equal(chapterSegmentProgress(0, 0, 3), 0);
  assert.ok(Math.abs(chapterSegmentProgress(1 / 6, 0, 3) - 0.5) < 1e-6);
  assert.equal(chapterSegmentProgress(1 / 3, 0, 3), 1);
  assert.equal(chapterSegmentProgress(1 / 3, 1, 3), 0);
  assert.ok(Math.abs(chapterSegmentProgress(0.5, 1, 3) - 0.5) < 1e-6);
  assert.equal(chapterSegmentProgress(1, 2, 3), 1);
  assert.equal(chapterSegmentProgress(0.5, 0, 0), 0);
});

test("home-stats.generated.json provides positive counts consumed by home-data", () => {
  const stats = JSON.parse(fs.readFileSync(STATS_PATH, "utf8"));
  assert.ok(stats.apiRoutes > 0);
  assert.ok(stats.apiModules > 0);
  assert.ok(stats.docPages > 0);
  assert.equal(stats.extensionPoints, stats.extensionPointIds.length);
  assert.equal(stats.extensionPoints, 4);
  assert.ok(stats.officialPlugins.total > 0);
});
