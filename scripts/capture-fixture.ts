// 把真实的 ATS 申请页保存成测试用的 fixture（fixtures/<ats>/<company>.html）。
// 只读取页面：不点击、不填写、不提交。保存前去掉 <script>，测试里不会执行别人的代码；
// 只留 application/ld+json（schema.org 的 JobPosting，Generic 兜底从里面读岗位和公司，浏览器不会执行它）。
// Greenhouse 页面另外从公开的 Job Board API 存一份 <company>.questions.json：
// react-select 的选项只在菜单打开时才在 DOM 里，静态 HTML 里没有，测选项要用这份。
// Ashby 页面加载时自己会请求表单定义（non-user-graphql?op=ApiJobPosting）：记下这个响应，
// 精简后同样存成 <company>.questions.json（每题的 path、题目、类型、必填、选项）。
//
// 用法：
//   npm run fixture -- <url> <out.html> [--frame <iframe URL 片段>] [--wait <CSS 选择器>] [--screenshot <png>]
// --wait：等这个元素出现再保存（默认等表单；没有表单的页面用，比如 Workday 的 JD 页）
// 例：
//   npm run fixture -- https://job-boards.greenhouse.io/acme/jobs/123 fixtures/greenhouse/acme.html
//   npm run fixture -- https://acme.com/careers?gh_jid=123 fixtures/greenhouse/acme-embed.html --frame greenhouse.io/embed
//   npm run fixture -- https://jobs.ashbyhq.com/acme/<uuid>/application fixtures/ashby/acme.html
//   npm run fixture -- https://apply.workable.com/acme/j/<id>/apply/ fixtures/generic/workable-acme.html
//   npm run fixture -- https://acme.wd1.myworkdayjobs.com/en-US/Careers/job/<地点>/<岗位> fixtures/workday/acme-jd.html --wait '[data-automation-id="jobPostingDescription"]'
// Workday 的申请表要登录，而且有 Cloudflare 人机验证（无头浏览器过不去，不绕过）：在自己的 Chrome 里用 scripts/save-page.js 存
import { chromium, type Frame } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const [url, out, ...rest] = process.argv.slice(2);
if (!url || !out) {
  console.error('usage: npm run fixture -- <url> <out.html> [--frame <iframe url part>] [--wait <selector>] [--screenshot <png>]');
  process.exit(1);
}
const option = (name: string): string | undefined => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : undefined;
};
const frameHint = option('--frame');
const screenshot = option('--screenshot');
const waitFor = option('--wait');

/** 直链 /<board>/jobs/<id> 和内嵌 /embed/job_app?for=<board>&token=<id> 两种 Greenhouse 地址 */
function greenhouseJob(frameUrl: string): { board: string; jobId: string } | undefined {
  const u = new URL(frameUrl);
  if (u.hostname !== 'job-boards.greenhouse.io' && u.hostname !== 'boards.greenhouse.io') return undefined;
  if (u.pathname.startsWith('/embed/job_app')) {
    const board = u.searchParams.get('for');
    const jobId = u.searchParams.get('token');
    return board && jobId ? { board, jobId } : undefined;
  }
  const m = /^\/([^/]+)\/jobs\/(\d+)/.exec(u.pathname);
  return m?.[1] && m[2] ? { board: m[1], jobId: m[2] } : undefined;
}

/** 只留和表单有关的部分（JD 正文 HTML 已经在 fixture 里了） */
const QUESTION_KEYS = [
  'title', 'company_name', 'absolute_url', 'location',
  'questions', 'location_questions', 'education', 'compliance', 'demographic_questions',
];

async function saveGreenhouseQuestions(frameUrl: string, htmlOut: string): Promise<string | undefined> {
  const job = greenhouseJob(frameUrl);
  if (!job) return undefined;
  const api = `https://boards-api.greenhouse.io/v1/boards/${job.board}/jobs/${job.jobId}?questions=true`;
  const res = await fetch(api);
  if (!res.ok) throw new Error(`${api} -> HTTP ${res.status}`);
  const data = (await res.json()) as Record<string, unknown>;
  const kept: Record<string, unknown> = { _source: api, _captured: new Date().toISOString().slice(0, 10) };
  for (const key of QUESTION_KEYS) if (key in data) kept[key] = data[key];
  const out = htmlOut.replace(/\.html$/, '') + '.questions.json';
  await writeFile(out, JSON.stringify(kept, null, 2) + '\n');
  return out;
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Ashby 的表单定义只留和题目有关的字段 */
function ashbyForm(form: unknown): Json | undefined {
  if (!isObject(form)) return undefined;
  return {
    id: form.id,
    sections: list(form.sections).filter(isObject).map((section) => ({
      title: section.title,
      descriptionHtml: section.descriptionHtml,
      isHidden: section.isHidden,
      fieldEntries: list(section.fieldEntries).filter(isObject).map((entry) => {
        const field = isObject(entry.field) ? entry.field : {};
        const kept: Json = { path: field.path, title: field.title, type: field.type };
        for (const key of ['isMany', 'selectableValues', 'locationTypes'] as const)
          if (key in field) kept[key] = field[key];
        return {
          id: entry.id, isRequired: entry.isRequired, isHidden: entry.isHidden,
          descriptionHtml: entry.descriptionHtml, field: kept,
        };
      }),
    })),
  };
}

async function saveAshbyQuestions(posting: unknown, source: string, htmlOut: string): Promise<string | undefined> {
  if (!isObject(posting)) return undefined;
  const kept: Json = {
    _source: source,
    _captured: new Date().toISOString().slice(0, 10),
    title: posting.title,
    locationName: posting.locationName,
    applicationForm: ashbyForm(posting.applicationForm),
    surveyForms: list(posting.surveyForms).map(ashbyForm),
  };
  const out = htmlOut.replace(/\.html$/, '') + '.questions.json';
  await writeFile(out, JSON.stringify(kept, null, 2) + '\n');
  return out;
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  // Ashby：记下页面自己请求到的表单定义（只读，不改请求）
  let ashbyPosting: { data: unknown; source: string } | undefined;
  page.on('response', async (res) => {
    const u = new URL(res.url());
    if (u.hostname !== 'jobs.ashbyhq.com' || u.searchParams.get('op') !== 'ApiJobPosting') return;
    try {
      const body: unknown = await res.json();
      const data = isObject(body) && isObject(body.data) ? body.data.jobPosting : undefined;
      if (data) ashbyPosting = { data, source: `${u.origin}${u.pathname}?op=ApiJobPosting` };
    } catch {
      // 响应读不出来就算了，HTML 照样保存
    }
  });
  await page.goto(url, { waitUntil: 'load', timeout: 60_000 });
  // 等网络安静下来，React 页面才渲染完；有的页面一直有长连接（Wealthfront 的 Lever 页），等不到就算了，下面还会等表单出现
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
  const frameList = () => page.frames().map((f) => `  ${f.url()}`).join('\n');

  let target: Frame = page.mainFrame();
  if (frameHint) {
    const frame = page.frames().find((f) => f.url().includes(frameHint));
    if (!frame) throw new Error(`no frame matching "${frameHint}". Frames:\n${frameList()}`);
    target = frame;
  }

  // 等表单渲染出来（新版 Greenhouse、Ashby 等是客户端渲染的）
  // attached 而不是默认的 visible：Breezy 的文件框藏着、文本框不在 <form> 里
  const ready = waitFor ?? 'input[type="file"], form input:not([type="hidden"])';
  try {
    await target.waitForSelector(ready, { state: 'attached', timeout: 30_000 });
  } catch {
    throw new Error(`${waitFor ? `"${waitFor}"` : 'no form'} not found in ${target.url()}. Frames:\n${frameList()}`);
  }
  await page.waitForTimeout(1500);

  const summary = await target.evaluate(() => {
    const q = (s: string) => document.querySelectorAll(s).length;
    return {
      forms: q('form'),
      visibleInputs: q('input:not([type=hidden])'),
      fileInputs: q('input[type=file]'),
      textareas: q('textarea'),
      selects: q('select'),
      comboboxes: q('[role=combobox]'),
      labels: q('label'),
    };
  });
  const html = await target.evaluate(() => {
    const root = document.documentElement.cloneNode(true) as HTMLElement;
    root.querySelectorAll('script:not([type="application/ld+json"]), noscript').forEach((el) => el.remove());
    return root.outerHTML;
  });

  const header = `<!-- fixture source: ${target.url()} | page: ${page.url()} | captured ${new Date().toISOString().slice(0, 10)} | scripts removed -->`;
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, `<!doctype html>\n${header}\n${html}\n`);
  if (screenshot) await page.screenshot({ path: screenshot, fullPage: true });
  const questions =
    (await saveGreenhouseQuestions(target.url(), out)) ??
    (ashbyPosting && (await saveAshbyQuestions(ashbyPosting.data, ashbyPosting.source, out)));

  console.log(JSON.stringify({ out, questions, bytes: html.length, page: page.url(), frame: target.url(), ...summary }, null, 2));
} finally {
  await browser.close();
}
