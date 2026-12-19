// 把真实的 ATS 申请页保存成测试用的 fixture（fixtures/<ats>/<company>.html）。
// 只读取页面：不点击、不填写、不提交。保存前去掉 <script>，测试里不会执行别人的代码。
// Greenhouse 页面另外从公开的 Job Board API 存一份 <company>.questions.json：
// react-select 的选项只在菜单打开时才在 DOM 里，静态 HTML 里没有，测选项要用这份。
//
// 用法：
//   npm run fixture -- <url> <out.html> [--frame <iframe URL 片段>] [--screenshot <png>]
// 例：
//   npm run fixture -- https://job-boards.greenhouse.io/acme/jobs/123 fixtures/greenhouse/acme.html
//   npm run fixture -- https://acme.com/careers?gh_jid=123 fixtures/greenhouse/acme-embed.html --frame greenhouse.io/embed
import { chromium, type Frame } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const [url, out, ...rest] = process.argv.slice(2);
if (!url || !out) {
  console.error('usage: npm run fixture -- <url> <out.html> [--frame <iframe url part>] [--screenshot <png>]');
  process.exit(1);
}
const option = (name: string): string | undefined => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : undefined;
};
const frameHint = option('--frame');
const screenshot = option('--screenshot');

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

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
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
  try {
    await target.waitForSelector('input[type="file"], form input:not([type="hidden"])', { timeout: 30_000 });
  } catch {
    throw new Error(`no form found in ${target.url()}. Frames:\n${frameList()}`);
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
    root.querySelectorAll('script, noscript').forEach((el) => el.remove());
    return root.outerHTML;
  });

  const header = `<!-- fixture source: ${target.url()} | page: ${page.url()} | captured ${new Date().toISOString().slice(0, 10)} | scripts removed -->`;
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, `<!doctype html>\n${header}\n${html}\n`);
  if (screenshot) await page.screenshot({ path: screenshot, fullPage: true });
  const questions = await saveGreenhouseQuestions(target.url(), out);

  console.log(JSON.stringify({ out, questions, bytes: html.length, page: page.url(), frame: target.url(), ...summary }, null, 2));
} finally {
  await browser.close();
}
