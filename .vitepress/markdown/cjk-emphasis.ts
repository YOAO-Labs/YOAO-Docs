export interface DelimiterScanResult {
  can_open: boolean;
  can_close: boolean;
  length: number;
}

export interface InlineStateLike {
  src: string;
  posMax: number;
  scanDelims(start: number, canSplitWord: boolean): DelimiterScanResult;
}

export interface MarkdownItLike {
  inline: {
    State: {
      prototype: InlineStateLike;
    };
  };
}

const CJK_IDEOGRAPH_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const CJK_PUNCT_RE =
  /[\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65\u2018-\u201f\u2026\u2014]/u;
const WHITESPACE_RE = /\s/;
const PATCHED_FLAG = Symbol.for("yoao.cjkEmphasisPatched");

function charBefore(src: string, index: number): string {
  if (index <= 0) return " ";
  const prev = src.charCodeAt(index - 1);
  if (prev >= 0xdc00 && prev <= 0xdfff && index >= 2) {
    return src.slice(index - 2, index);
  }
  return src[index - 1];
}

function charAt(src: string, index: number, max: number): string {
  if (index >= max) return " ";
  const cp = src.codePointAt(index);
  return cp === undefined ? " " : String.fromCodePoint(cp);
}

export function cjkEmphasisPlugin(md: MarkdownItLike): void {
  const proto = md.inline.State.prototype as InlineStateLike & {
    [PATCHED_FLAG]?: boolean;
  };
  if (proto[PATCHED_FLAG]) return;

  const origScanDelims = proto.scanDelims;
  proto.scanDelims = function scanDelimsWithCjk(
    this: InlineStateLike,
    start: number,
    canSplitWord: boolean,
  ): DelimiterScanResult {
    const result = origScanDelims.call(this, start, canSplitWord);
    if (!canSplitWord || this.src.charCodeAt(start) !== 0x2a) {
      return result;
    }
    if (result.can_open && result.can_close) {
      return result;
    }

    const lastChar = charBefore(this.src, start);
    const nextChar = charAt(this.src, start + result.length, this.posMax);

    const canOpen =
      result.can_open ||
      (!WHITESPACE_RE.test(nextChar) &&
        (CJK_IDEOGRAPH_RE.test(lastChar) || CJK_PUNCT_RE.test(nextChar)));
    const canClose =
      result.can_close ||
      (!WHITESPACE_RE.test(lastChar) &&
        (CJK_IDEOGRAPH_RE.test(nextChar) || CJK_PUNCT_RE.test(lastChar)));

    return { can_open: canOpen, can_close: canClose, length: result.length };
  };
  proto[PATCHED_FLAG] = true;
}
