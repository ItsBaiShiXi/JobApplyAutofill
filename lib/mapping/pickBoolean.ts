// 把 true / false 写进选择题：返回要选的选项下标，拿不准返回 undefined，不猜。

import { isPlaceholderOption, normText } from '@/lib/engine/pickOption';

const NEGATION =
  /\b(not|no|never|cannot|neither|nor)\b|\b(don|doesn|didn|won|wouldn|can|couldn|isn|aren|wasn|weren|haven|hasn|shouldn) t\b/;
/** “不愿回答”类选项：带 not 也不是否定答案，按否定词推断时先排除 */
const DECLINE = /\b(prefer not|rather not|decline|don t wish|do not wish|choose not|not to (say|answer|disclose))\b/;

/**
 * 1. 有以 Yes / No（或 True / False）开头的选项：选对应的那个，必须恰好一个
 *    （"Yes, I hold a clearance" 和 "Yes, I am eligible" 同时存在时，true 就放弃）
 * 2. 没有的话，去掉 "Prefer not to say" 这类选项后，只在恰好剩两个、其中恰好一个带否定词时才选：
 *    "I will require sponsorship" / "I will not require sponsorship"。
 *    三个以上选项（"U.S. Citizen" / "Permanent Resident" / "Not authorized"）不能这样推断
 */
export function pickBoolean(options: readonly string[], value: boolean): number | undefined {
  const items = options
    .map((text, index) => ({ index, text: normText(text) }))
    .filter((o) => !isPlaceholderOption(o.text));
  const startsWith = (...words: string[]) =>
    items.filter((o) => words.some((w) => o.text === w || o.text.startsWith(`${w} `)));

  const yes = startsWith('yes', 'true');
  const no = startsWith('no', 'false');
  if (yes.length > 0 || no.length > 0) {
    const hits = value ? yes : no;
    return hits.length === 1 ? hits[0]?.index : undefined;
  }

  const answers = items.filter((o) => !DECLINE.test(o.text));
  if (answers.length !== 2) return undefined;
  const negated = answers.filter((o) => NEGATION.test(o.text));
  if (negated.length !== 1) return undefined;
  const plain = answers.find((o) => !NEGATION.test(o.text));
  return value ? plain?.index : negated[0]?.index;
}
