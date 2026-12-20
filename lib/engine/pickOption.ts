// 按文字挑选项。只在有把握时返回；拿不准就返回 undefined，交给 LLM / Review，绝不猜。

/** 去掉重音、转小写、非字母数字变空格："Bachelor's Degree" → "bachelor s degree" */
export function normText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// 后半是整段相等才算：JazzHR 的默认项 "-- No answer --"（value="resumator_no_selection"）
const PLACEHOLDER = /^(select|choose|please select|please choose)\b|^(no answer|no selection|none selected)$/;

/** 规范化后的选项文字是不是空选项或 "Select..." 这类占位项 */
export function isPlaceholderOption(normalized: string): boolean {
  return normalized === '' || PLACEHOLDER.test(normalized);
}

export type PickMode = 'loose' | 'strict';

/**
 * 返回选中项的下标。
 * - wanted 按优先级给多个候选，前面的先试
 * - strict：只接受精确匹配（规范化后相等），敏感题从答案库复用时用
 * - loose：精确匹配不唯一时，再试单词级匹配：wanted 的每个词都要作为完整单词出现在选项里，
 *   所以 "no" 不会命中 "not" / "none" / "unknown"；命中多个说明有歧义，不选
 * - 空选项和 "Select..." 这类占位项不参与
 */
export function pickOptionIndex(
  options: readonly string[],
  wanted: readonly string[],
  mode: PickMode = 'loose',
): number | undefined {
  const items = options
    .map((text, index) => ({ index, text: normText(text) }))
    .filter((o) => !isPlaceholderOption(o.text));
  for (const w of wanted.map(normText).filter(Boolean)) {
    const exact = items.filter((o) => o.text === w);
    if (exact.length === 1) return exact[0]?.index;
    if (mode === 'strict') continue;
    const words = w.split(' ');
    const hits = items.filter((o) => {
      const optionWords = new Set(o.text.split(' '));
      return words.every((x) => optionWords.has(x));
    });
    if (hits.length === 1) return hits[0]?.index;
  }
  return undefined;
}

/** pickOptionIndex 的元素版：按元素的文字挑 */
export function pickOption<E extends Element>(
  options: readonly E[],
  wanted: readonly string[],
  mode: PickMode = 'loose',
): E | undefined {
  const index = pickOptionIndex(
    options.map((el) => el.textContent ?? ''),
    wanted,
    mode,
  );
  return index === undefined ? undefined : options[index];
}
