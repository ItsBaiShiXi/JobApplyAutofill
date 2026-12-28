import { expect, test } from './fixtures';
import { seedStorage } from './seed';

const html = (body: string) => `<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`;

test('the popup opens the settings page', async ({ context, extensionId }) => {
  await seedStorage(context); // 没有 profile 时打开的是向导（setup.spec.ts）
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  const [options] = await Promise.all([
    context.waitForEvent('page'),
    popup.getByRole('button', { name: 'Settings' }).click(),
  ]);
  await expect(options).toHaveURL(`chrome-extension://${extensionId}/options.html`);
  await expect(options.getByRole('heading', { name: 'Apply Autofill — Settings' })).toBeVisible();
});

test('the content script runs on ATS pages, including embedded iframes, and nowhere else', async ({ context }) => {
  // 不访问真实网站：拦截请求，返回本地 HTML
  await context.route(/^https:\/\/(boards|job-boards)\.greenhouse\.io\//, (route) =>
    route.fulfill({ contentType: 'text/html', body: html('<h1>Software Engineer</h1>') }),
  );
  await context.route(/^https:\/\/careers\.example\.com\//, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: html('<h1>Acme careers</h1><iframe src="https://boards.greenhouse.io/embed/job_app?for=acme&token=1"></iframe>'),
    }),
  );

  const page = await context.newPage();
  const detections: Promise<{ ats: unknown; frame: unknown }>[] = [];
  page.on('console', (msg) => {
    if (!msg.text().startsWith('[autofill] detected')) return;
    detections.push(
      (async () => {
        const [, ats, info] = await Promise.all(msg.args().map((a) => a.jsonValue()));
        return { ats, frame: (info as { frame: string }).frame };
      })(),
    );
  });

  await page.goto('https://job-boards.greenhouse.io/acme/jobs/1');
  await expect.poll(() => detections.length).toBe(1);
  expect(await detections[0]).toEqual({ ats: 'greenhouse', frame: 'top' });

  // 公司官网：顶层页面不匹配，内嵌的 Greenhouse iframe 匹配
  await page.goto('https://careers.example.com/jobs');
  await expect.poll(() => detections.length).toBe(2);
  expect(await detections[1]).toEqual({ ats: 'greenhouse', frame: 'iframe' });

  await page.waitForTimeout(500); // 给顶层页面一点时间：它不应该有任何检测日志
  expect(detections).toHaveLength(2);
});
