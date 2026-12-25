// 在自己的 Chrome 里把当前页面存成 fixture 用的 HTML：Workday 申请表要登录，又有 Cloudflare 人机验证，
// 无头浏览器（npm run fixture）进不去，也不去绕过。
// 用法：在申请页按 F12 → Console，粘贴这整段，回车（第一次粘贴 Chrome 会要求先输入 allow pasting）。
// 回车后等 WAIT 秒再存：要存下拉框展开时的样子，就在这几秒里回到页面上把它点开（点开后别再点别处）。
// 文件下载到“下载”文件夹，名字是 workday-<公司>-<这一步>[-open]-<时间>.html（-open：存的时候有展开的下拉框）。
// 只读：不点击、不填写，也不往任何地方发送；和 capture-fixture.ts 一样去掉 <script>。
// 输入框里已经填的值也会存下来：每一步最好还没填就先存。存下来的文件先放 private/，去掉个人信息后再进 fixtures/。
(() => {
  const WAIT = 5;
  const save = () => {
    const root = document.documentElement.cloneNode(true);
    // apply-autofill：本扩展的浮层（npm run dev 打开的 Chrome 里会有），不是页面自己的
    root.querySelectorAll('script:not([type="application/ld+json"]), noscript, apply-autofill').forEach((el) => el.remove());
    // 进度条当前这一步里有两个 label：“current step 2 of 6” 和步骤名（My Experience），取步骤名
    const active = document.querySelector('[data-automation-id="progressBarActiveStep"]');
    const step = [...(active?.querySelectorAll('label') ?? [])].pop()?.textContent || active?.textContent || document.title;
    const open = document.querySelector('[aria-expanded="true"]') ? '-open' : '';
    const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    const site = location.hostname.split('.')[0];
    const name = `workday-${slug(site)}-${slug(step) || 'page'}${open}-${Date.now()}.html`;
    const header = `<!-- fixture source: ${location.href} | captured ${new Date().toISOString().slice(0, 10)} | scripts removed -->`;
    const blob = new Blob([`<!doctype html>\n${header}\n${root.outerHTML}\n`], { type: 'text/html' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    console.log('[autofill] saved', name);
  };
  console.log(`[autofill] saving this page in ${WAIT} s (open a dropdown now if you want it in the file)`);
  setTimeout(save, WAIT * 1000);
})();
