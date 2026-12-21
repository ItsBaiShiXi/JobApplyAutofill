// 我在自己的浏览器里存下来的页面（scripts/save-page.js）先去掉个人信息，再进 fixtures/（仓库是公开的）。
// 1. private/profile.json 里能认出我的值（姓名、邮箱、电话、邮编、链接、学校、公司、简历要点、简介），
//    在整个页面里换成测试用的假 profile（Ada Lovelace）里对应的值；
// 2. 别的邮箱地址一律换成 ada@example.com；
// 3. 还有值的输入框（profile 里没有的，比如街道地址）列出来（只列题目 id 和长度，不打印值），我自己看过再决定。
// 城市、学位、职位这类词在招聘页上到处都是（选项、JD），不在整页替换：只在输入框的值里换城市。
//
// 用法：node scripts/scrub-fixture.ts <private/下存的页面.html> <fixtures/<ats>/<名字>.html> [--also <真值>=<假值>]...
// --also：第 3 步列出来、我看过以后认出是我的值（比如学校简称、毕业日期），整页替换，可以给多个。
// 换完以后还能找到 profile 里的值（或 --also 的真值）就报错退出，不写文件。
// 页面是 Chrome 序列化出来的（属性一律写成 name="..."），输入框用正则读就够了。
import { readFile, writeFile } from 'node:fs/promises';

const args = process.argv.slice(2);
const also: [string, string][] = [];
const positional: string[] = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--also') {
    const [real = '', ...rest] = (args[++i] ?? '').split('=');
    if (real === '' || rest.length === 0) {
      console.error('--also needs <real>=<fake>');
      process.exit(1);
    }
    also.push([real, rest.join('=')]);
  } else positional.push(args[i] ?? '');
}
const [input, output] = positional;
if (!input || !output) {
  console.error('usage: node scripts/scrub-fixture.ts <saved.html> <fixture.html> [--also <real>=<fake>]...');
  process.exit(1);
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const profile: unknown = JSON.parse(await readFile('private/profile.json', 'utf8'));
if (!isObject(profile)) throw new Error('private/profile.json is not an object');
const personal = isObject(profile.personal) ? profile.personal : {};
const location = isObject(personal.location) ? personal.location : {};
const links = isObject(profile.links) ? profile.links : {};

/** [真值, 假值]：整页替换 */
const everywhere: [string, string][] = [
  [str(personal.email), 'ada@example.com'],
  [str(personal.firstName), 'Ada'],
  [str(personal.lastName), 'Lovelace'],
  [str(personal.preferredName), 'Ada'],
  [str(location.zip), '94110'],
  [str(links.linkedin), 'https://www.linkedin.com/in/ada'],
  [str(links.github), 'https://github.com/ada'],
  [str(links.portfolio), 'https://ada.dev'],
  ...list(links.other).map((u): [string, string] => [str(u), 'https://ada.dev/more']),
  ...list(profile.education).map((e, i): [string, string] => [str(isObject(e) ? e.school : ''), `Example University ${i + 1}`]),
  ...list(profile.experience).flatMap((e, i): [string, string][] => {
    if (!isObject(e)) return [];
    return [
      [str(e.company), `Example Company ${i + 1}`],
      ...list(e.bullets).map((b): [string, string] => [str(b), 'Built and shipped software.']),
    ];
  }),
  [str(profile.summary), 'Software engineer.'],
  // 链接里的用户名（linkedin.com/in/<我>、github.com/<我>）
  ...[links.linkedin, links.github].map((u): [string, string] => [str(u).replace(/\/+$/, '').split('/').pop() ?? '', 'ada']),
  ...also,
];

// 电话：页面上的写法不一定和 profile 一样，按后 10 位数字的几种常见写法都换
const digits = str(personal.phone).replace(/\D/g, '').slice(-10);
if (digits.length === 10) {
  const [a, b, c] = [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6)];
  for (const form of [str(personal.phone), digits, `${a}-${b}-${c}`, `(${a}) ${b}-${c}`, `${a} ${b} ${c}`, `${a}.${b}.${c}`, `(${a})${b}-${c}`]) {
    everywhere.push([form, '4155550100']);
  }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

let html = await readFile(input, 'utf8');
// 长的先换：公司全名先于里面的名字
const pairs = everywhere.filter(([real]) => real.trim().length >= 3).sort((x, y) => y[0].length - x[0].length);
for (const [real, fake] of pairs) {
  for (const form of new Set([real, escapeHtml(real)])) html = html.replace(new RegExp(escapeRe(form), 'gi'), fake);
}
html = html.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, (email) => (email.endsWith('@example.com') ? email : 'ada@example.com'));

// 输入框里的值：城市、GPA 换掉（这两个在页面别处到处都是：地点、CSS 里的数字）；别的还有值的列出来
const city = str(location.city);
const gpas = list(profile.education)
  .map((e) => str(isObject(e) ? e.gpa : '').trim())
  .filter((g) => g !== '')
  .flatMap((g) => [g, String(Number.parseFloat(g))])
  .filter((g) => g !== 'NaN');
const filled: string[] = [];
const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`, 'i').exec(tag)?.[1];
const withoutCity = (value: string) => {
  let v = city.length >= 3 ? value.replace(new RegExp(escapeRe(city), 'gi'), 'San Francisco') : value;
  for (const g of new Set(gpas)) if (v.trim() === g) v = '3.9';
  return v;
};
const note = (tag: string, kind: string, value: string) =>
  filled.push(`${attr(tag, 'id') ?? attr(tag, 'name') ?? attr(tag, 'data-automation-id') ?? kind} (${value.length} chars)`);

const out = html
  .replace(/<input\b[^>]*>/gi, (tag) => {
    const type = (attr(tag, 'type') ?? 'text').toLowerCase();
    const value = attr(tag, 'value') ?? '';
    if (value === '' || ['hidden', 'checkbox', 'radio', 'submit', 'button', 'file'].includes(type)) return tag;
    note(tag, 'input', value);
    return tag.replace(/(\svalue=")([^"]*)"/i, (_m, start: string, v: string) => `${start}${withoutCity(v)}"`);
  })
  .replace(/(<textarea\b[^>]*>)([^]*?)(<\/textarea>)/gi, (_m, open: string, value: string, close: string) => {
    if (value === '') return `${open}${close}`;
    note(open, 'textarea', value);
    return `${open}${withoutCity(value)}${close}`;
  });

// 换完再查一遍：profile 里能认出我的值一个都不能剩
const leftover = pairs.filter(([real]) => out.toLowerCase().includes(real.toLowerCase())).length;
if (leftover > 0) {
  console.error(`[autofill] ${leftover} personal value(s) still in the page: not written`);
  process.exit(1);
}
await writeFile(output, out);
console.log(JSON.stringify({ output, replacedKinds: pairs.length, inputsWithValues: filled }, null, 2));
