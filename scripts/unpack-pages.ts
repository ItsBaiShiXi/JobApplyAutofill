// 拆开扩展导出的申请页（apply-autofill-pages-*.json.gz，lib/capture/exportPages.ts），`npm run pages` 一条命令全做完：
//   1. 去 下载/apply-autofill/（扩展自动导出到这里）和 下载/（side panel 里手动导出的）找还没拆过的文件，一个个拆开：
//      每一份页面写成一个 .html（和 save-page.js 存的一样，能交给 scrub-fixture.ts），加 summary.md 和 pages.json（说明，不带 HTML）
//   2. 把所有拆过的合在一起写 private/pages/SUMMARY.md：哪些题出了问题，按出现在几次申请里排。改 adapter 从这里看起
// 只读下载文件夹，不删、不动里面的文件。
// 文件里有我填的真实信息：只拆到 private/ 下面，做 fixture 之前照常用 scrub-fixture.ts 去掉个人信息。
//
// 用法：npm run pages                      找下载文件夹里新的
//       npm run pages -- <文件或文件夹>…   只看这些（下载文件夹不在默认位置时）
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

type Problem = { label: string; reason: string; kind: string; detail?: string };
type PageInfo = {
  id: number;
  url: string;
  job: string;
  ats: string;
  company: string;
  title: string;
  step?: string;
  trigger: string;
  problems: Problem[];
  savedAt: number;
};
type Export = { format: string; version: number; exportedAt: string; pages: (PageInfo & { html: string })[] };
type Unpacked = PageInfo & { file: string };

const FILE = /^apply-autofill-pages-.*\.json\.gz$/;
const OUT = resolve('private', 'pages');

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

async function exportsIn(path: string): Promise<string[]> {
  if (!existsSync(path)) return [];
  if (!(await stat(path)).isDirectory()) return [path];
  return (await readdir(path)).filter((name) => FILE.test(name)).sort().map((name) => join(path, name));
}

/** 拆一个文件，返回拆出了几份。先写进临时文件夹、写完再改名：中途断了不会被当成拆过的 */
async function unpack(file: string, out: string): Promise<number> {
  const data = JSON.parse(gunzipSync(await readFile(file)).toString('utf8')) as Export;
  if (data.format !== 'apply-autofill-pages' || data.version !== 1) {
    throw new Error(`not an Apply Autofill pages export: ${String(data.format)} v${String(data.version)}`);
  }
  const temp = `${out}.partial`;
  await rm(temp, { recursive: true, force: true });
  await mkdir(temp, { recursive: true });
  const pages: Unpacked[] = [];
  for (const { html, ...page } of data.pages) {
    const parts = [String(page.id).padStart(3, '0'), slug(page.ats), slug(page.company), slug(page.step ?? ''), slug(page.trigger)];
    const name = `${parts.filter(Boolean).join('-')}.html`;
    await writeFile(join(temp, name), html);
    pages.push({ file: name, ...page });
  }
  await writeFile(join(temp, 'pages.json'), `${JSON.stringify(pages, null, 2)}\n`);
  await writeFile(join(temp, 'summary.md'), summary(`Saved pages exported ${data.exportedAt}`, pages));
  await rename(temp, out);
  return pages.length;
}

/** 问题按 ATS + 种类 + 题目 + 原因归在一起，出现在越多申请里的越前面 */
function summary(title: string, pages: readonly Unpacked[]): string {
  type Group = { problem: Problem; ats: string; jobs: Set<string>; companies: Set<string>; example: string };
  const groups = new Map<string, Group>();
  for (const page of pages) {
    for (const problem of page.problems) {
      const key = [page.ats, problem.kind, problem.label.toLowerCase().trim(), problem.reason].join('\u0000');
      const group = groups.get(key) ?? { problem, ats: page.ats, jobs: new Set(), companies: new Set(), example: page.file };
      group.jobs.add(page.job || page.url);
      if (page.company) group.companies.add(page.company);
      group.example = page.file; // 最近的一份
      groups.set(key, group);
    }
  }
  const order = ['failed', 'corrected', 'unmatched'];
  const rows = [...groups.values()].sort(
    (a, b) => b.jobs.size - a.jobs.size || order.indexOf(a.problem.kind) - order.indexOf(b.problem.kind),
  );
  const cell = (text: string) => text.replace(/\s+/g, ' ').replaceAll('|', '\\|');
  const jobs = new Set(pages.map((p) => p.job || p.url)).size;
  return [
    `# ${title}`,
    '',
    `${pages.length} pages from ${jobs} applications. failed = Fill knew the answer but writing it went wrong; corrected = Fill wrote it from a rule or the profile and I changed it; unmatched = no rule or no profile value.`,
    '',
    '| ATS | Kind | Question | Reason | Applications | Companies | Latest page |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map(
      ({ problem, ats, jobs: seen, companies, example }) =>
        `| ${[ats, problem.kind, problem.label, problem.reason, String(seen.size), [...companies].slice(0, 5).join(', '), example].map(cell).join(' | ')} |`,
    ),
    '',
  ].join('\n');
}

const args = process.argv.slice(2);
const downloads = join(homedir(), 'Downloads');
const sources = args.length > 0 ? args : [join(downloads, 'apply-autofill'), downloads];
const found = (await Promise.all(sources.map(exportsIn))).flat();

let failed = false;
for (const file of found) {
  const out = join(OUT, basename(file).replace(/\.json\.gz$/, ''));
  if (existsSync(out)) continue; // 拆过了
  try {
    console.log(`[autofill] ${basename(file)}: ${await unpack(file, out)} pages → ${out}`);
  } catch (err) {
    failed = true;
    console.error(`[autofill] ${file}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

const all: Unpacked[] = [];
for (const dir of existsSync(OUT) ? (await readdir(OUT)).sort() : []) {
  const index = join(OUT, dir, 'pages.json');
  if (dir.endsWith('.partial') || !existsSync(index)) continue;
  const pages = JSON.parse(await readFile(index, 'utf8')) as Unpacked[];
  all.push(...pages.map((p) => ({ ...p, file: `${dir}/${p.file}` })));
}
if (all.length > 0) {
  await writeFile(join(OUT, 'SUMMARY.md'), summary('All saved pages', all));
  console.log(`[autofill] ${all.length} pages in all → ${join(OUT, 'SUMMARY.md')}`);
} else {
  console.log(`[autofill] no exported pages in ${sources.join(' or ')}`);
}
if (failed) process.exitCode = 1;
