export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function lerpRange(
  value: number,
  inStart: number,
  inEnd: number,
  outStart: number,
  outEnd: number,
): number {
  if (inEnd === inStart) return outEnd;
  const t = clamp01((value - inStart) / (inEnd - inStart));
  return outStart + (outEnd - outStart) * t;
}

export function resolveChapterIndex(progress: number, count: number): number {
  if (count <= 1) return 0;
  const clamped = Math.max(0, Math.min(0.9999, Number.isFinite(progress) ? progress : 0));
  return Math.min(count - 1, Math.floor(clamped * count));
}

export function chapterSegmentProgress(progress: number, index: number, count: number): number {
  if (count <= 0) return 0;
  const slice = 1 / count;
  return lerpRange(progress, index * slice, (index + 1) * slice, 0, 1);
}
