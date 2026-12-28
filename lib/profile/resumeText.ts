// 没有 API key 时从简历文字里读：只认格式固定的（邮箱、电话、LinkedIn / GitHub 链接、“城市, 州”）。
// 只求准不求全：出现两个不一样的就放弃，留给我自己填。学校、经历的写法各家不同，不在这里猜。

import { normText } from '@/lib/engine/pickOption';
import { US_STATES } from '@/lib/mapping/usStates';
import { NO_FACTS, type ResumeFacts } from './draft';

/** 只有一个（重复写的算一个）才要 */
function only(values: readonly string[]): string {
  const unique = new Map(values.map((v) => [v.toLowerCase(), v]));
  return unique.size === 1 ? (values[0] ?? '') : '';
}

const matches = (text: string, re: RegExp) => Array.from(text.matchAll(re), (m) => m[1] ?? m[0]);

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi;
// (415) 555-0100、415-555-0100、+1 415.555.0100；前后不能还连着数字（学号、日期）
const PHONE = /(?<![\d-])(?:\+?1[\s.-]?)?(?:\(\d{3}\)\s?|\d{3}[\s.-])\d{3}[\s.-]\d{4}(?![\d-])/g;
const LINKEDIN = /linkedin\.com\/in\/([\w%-]+)/gi;
// 只要个人主页：后面还有一段的是仓库
const GITHUB = /github\.com\/([a-z\d](?:[a-z\d-]*[a-z\d])?)(?![\w-]|\/[\w-])/gi;
const CITY_STATE = /^([A-Z][A-Za-z.' -]+), ([A-Z]{2})(?: (\d{5})(?:-\d{4})?)?$/;
/** 联系方式在最上面几行；再往下的 “城市, 州” 是学校、公司的 */
const HEADER_LINES = 6;

export function factsFromText(text: string): ResumeFacts {
  const header = text.split('\n').slice(0, HEADER_LINES);
  const email = only(matches(text, EMAIL));
  const phones = matches(text, PHONE).map((p) => p.trim());
  const phone = new Set(phones.map((p) => p.replace(/\D/g, '').slice(-10))).size === 1 ? (phones[0] ?? '') : '';
  const linkedin = only(matches(text, LINKEDIN));
  const github = only(matches(text, GITHUB));

  const places = header
    .flatMap((line) => line.split(/\s*[|•·●◦]\s*/))
    .flatMap((part) => {
      const m = CITY_STATE.exec(part.trim());
      return m && US_STATES.has(m[2] ?? '') ? [{ city: m[1] ?? '', state: m[2] ?? '', zip: m[3] ?? '' }] : [];
    });
  const place = places.length === 1 && places[0] ? places[0] : { city: '', state: '', zip: '' };

  return {
    ...NO_FACTS,
    personal: { ...nameFrom(header[0] ?? '', [email.split('@')[0] ?? '', linkedin, github]), email, phone, ...place },
    links: {
      linkedin: linkedin && `https://www.linkedin.com/in/${linkedin}`,
      github: github && `https://github.com/${github}`,
      portfolio: '',
    },
  };
}

/** 第一行正好是两个词、而且姓出现在邮箱或主页的用户名里，才当成姓名 */
function nameFrom(line: string, handles: readonly string[]): { firstName: string; lastName: string } {
  const words = line.trim().split(/\s+/);
  const [first, last] = words;
  const isName = (w: string) => /^\p{Lu}[\p{L}'’-]+$/u.test(w);
  if (words.length !== 2 || !first || !last || !isName(first) || !isName(last)) return { firstName: '', lastName: '' };
  const key = normText(last).replace(/ /g, '');
  if (key.length < 3 || !handles.some((h) => normText(h).replace(/ /g, '').includes(key))) return { firstName: '', lastName: '' };
  // 全大写的标题写法换回平常的写法
  const plain = (w: string) => (w.length > 1 && w === w.toUpperCase() ? w[0] + w.slice(1).toLowerCase() : w);
  return { firstName: plain(first), lastName: plain(last) };
}
