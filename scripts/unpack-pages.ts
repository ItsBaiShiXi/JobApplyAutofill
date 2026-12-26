// 拆开 side panel 导出的页面（apply-autofill-pages-*.json.gz，lib/capture/exportPages.ts）：
// 每一份页面写成一个 .html（和 save-page.js 存的一样，能交给 scrub-fixture.ts），再写一份 summary.md（问题按出现在几次申请里排）
// 和 pages.json（每一份的说明，不带 HTML）。
// 文件里有我填的真实信息：只拆到 private/ 下面（默认 private/pages/<文件名>/），做 fixture 之前照常去掉个人信息。
//
// 用法：node scripts/unpack-pages.ts <apply-autofill-pages-….json.gz> [输出目录]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';

type Problem = { label: string; reason: string; kind: string };
type Page = {
  id: number;
  url: string;
  ats: string;
  company: string;
  title: string;
  step?: string;
  trigger: string;
  problems: Problem[];
  savedAt: number;
  html: string;
};
type Summary = { ats: string; label: string; reason: string; kind: string; jobs: number; companies: string[] };
type Export = { format: string; version: number; exportedAt: string; summary: Summary[]; pages: Page[] };

const [input, outArg] = process.argv.slice(2);
if (!input) {
  console.error('usage: node scripts/unpack-pages.ts <apply-autofill-pages-….json.gz> [out dir]');
  process.exit(1);
}

const data = JSON.parse(gunzipSync(await readFile(input)).toString('utf8')) as Export;
if (data.format !== 'apply-autofill-pages' || data.version !== 1) {
  console.error(`not an Apply Autofill pages export: ${String(data.format)} v${String(data.version)}`);
  process.exit(1);
}

const out = resolve(outArg ?? join('private', 'pages', basename(input).replace(/\.json\.gz$/, '')));
if (!out.startsWith(resolve('private') + sep)) {
  console.error(`refusing to write outside private/: ${out} (the pages hold your personal data)`);
  process.exit(1);
}
await mkdir(out, { recursive: true });

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
const files: string[] = [];
for (const page of data.pages) {
  const name = [String(page.id).padStart(3, '0'), page.ats, slug(page.company), slug(page.step ?? ''), page.trigger]
    .filter(Boolean)
    .join('-');
  await writeFile(join(out, `${name}.html`), page.html);
  files.push(name);
}

const meta = data.pages.map(({ html: _html, ...rest }, i) => ({ file: `${files[i] ?? ''}.html`, ...rest }));
await writeFile(join(out, 'pages.json'), `${JSON.stringify(meta, null, 2)}\n`);

const lines = [
  `# Saved pages exported ${data.exportedAt}`,
  '',
  `${data.pages.length} pages. Problems, most applications first (failed = Fill knew the answer but writing it went wrong; corrected = Fill wrote it from a rule or the profile and I changed it; unmatched = no rule or no profile value).`,
  '',
  '| ATS | Kind | Question | Reason | Applications | Companies |',
  '| --- | --- | --- | --- | --- | --- |',
  ...data.summary.map((s) =>
    [s.ats, s.kind, s.label, s.reason, String(s.jobs), s.companies.join(', ')].map((c) => c.replaceAll('|', '\\|')).join(' | '),
  ).map((row) => `| ${row} |`),
  '',
];
await writeFile(join(out, 'summary.md'), lines.join('\n'));
console.log(`[autofill] ${data.pages.length} pages, ${data.summary.length} problems → ${out}`);
