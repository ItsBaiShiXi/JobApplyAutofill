# Job Apply Autofill — Chrome 扩展实施计划

Dec 7, 2026 · @sz

> 修订 Dec 16, 2026：按评审意见调整了敏感题处理、字段匹配策略、投递记录结构、API key 存储位置和仓库布局。

## 目标与范围

做一个自用的 Chrome MV3 扩展：打开申请页后一键填完所有字段，并上传简历；最后由我检查、手动点 Submit。岗位搜索交给 Claude Duet，扩展只负责“填”和“记”。

**做：**

- 自动识别 ATS（Greenhouse、Lever、Ashby 优先，Workday 最后）
- 填写个人信息、教育、工作经历、链接、工作授权、EEO 等固定字段
- 从扩展内部上传简历 PDF 和 cover letter，不依赖本地文件选择框
- 对自由文本题调用 Claude API 生成草稿；初期全部由我审阅，随着确认过的答案积累，按题型逐步放开自动写入
- 消费 Duet 产出的岗位队列，逐个打开、填写，并回写投递状态

**不做：**

- 不自动点击 Submit，不绕过 CAPTCHA，也不批量无人值守投递
- 不自动注册 ATS 账号、不存账号密码（Workday 账号由我手动登录）
- 不让 LLM 驱动点击和导航（通用 agent 式的“看页面再决定点哪里”）；定位字段走确定性的 adapter，LLM 只负责答题

**成功标准：**

- Greenhouse / Lever / Ashby 页面上，从打开到可提交的人工时间不超过 60 秒
- 固定字段填充正确率 ≥ 95%，简历上传成功率 100%
- 每次投递都自动记一行（公司、岗位、URL、时间、状态）

## 整体架构

整个系统分三层：Duet 产出岗位队列，扩展负责打开和填写，我负责最后一步。扩展内部只有 background 能联网调用 Claude API、读写队列和记录；content script 只碰页面和 `chrome.storage.local`。

*Diagram: 搜索交给 Duet，扩展只负责填表和记录，提交由我完成 (整体架构 · Duet、扩展三层、Claude API、人工提交)*

消息只在两个方向流动：background 打开标签页；content script 把待答题和投递记录发回 background。

## 技术选型与项目结构

技术栈选 TypeScript + WXT（基于 Vite 的扩展框架），UI 用 React（`@wxt-dev/module-react`）。存储分两处：profile 和简历用 WXT 自带的 storage（底层是 `chrome.storage.local`），队列和投递记录用扩展自己的 IndexedDB（`idb` 库）。content script 保持原生 DOM 操作，不引入 React；浮层用 WXT 的 `createShadowRootUi` 挂在 Shadow DOM 里。

| 层 | 选择 | 理由 |
| --- | --- | --- |
| 扩展规范 | Manifest V3 | Chrome 现行标准；background 跑在 service worker 里 |
| 框架 | WXT | 基于 Vite；`wxt` dev 会自动打开一个已加载扩展的浏览器并热更新；按文件约定生成 manifest；自带 storage 封装和 content script 的 Shadow DOM UI 工具；维护活跃 |
| 语言 | TypeScript strict | adapter 多、字段多，类型能防低级错误 |
| UI | React + Tailwind（`@wxt-dev/module-react`） | 只用在 popup、options、side panel、岗位页 |
| 存储 | WXT storage（`local:` 前缀）+ IndexedDB（`idb`） | profile 和简历（base64）放 storage.local，content script 能直接读；队列、投递记录和 API key 放扩展自己的 IndexedDB，content script 读不到 |
| LLM | Claude API（官方 SDK `@anthropic-ai/sdk`，流式，只从 background 发出） | key 不暴露给页面；SDK 只打进 background.js，content script 里没有 |
| 测试 | Vitest（配 WXT 的测试插件）+ Playwright（加载 `.output/chrome-mv3-e2e`，和日常用的构建分开） | 单元测字段匹配，E2E 测真实表单 fixture |

目录结构：

```
JobApplyAutofill/                 # 仓库根目录，WXT 项目直接放在这里
├── PLAN.md                       # 本文档
├── CLAUDE.md
├── wxt.config.ts                 # manifest 字段、模块、权限
├── entrypoints/                  # 这里的每个文件/文件夹都会被当成入口，普通模块不要放这里
│   ├── background.ts             # defineBackground：消息路由、LLM 调用、队列调度
│   ├── ats.content/
│   │   └── index.ts              # defineContentScript：检测 ATS → 挂浮层 → 等用户点 Fill
│   ├── generic.content/
│   │   └── index.ts              # Generic 兜底：不写进 manifest，popup 的 “Fill this page” 按需注入
│   ├── feed.content/
│   │   └── index.ts              # Duet 的岗位网页：读里面的岗位 JSON，交给 background
│   ├── options/                  # index.html + main.tsx：编辑 profile、上传简历、API key；#setup 是第一次使用的向导
│   ├── practice/                 # 练习申请页（向导第 3 步）
│   ├── sidepanel/                # index.html + main.tsx：队列面板 + 投递记录
│   ├── jobs/                     # index.html + main.tsx：岗位页（jobs.html），大屏幕上看全部岗位
│   └── popup/                    # index.html + main.tsx
├── lib/
│   ├── applications/             # 投递记录：从哪来的（source）、从页面上认出岗位（readPage）、表单先填什么（prefill）
│   ├── background/
│   │   ├── handleMessage.ts      # 消息路由：校验发送方和内容，写投递记录、打开 options 页
│   │   ├── fillPage.ts           # “Fill this page”：executeScript 注入 generic.content，记下放行的网站
│   │   ├── sender.ts             # 消息是不是岗位所在页面发的（投递记录和答题共用）
│   │   ├── answerPort.ts         # 答题端口：校验请求、发进度和心跳、页面断开就取消
│   │   ├── llm.ts                # 调 Claude：普通题 / 敏感题两次并行调用，结果按题序拼回
│   │   ├── llmCache.ts           # 答过的题的缓存（storage.local，300 条，30 天）
│   │   └── queue.ts              # 岗位队列：导入、开 tab、状态更新
│   ├── llm/
│   │   ├── models.ts             # 可选模型、价格、设置页选的模型
│   │   ├── prompt.ts             # 哪些题交给 LLM、给模型看什么、答案逐题对回
│   │   └── ask.ts                # content script 一侧：连答题端口、等结果
│   ├── engine/                   # 通用填表原语（与 ATS 无关）
│   │   ├── setValue.ts
│   │   ├── uploadFile.ts
│   │   ├── select.ts             # 原生 select（含 jQuery Select2 包装的）+ react-select + combobox
│   │   ├── suggest.ts            # 没有 ARIA 的联想输入框：输入 → 等联想项 → 点选（Lever 的 Current location）
│   │   ├── choice.ts             # radio / checkbox
│   │   ├── waitFor.ts            # MutationObserver 等待元素出现
│   │   ├── labelFor.ts           # 字段的题目文字
│   │   ├── pickOption.ts         # 按文字挑选项，拿不准返回 undefined
│   │   ├── events.ts             # realClick、pressKey
│   │   └── index.ts
│   ├── adapters/
│   │   ├── index.ts              # 已实现的 adapter 清单 + detectAdapter
│   │   ├── types.ts              # AtsAdapter 接口
│   │   ├── greenhouse.ts
│   │   ├── lever.ts
│   │   ├── ashby.ts
│   │   ├── workday.ts
│   │   └── generic.ts            # 兜底：按无障碍语义和常见写法读题，没有专门的选择器
│   ├── mapping/
│   │   ├── fieldMatcher.ts       # label → profile key
│   │   ├── rules.ts              # 正则 / 关键词表
│   │   └── sensitive.ts          # 敏感题识别（范围比 rules 宽）
│   ├── fill/
│   │   ├── fillForm.ts           # 点 Fill 之后的流程：上传简历 → 找题 → 定值 → 写入，最多扫 3 遍
│   │   └── record.ts             # FillReport → 投递记录
│   ├── capture/                  # 自动存页面：什么时候存（watch）、存什么（serialize）、要修的问题、汇总和提醒、导出
│   ├── learn/                    # 点 Next / Submit 时记下我自己填、改过的答案，等我在 side panel 里确认
│   └── overlay/                  # 浮层 UI（原生 DOM）：Fill / Review / Mark submitted；highlight.ts 是 debug 高亮
│                                 # attach.ts 挂浮层（两个 content script 共用），overlay.css 只作用于 Shadow DOM 内
├── utils/                        # WXT 会自动导入这里的导出
│   ├── storage.ts                # storage.defineItem：profile、文档
│   ├── profile.ts                # Profile 类型 + zod schema
│   ├── db.ts                     # 扩展自己的 IndexedDB（idb）：队列、投递记录、API key、自动存下来的页面、等我确认的答案
│   └── messages.ts               # content / popup ↔ background 消息类型
├── fixtures/                     # 保存下来的各 ATS 表单 HTML
└── tests/
```

配置关键项。manifest 字段写在 `wxt.config.ts`，content script 的匹配规则写在它自己的入口文件里，WXT 构建时合并成最终的 manifest；options、sidepanel、popup 按目录名自动注册。

```ts
// wxt.config.ts
import { defineConfig } from "wxt";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: {
    name: "Apply Autofill",
    // activeTab：我点工具栏图标时临时放行当前标签页，“Fill this page” 靠它注入 Generic 兜底
    // downloads、offscreen：存下来的页面和 applications.csv 自动写进下载文件夹
    permissions: ["storage", "unlimitedStorage", "tabs", "sidePanel", "scripting", "activeTab", "downloads", "offscreen"],
    host_permissions: [
      "https://boards.greenhouse.io/*", "https://job-boards.greenhouse.io/*",
      "https://jobs.lever.co/*", "https://jobs.ashbyhq.com/*",
      "https://*.myworkdayjobs.com/*",
      "https://api.anthropic.com/*",
    ],
    // 公司官网内嵌的 Greenhouse / Ashby iframe 按 iframe 自己的 URL 匹配，上面的域名已经覆盖，不需要额外的 host 权限
    // 只投美国岗位，不加欧洲域名（job-boards.eu.greenhouse.io、jobs.eu.lever.co）
  },
});
```

```ts
// entrypoints/ats.content/index.ts（简化）
import "@/lib/overlay/overlay.css";

export default defineContentScript({
  matches: ATS_MATCHES,             // lib/adapters/ats.ts 里的域名清单
  allFrames: true,
  runAt: "document_idle",
  cssInjectionMode: "ui",           // CSS 只注入到 Shadow DOM，不污染申请页

  async main(ctx) {
    const adapter = detectAdapter(new URL(location.href), document);
    if (!adapter) return;           // allFrames 下每个 iframe 都会跑一次，不匹配直接退出

    // lib/overlay/attach.ts：createShadowRootUi（name "apply-autofill"，isolateEvents）+ mountOverlay（原生 DOM）
    const ui = await createOverlayUi(ctx, adapter);
    // 表单是 React 渲染的，要等它出来；站内跳转（pushState）换了岗位就拿掉旧浮层重来
    const mountWhenFormAppears = async () => { ui.remove(); await waitFor(() => adapter.isApplicationForm(document), ...); ui.mount(); };
    ctx.addEventListener(window, "wxt:locationchange", mountWhenFormAppears);
    await mountWhenFormAppears();
  },
});
```

嵌在公司官网里的 Greenhouse iframe（`job-boards.greenhouse.io/embed/job_app?for=<公司>&token=<岗位 id>&validityToken=...`，`validityToken` 每次打开都不一样）同样会命中 matches。因为设了 `allFrames: true`，content script 会直接跑在 iframe 里面，不需要跨域访问父页面。定时器和事件监听用 `ctx.setTimeout`、`ctx.addEventListener`：扩展重新加载后，旧的 content script 会自动失效，不会和新的重复填表。

## 数据模型

一共四类数据：Profile（我是谁）、Documents（简历文件）、Queue（要投的岗位）、Applications（投递记录），另外还有单独存放的 API key 和自动存下来的申请页（Saved pages）。Profile 用 zod 定义 schema，options 页编辑，可以导出导入 JSON 备份。

**Profile**（`chrome.storage.local`，key = `profile`）：

```ts
export const ProfileSchema = z.object({
  personal: z.object({
    firstName: z.string(), lastName: z.string(), preferredName: z.string().optional(),
    email: z.string().email(), phone: z.string(),
    location: z.object({ city: z.string(), state: z.string(), country: z.string(), zip: z.string().optional() }),
  }),
  links: z.object({
    linkedin: z.string().url().optional(), github: z.string().url().optional(),
    portfolio: z.string().url().optional(), other: z.array(z.string().url()).default([]),
  }),
  education: z.array(z.object({
    school: z.string(), degree: z.string(), major: z.string(),
    start: z.string(), end: z.string(), gpa: z.string().optional(),
  })),
  experience: z.array(z.object({
    company: z.string(), title: z.string(), location: z.string().optional(),
    start: z.string(), end: z.string().optional(), current: z.boolean().default(false),
    bullets: z.array(z.string()),
  })),
  workAuth: z.object({
    usCitizen: z.boolean(),           // true；也用来回答 ITAR / export control / "U.S. person" 类题目
    authorizedUS: z.boolean(), needsSponsorshipNow: z.boolean(), needsSponsorshipFuture: z.boolean(),
    clearance: z.string().optional(),  // 如果以后申请需要 security clearance 的岗位
    note: z.string().optional(),
  }),
  preferences: z.object({
    relocate: z.boolean(), remote: z.enum(["remote", "hybrid", "onsite", "any"]),
    startDate: z.string(), salaryExpectation: z.string().optional(),
    howDidYouHear: z.array(z.string()),  // 按优先级排的来源："Company website", "LinkedIn", "Indeed", "Job board", "Other"
  }),
  eeo: z.object({ gender: z.string(), hispanicLatino: z.string(), race: z.string(), veteran: z.string(), disability: z.string() })
    .partial(),          // 每项默认都可以填 "Decline to self-identify"
  answers: z.record(z.string(), z.string()),  // 复用的固定答案（Phase 3 答案库）；how did you hear 已挪到 preferences.howDidYouHear
  skills: z.array(z.string()),
  summary: z.string(),   // 给 LLM 用的个人简介，200–400 词
});
```

实现时按 zod v4 的写法（`z.email()`、`z.url()`），上面是示意。

**Documents**（`chrome.storage.local`，key = local:`doc:<id>`；manifest 加 `unlimitedStorage` 权限）。这里不能放 IndexedDB：content script 跑在页面的 origin 下，它打开的 IndexedDB 是招聘网站的，不是扩展的。

```ts
type StoredDoc = {
  id: string;                 // "resume-swe", "resume-robotics", "cover-letter"
  kind: "resume" | "cover_letter" | "transcript";
  fileName: string;           // 上传时用的文件名，例如 "Shengzhe_Zhang_Resume.pdf"
  mime: string;               // "application/pdf"
  base64: string;             // 文件内容；content script 用 atob 还原成 Blob
  text: string;               // 用 pdf.js 抽出的纯文本，给 LLM 当上下文
  tags: string[];             // 兼作岗位标题关键词，用来自动挑简历（见下）
  updatedAt: number;
};
```

现在有两份简历：`resume-swe`（Version A，通用软件岗）和 `resume-robotics`（Version B，机器人 / 自动驾驶 / 仿真类岗位）。ID、类型、上传文件名、tags 保存后都能在 options 页改，改 ID 时队列和投递记录里的引用会一起更新。

**按岗位标题自动挑简历**（`lib/docs/pickResume.ts`）：

- 优先级：队列条目指定的 `resumeId` → 按岗位标题自动挑 → 默认简历；队列指定的那份已经删掉了，就照常自动挑
- 每份简历的 tags 兼作标题关键词：不区分大小写，按单词前缀匹配（`robot` 能命中 "Robotics"），多词 tag 按短语匹配，要连续出现（`motion planning`）；不到 4 个字母的词只认整词（`ai` 不命中 "Airbnb"）；命中 tag 最多的那份胜出
- 都没命中，或者最多的几份平手：用 tags 里带 `default` 的那份；没有 `default` 时，只有一份简历就用它，否则不挑（`default` 不止一份也算拿不准），由我在浮层里选
- 只看类型是 resume 的文档，cover letter 的 tags 不参与
- 浮层的简历下拉框默认选中自动挑的结果，并显示理由（例如 "matched: robotics"），可以手动改
- 建议的 tags：`resume-swe` 只放 `default`（不放 "software" 之类的词，否则 "Robotics Software Engineer" 会两边都命中而打平）；`resume-robotics` 放 `robotics, robot, autonomy, autonomous, perception, controls, motion planning, manipulation, embodied, slam, reinforcement learning, simulation`

**API key**（扩展自己的 IndexedDB，store `secrets`）：只有 background 和 options 页能访问。页面本身读不到 content script 的数据，但 content script 和页面共用一个渲染进程，渲染进程一旦被攻破，content script 能读的东西都可能泄露；`chrome.storage.local` 对 content script 开放，所以 key 不放那里。

**Queue item**（IndexedDB store `queue`）：

```ts
type QueueItem = {
  id: string;                 // jobKey(url)：归一化 URL（去掉 utm_* 等跟踪参数），用来去重；和 ApplicationRecord.id 用同一个函数
                              // Greenhouse 的直链、boards. 旧链接、内嵌 iframe 链接先统一成 https://job-boards.greenhouse.io/<公司>/jobs/<id>
  url: string;
  company: string; title: string; location?: string;
  ats?: "greenhouse" | "lever" | "ashby" | "workday" | "other";  // 导入时按 URL 推断
  resumeId?: string;          // 指定用哪份简历
  priority: number;
  source: "duet" | "manual";
  status: "queued" | "opened" | "filled" | "submitted" | "skipped" | "error";
  beforeSubmitted?: QueueItem["status"];  // 标成 submitted 之前的状态，撤回时恢复
  notes?: string;
  addedAt: number;
};
```

**Application record**（IndexedDB store `applications`）：

```ts
type QuestionType = "why_company" | "why_role" | "experience_with_x" | "availability" | "sensitive" | "other";

type ApplicationRecord = {
  id: string;                 // jobKey(url)；同一页面重复点 Fill 时 upsert 这一条，不新增
  queueId?: string;
  url: string; company: string; title: string; ats: string;
  companyKey: string;         // 归一化公司名（小写、去掉 Inc / LLC / 标点），用于同公司计数
  resumeId: string;
  createdAt: number;          // 第一次 Fill 的时间
  updatedAt: number;          // 最近一次 Fill 或状态变更的时间
  filledFields: number; unfilledLabels: string[];   // 没填上的字段，用来改进 adapter
  llmAnswers: {
    question: string; answer: string;
    type: QuestionType;       // 按题型统计修改率，决定 L2 放开哪些题型
    confidence: number;       // 模型给的 0–1
    edited: boolean;          // 我在 Review 里改过没有
  }[];
  submittedAt?: number;
  status: "filled" | "submitted";
  source?: "duet" | "linkedin" | "indeed" | "friend" | "recruiter" | "other";  // 认不出、我也没选的没有
  notes?: string;
  addedBy?: "submit" | "me";  // 没经 Fill 的：看到提交成功收进来的 / 我自己加的
  progress?: { stage: "assessment" | "interview" | "offer" | "rejected"; at: number }[];  // 投出去以后走过的每一步；没有 = 还在等
};
// IndexedDB 索引：[companyKey, createdAt]（按公司查投递记录，浮层提醒 30 天内同公司投了几个）、status
```

`unfilledLabels` 是改进 adapter 最主要的数据来源：每周把出现最多的未匹配 label 加进规则表。

**Saved page**（IndexedDB store `pages` 放说明、`pageHtml` 放 HTML，2026-12-25 数据库升到第 2 版）：我投递时自动存下来的申请页，攒够了导出来改 adapter（见「测试与调试 → 自动存页面」）。

```ts
type SavedPage = {
  id: number;                 // 存的先后，从 1 开始；pageHtml 用同一个 key
  url: string; job: string;   // job = jobKey(url)，汇总时按它数“几次申请”
  ats: string; company: string; title: string; step?: string;
  trigger: "list" | "advance" | "fill";   // 我打开了列表 / 我点了 Next 或 Submit / Fill 刚填完
  fingerprint: string;        // 页面“样子”的指纹，一样的不再存
  problems: { label: string; reason: string; kind: "failed" | "corrected" | "unmatched"; detail?: string }[];
  savedAt: number;
  exportedAt: number;         // 0 = 还没导出
};
// IndexedDB 索引：fingerprint
```

**Learned answer**（IndexedDB store `learned`，2026-12-25 数据库升到第 3 版）：我在申请页上自己填、改过的答案，等我在 side panel 里确认（见「字段映射与 LLM 答题 → 记下我自己填的答案」）。

```ts
type LearnedAnswer = {
  key: string;                // answerKey(题目, 说明)，和答案库同一个 key；一道题一条
  label: string; description?: string;
  answer: string;
  how: "typed" | "corrected"; // Fill 没填、我填的 / 答案库或 Claude 的答案我改掉了
  was?: string;               // corrected：原来的答案
  seen: number;               // 同样的答案出现在几次申请里（同一个岗位只算一次；换了答案从 1 算起）
  jobs: string[];             // jobKey，最近 20 个
  companies: string[];        // 最近 5 家
  updatedAt: number;
};
// 最多 200 条，多了删最久没出现的
```

## 核心填表引擎

引擎是一组和 ATS 无关的原语，adapter 只负责“找到哪个元素、填什么值”，真正怎么写进去由引擎处理。所有原语都要能 await，失败时抛出带 label 的错误，方便汇总到 `unfilledLabels`。

**1. 受控输入（React / Vue）。** 直接赋值 `el.value = x` 不会触发框架的 onChange。要调用原型上的原生 setter，再派发事件：

```ts
export function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
  el.focus();
  setter.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.dispatchEvent(new FocusEvent("blur", { bubbles: true }));   // 部分表单在 blur 时才校验
}
```

**2. 文件上传。** 从 `chrome.storage.local` 读出 base64，还原成 File，再通过 DataTransfer 塞给 `<input type=file>`：

```ts
export async function uploadDoc(input: HTMLInputElement, docId: string) {
  const doc = (await storage.getItem<StoredDoc>(`local:doc:${docId}`))!;   // WXT storage，底层就是 chrome.storage.local
  const bytes = Uint8Array.from(atob(doc.base64), c => c.charCodeAt(0));
  const file = new File([bytes], doc.fileName, { type: doc.mime, lastModified: Date.now() });
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

// 只有拖拽区、没有可见 input 的情况：对 dropzone 派发 drop
export function dropFile(zone: Element, file: File) {
  const dt = new DataTransfer(); dt.items.add(file);
  for (const type of ["dragenter", "dragover", "drop"])
    zone.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
}
```

上传后用 `waitFor` 确认页面上出现了文件名，或者“Uploading…”消失，才算成功。简历第一个上传。Lever 上传后会解析简历、回填字段，但只回填没被动过的框（见「ATS adapter 设计 → Lever」）：我们写值时派发 change，填过的框它不会再改，所以不用等解析完。

**3. 下拉框。** 有三种，按顺序判断：

- 原生 `<select>`：按 option 文本模糊匹配，用 `HTMLSelectElement.prototype` 的 value setter 写入，再派发 `change`
- react-select（Greenhouse 新版 job-boards 常见，class 包含 `select__control`）：对 control 派发 `mousedown` 打开菜单，用 `setNativeValue` 往内部 input 输入关键词，等 `[role=option]` 出现后点匹配项。选项只在菜单打开时才在 DOM 里，所以 `readOptions(field)` 也归引擎：打开菜单 → 读 `[role=option]` → 按 Esc 关上；adapter 扫描时拿不到选项
- ARIA combobox（Ashby 的地点；Workday 以后再看）：在 `[role=combobox]` 输入框里写要填的值去搜，按输入框的 `aria-controls` 找到 `[role=listbox]`（常挂在 body 下的浮层里，只在展开时才有），等新的 `[role=option]` 出现后挑一项点下去，确认框里变成了这一项；挑不出来就清空输入框（`lib/engine/combobox.ts`）
- 按钮组形式的单选（Ashby 的 Yes/No）：每个选项是一个 `aria-pressed` 的 button，点对应的那个，等它变成 `aria-pressed="true"`；已经按下的不再点，再点一次会取消选中（`lib/engine/toggle.ts`）
- jQuery Select2（Lever 上很长的学校下拉）：原生 select 加了 `select2-hidden-accessible`（aria-hidden、1px），旁边画一个 `.select2-container`。值还在原生 select 上，Select2 监听它的 change 更新显示，所以照原生 select 写；扫描时看画出来的控件是否可见，高亮也画在它上面
- 没有 ARIA 的联想输入框（Lever 的 Current location）：adapter 在 `FieldDescriptor.suggestions` 里给出联想列表和列表项选择器；引擎输入要填的值、按一下键触发搜索，等新的联想项出现后精确挑一项点下去；没等到就再搜一次，还是没有或挑不出来就清空输入框

```ts
export function realClick(el: Element) {
  const opts = { bubbles: true, cancelable: true, view: window };
  el.dispatchEvent(new PointerEvent("pointerdown", opts));
  el.dispatchEvent(new MouseEvent("mousedown", opts));
  el.dispatchEvent(new PointerEvent("pointerup", opts));
  el.dispatchEvent(new MouseEvent("mouseup", opts));
  el.dispatchEvent(new MouseEvent("click", opts));
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const PLACEHOLDER = /^(select|choose|please select)\b/;

/**
 * 只在有把握时返回选项；拿不准就返回 undefined，交给 LLM / Review，绝不猜。
 * strict：只接受精确匹配（敏感题从答案库复用时用）。
 */
export function pickOption(options: Element[], wanted: string[], mode: "loose" | "strict" = "loose"): Element | undefined {
  const items = options
    .map(el => ({ el, text: norm(el.textContent ?? "") }))
    .filter(o => o.text !== "" && !PLACEHOLDER.test(o.text));      // 跳过空选项和 "Select..." 占位项
  for (const w of wanted.map(norm).filter(Boolean)) {               // wanted 按优先级给多个候选
    const exact = items.filter(o => o.text === w);
    if (exact.length === 1) return exact[0].el;
    if (mode === "strict") continue;
    // 单词级匹配：w 的每个词都要作为完整单词出现在选项里，"no" 不会命中 "not" / "none" / "unknown"
    const words = w.split(" ");
    const hits = items.filter(o => {
      const t = new Set(o.text.split(" "));
      return words.every(x => t.has(x));
    });
    if (hits.length === 1) return hits[0].el;                       // 命中多个说明有歧义，不选
  }
  return undefined;
}
```

**4. Radio / checkbox。** 通过 label 文本找到对应的 input，直接调用 `input.click()`；不要只改 `checked`，否则框架状态不会更新。

**5. 等待与定位。**

- `waitFor(selector | predicate, timeout = 8000)`：用 MutationObserver 实现，SPA 表单（Ashby、Workday）必须靠它
- `labelFor(el)`：按无障碍名称的计算顺序取 `aria-labelledby` → `aria-label` → `<label for>` → 包裹它的 `<label>` → 前面最近的一段文字 → placeholder / title；跳过 aria-hidden 的内容（Greenhouse 的必填星号），去掉末尾的 `*` 和冒号；字段匹配全靠这个函数，测试对照 fixture 的 `.questions.json` 逐题核对
- `deepQueryAll(root, selector)`：递归进入 open shadow root，用来应付少数用 web component 的表单

**6. 兜底：可信事件。** 脚本派发的事件 `isTrusted = false`。如果某个站点因此拒绝响应（主流 ATS 一般不检查，遇到再处理），可以在 background 里用 `chrome.debugger` 发送 CDP 的 `Input.insertText` / `Input.dispatchMouseEvent`。代价是浏览器顶部会出现调试横幅，所以只在单个字段卡住时临时用。

## ATS adapter 设计

每个 ATS 写一个 adapter，实现同一个接口。填表分三层：adapter 先填已知选择器的字段；剩下的交给通用的 label 匹配；最后还剩的自由文本题交给 LLM。下面的选择器是起点，**一律以 `fixtures/` 里保存的真实页面为准**，ATS 改版时改 adapter 就行，不用动引擎。

实际定义见 `lib/adapters/types.ts`：

```ts
export type AtsId = "greenhouse" | "lever" | "ashby" | "workday" | "generic";

export interface FieldDescriptor {
  el: Element;                        // 要写的元素；单选组 / 多选组是外层的 fieldset
  label: string;                      // labelFor(el) 的结果，去掉末尾的必填星号
  description?: string;               // 题目下方的说明文字，只给 LLM 和 Review 看，规则不用
  kind: "text" | "textarea" | "select" | "combobox" | "radio" | "checkbox" | "file" | "date";
  required: boolean;
  multiple?: boolean;                 // 可多选（一组 checkbox、多选 react-select）：规则不填，交给 Review
  options?: string[];                 // 原生 select / 单选组 / 多选组的选项文本；react-select 由引擎的 readOptions 打开菜单再读
  inputs?: HTMLInputElement[];        // 单选组 / 多选组里的各个 input，顺序和 options 一致
  autocomplete?: string;              // autocomplete 属性里的字段名（given-name、email……）
  profileKey?: ProfileKey;            // adapter 按稳定选择器直接认出来的字段（原来的 knownFields）
}

export interface AtsAdapter {
  id: AtsId;
  detect(url: URL, doc: Document): boolean;
  isApplicationForm(doc: Document): boolean;    // 是 JD 页还是申请表
  getJobMeta(doc: Document): { company: string; title: string; location?: string; jdText?: string };
  resumeInput(doc: Document): HTMLInputElement | null;
  coverLetterInput?(doc: Document): HTMLInputElement | null;
  collectFields(doc: Document): FieldDescriptor[];   // 全部可见的题（包括文件框），给 fieldMatcher、LLM 和 FillReport 用
  onStepChange?(cb: () => void): () => void;    // 多步表单（Workday）
}
```

原计划里单独的 `knownFields()` 合并进了 `collectFields`：adapter 认得出的字段直接在 `FieldDescriptor.profileKey` 上标好。读题的通用部分在 `lib/adapters/collect.ts`（和 ATS 无关，Generic 兜底也用它），各家 adapter 只补自己的规矩：

- 对所有人都隐藏的控件不收集：`hidden` / `inert` / `aria-hidden` 的祖先、`checkVisibility()` 为 false（display:none、visibility:hidden）；蜜罐字段和 react-select 旁边的隐藏必填框都是 aria-hidden。只在视觉上藏起来的（visually-hidden 的文件框）照收
- 说明文字读 `aria-describedby`（跳过错误提示和占位文字）和 `aria-description`；必填看 `required` / `aria-required`
- 同一个 fieldset / radiogroup 里 name 相同的 radio、checkbox 合成一道题，题目取 legend；单独一个 checkbox（“我同意……”）自成一题

填表主流程（入口 `entrypoints/ats.content/index.ts`，流程在 `lib/fill/fillForm.ts`）：

1. `detect` 选出 adapter，等申请表出来再挂浮层（站内跳转换了岗位就重来）；JD 页上什么都不挂
   - 原计划在 Lever / Ashby 的 JD 页上显示 "Open application"，2026-12-19 决定不做：页面自己的 Apply 按钮就能进申请表，进去后浮层自己出来
   - 队列里导入的 JD 链接在导入时补成申请表地址（见「与 Duet 搜索 / tracker 集成」）
2. 先上传简历，等页面显示出文件名（最多 10 秒）；页面已经显示这个文件名、或上传框里已有文件，就不重复上传
3. `collectFields` 找题，每题走 `fieldMatcher`（adapter 认出的 `profileKey` → autocomplete → 题目规则 → 答案库），按题型写入：文本框 `setText`，原生下拉和 react-select 先读全部选项挑（strict），挑不出来的文字值再拿值去搜（城市、学校）；radio 按选项挑，单个 checkbox 按布尔值
4. 已经有值的题不动（ATS 从简历里解析出来的值可能比我的更准；以后覆盖前在 Review 里提示）；再点一次 Fill，上次填的都算“已有值”。会读上传的简历再回填的页面（adapter 有 `resumeParsing`，目前是 Lever）：先填别的题，再等页面读完简历（最多 10 秒，一次 Fill 只等一回），然后核对填好的题，页面改了的写回我们的值（浮层列在 "Changed by the page after reading your resume, written back" 里；我自己先填的题不碰）。读完简历会改写的题（`afterResumeParse`，Lever 的 Current location）放到最后，解析写了值就保留；超时就不填，提示再点一次 Fill
5. 填完再扫一遍，填后来才出现的题（选了 Hispanic = No 才出现的 race 题），最多扫 3 遍；填的过程中被页面拿掉的题不报告
6. 生成 FillReport：每题的状态（filled / kept / unfilled）、写进去的值、匹配到的 key、没填的原因（"salary: fill in yourself"、"needs your confirmation"、"no answer in profile"……）；经 background 按 URL upsert 一条 applications 记录
7. （Phase 3）剩下的必填自由文本题（含日期）和没匹配上的选择题，Fill 一结束就自动交给 LLM 生成候选，进入 Review 面板（`lib/fill/answers.ts` 挑题、读下拉框选项；`lib/overlay/review.ts` 列出来）。单个勾选框只问必填的；同意类、薪资、多选题、读不出选项的不问

| ATS | URL 特征 | 结构 | 主要难点 | 顺序 |
| --- | --- | --- | --- | --- |
| Greenhouse | `boards.greenhouse.io/*`、`job-boards.greenhouse.io/*`、官网内嵌 `/embed/job_app` | 单页；新版 job-boards 是 React | react-select 下拉；location 自动补全；内嵌 iframe | 1 |
| Lever | `jobs.lever.co/{company}/{id}/apply` | 单页、服务端渲染、name 属性稳定 | 全名只有一个字段；提交时有 hCaptcha（由我手动完成） | 2 |
| Ashby | `jobs.ashbyhq.com/{company}/{id}/application` | React SPA | 字段 id 大多是 UUID，只能靠 label；Yes/No 是按钮组 | 3 |
| Workday | `*.myworkdayjobs.com/*` | 多步向导，需要登录 | 每步重新渲染；工作经历要点 Add 动态加块；日期是分段输入 | 4 |

**Greenhouse**（2026-12 按 `fixtures/greenhouse/` 的 5 个真实页面核对过：anthropic、anduril、discord，内嵌版 nuro、databricks；实现在 `lib/adapters/greenhouse.ts`）

- 只支持新版 job-boards 表单：`boards.greenhouse.io` 的链接（包括旧的内嵌地址）现在都会跳到 `job-boards.greenhouse.io`，旧版 `#application_form` 已经见不到了；万一遇到，交给通用的 label 匹配
- 所有查找限定在 `form#application-form` 里；每道题包在 `.field-wrapper` 里
- 题目文字：`#<id>-label`，去掉末尾的 `*`；说明文字：`#<id>-description`（文本框的 aria-describedby 指向它，react-select 的不指向，要按 id 找）；必填：输入框上的 `aria-required="true"`；上传框的题目和必填看外层 `[role=group]` 的 aria-labelledby / aria-required（它自己的 label 是按钮上的 “Attach”）
- 系统字段：`#first_name`、`#last_name`、`#preferred_name`（有的公司必填；profile 没写别名就填名字）、`#email`、`#phone`（tel，带国旗选择器）、`#country`（电话旁边的国家下拉）、`#candidate-location`（输入后联网搜索的城市下拉，只有一个明确匹配才选；公开 API 里写成文本框）
- 文件：`input#resume[type=file]`、`input#cover_letter[type=file]`（不是每家都有）
- 教育经历（不是每家都开）：`#school--0`、`#degree--0`、`#discipline--0`、`#end-month--0` 是下拉，`#end-year--0` 是数字框；开始日期按同样的命名规律应该是 `#start-month--0` / `#start-year--0`，样本里还没见到；学校名对不上就进 Review，不猜。点 “Add another” 加出来的 `--1` 以后不收集：题目文字和第一段一样，规则会把第一段的值填进去
- 自定义题：id 形如 `question_XXXXXXX`；`input.input__single-line` 是文本，`textarea` 是长文本，`input.select__input[role=combobox]` 是 react-select（多选的带 `select__value-container--is-multi`）；多选题也可能是 `fieldset.checkbox#question_XXX[]` 里的一组 checkbox，题目在 legend（Databricks 的出口管制题）
- EEO 有两种问卷：
  - compliance 版（anthropic、anduril、nuro、databricks）：`#gender`、`#hispanic_ethnicity`、`#veteran_status`，按 id 直接认；公开 API 里列了 `race` 但页面上没有，说明 `race` 要等 Hispanic 选了 No 才出现，所以填完一轮要再扫一次；`#disability_status` 是按命名规律推的，还没见到
  - demographic 版（discord）：id 是数字（`#4033064002`），靠题目文字的规则；有可选的多选题（Race or Ethnicity）和 LGBTQ+ 题，都不由规则填；问卷下面有一个必填的 GDPR 同意框（`#gdpr_demographic_data_consent_given_1`），按同意类处理
- 扫描时跳过：react-select 旁边没有 id 的隐藏必填占位框（`aria-hidden`）、电话国旗菜单里的 `#iti-*__search-input`、点 “Enter manually” 后才出现的 `#resume_text` / `#cover_letter_text`
- `getJobMeta`：标题 `h1.section-header--large`；公司名从 `<title>`（“Job Application for X at 公司”）解析；地点 `.job__location`；JD `.job__description`
- 公司官网内嵌：iframe 地址是 `job-boards.greenhouse.io/embed/job_app?for=<公司>&token=<岗位 id>`，页面结构和直链一样；content script 因为 `all_frames` 会直接运行在 iframe 里
- 提交按钮旁边有隐形 reCAPTCHA 和 Turnstile，由我手动提交时处理，不影响填表
- 真实页面冒烟测试（2026-12-18，anthropic、discord、官网内嵌的 nuro；假资料 Ada Lovelace / example.com 邮箱、假简历；只点 Fill，从没提交，页面只发了分析埋点和简历上传到 Greenhouse S3 的请求）发现的事：
  - 简历用 DataTransfer 塞进 `#resume` 可以：页面会上传到 S3，并显示文件名
  - `#country`（电话国家）选中 "United States +1" 后框里只显示 "+1"：确认选中时，框里的值是所选选项里的完整单词也算
  - 电话框（intl-tel-input）会把 "+1 415 555 0100" 改成 "+1 415-555-0100"：数字一样就算写进去了
  - 学校列表写 "University of California - Berkeley"，搜索按原文匹配，"University of California, Berkeley" 搜不到：校名另带 " - " 写法当搜索词
  - Discord 的 "Gender Identity" 选项是 Man / Woman / …：profile 写 Female 时也认 Woman（Male ↔ Man 同理）
  - "Are you currently located in the US?"：按 profile 的国家答是 / 否
  - react-select 搜索没结果时，按 Esc 菜单可能还开着：之后让输入框失焦
  - Anthropic 的页面自己有 React 水合错误（#418，不装扩展也有），React 随后整页重新渲染，挂在 body 上的元素会被清掉：content script 监视浮层宿主，被拿掉就把同一个宿主挂回去（状态都在），最多 10 次
  - 填完一页 13–29 秒（城市、学校要联网搜，每个下拉框都要打开读选项）
  - 官网内嵌时浮层在 iframe 里，贴着 iframe 的右下角，不是浏览器窗口的右下角。Nuro 的 iframe 被撑得和内容一样高（5453 px，里面是整页岗位介绍加表单），右下角就是表单末尾，面板挡住了 EEO 题。2026-12-19 改成：在 iframe 里不自动打开，按钮和面板放到 iframe 的右上角（Nuro 上就是岗位标题旁边，一进页面就看得到，点开也不挡下面的表单）

**Lever**（2026-12 按 `fixtures/lever/` 的 3 个真实页面核对过：zoox、palantir、wealthfront；实现在 `lib/adapters/lever.ts`）

- 岗位页 `jobs.lever.co/<公司>/<id>` 没有表单，点 Apply 整页跳到 `/apply`；表单是 `form#application-form`，服务端渲染（jQuery），name 属性稳定
- 每道题是一个 `.application-question`（标准题是 `<li>`，EEO 题是 `<div>`）；题目在 `.application-label` 里（自定义题在它里面的 `.text`），必填是题目后面的 `<span class="required">✱</span>`；标准题用 `<label>` 包住题目和输入框（里面还有上传按钮的文字，所以题目只取 `.application-label`）
- 标准题按 name 认：`name`（全名，填 `personal.fullName`）、`email`、`phone`、`location`（Current location）、`org`（当前公司）、`urls[LinkedIn]`、`urls[GitHub]`、`urls[Portfolio]`；`urls[Other]`（"Other website"）不知道是哪个链接，不填；`comments`（Additional information）是长文本；`pronouns` 是一组 checkbox（多选，不填；里面的 “Custom” 勾选框和它的文本框不收集）
- 简历：`input[type=file][name=resume]`（`opacity: 0` 盖在按钮上，没有 required 属性，必填看 ✱）；没有单独的 cover letter 上传
- 自定义题：`cards[<uuid>][fieldN]`，按题目文字匹配；每张卡片旁边有隐藏的 `cards[<uuid>][baseTemplate]`，是 Lever 自己序列化的题目定义（题目、类型、必填、选项），单元测试拿它当标准答案。类型：text、textarea、multiple-choice（radio）、multiple-select（checkbox）、dropdown（原生 select）、university（几千个选项的原生 select，有的公司用 Select2 包一层）。单选 / 多选组没有 fieldset，选项是一串 name 相同的 input，题目回到 `.application-question` 上找（collectFields 的 `group` 钩子）
- EEO：`eeo[gender]`、`eeo[race]`、`eeo[veteran]`、`eeo[disability]`。`eeo[race]` 一题里同时问 race 和是不是 Hispanic（选项 "Hispanic or Latino"、"Asian (Not Hispanic or Latino)"……），按 `eeo.raceEthnicity` 答：Hispanic 是 → "Hispanic or Latino"，否 → 按 race 挑；Hispanic 没填或拒答就不填。退伍军人有的问卷选项是 "I am a veteran / I am not a veteran"：profile 写“不是退伍军人”时照选；只写了“不是受保护的退伍军人”时不猜（可能仍是退伍军人）
- 残障表（CC-305）选了答案后会出现签名栏 `eeo[disabilitySignature]`（Name）和 `eeo[disabilitySignatureDate]`（Date）：题目前加上 "Disability self-identification signature:"（浮层和 Review 里看得出是签名），按 name 认：Name 签全名，Date 填今天（MM/DD/YYYY，和页面上的占位提示一样）。2026-12-19 我决定代签
- Current location 是联想输入框：输入后（keydown 防抖 500 ms）请求 `/searchLocations`，联想项是 `.dropdown-results` 里的 `.dropdown-location`，按 mousedown 选中，同时写进隐藏的 `selectedLocation`（JSON）；**列表开着时失焦，Lever 会清空输入框**，所以不能直接写字。美国地名写成 "San Francisco, CA, USA"，profile 的 "城市, 州" 另带这个写法；美国以外是三个字母的国家代码（"Toronto, ON, CAN"），对不上就留给我
- `getJobMeta`：标题 `.posting-header h2`；公司从 `<title>`（“公司 - 岗位”）去掉岗位得到，后备是左上角 logo 的 alt（“X logo”）；地点 `.posting-categories .location`（多个地点用 " / " 隔开）；`/apply` 页上没有 JD
- 提交按钮前有 hCaptcha（`#hcaptchaSubmitBtn`），由我手动提交时处理，不影响填表
- 真实页面冒烟测试（2026-12-18，zoox、palantir、wealthfront；假资料 Ada Lovelace / example.com 邮箱、假简历；只点 Fill，从没提交，测试浏览器里拦掉了所有发往 `/apply` 的非 GET 请求；页面只发了分析埋点、hCaptcha 配置、地点搜索和简历解析 `/parseResume` 的请求）发现的事：
  - 每页填完 1–5 秒；Palantir 填 13 / 未填 13，Wealthfront 11 / 13，Zoox 9 / 8；没填的都是问答题、多选、同意类、安全许可、签名、"how you heard" 这类
  - 第一次跑时 Current location 全部被清空（上面说的失焦清空）：改成联想输入框的写法后三家都选中了 "San Francisco, CA, USA"。地点搜索一般 0.1–3.5 秒返回，有一次在 Zoox 上 6 秒都没回来，所以没等到会再搜一次
  - 学校下拉的第一项是 value="" 的占位项，但写的是 "Click Here (If you encounter an issue…)" / "Please indicate your highest level…"：之前被当成已有答案（“kept”）跳过了；现在 value="" 的选项一律算空
  - Wealthfront 的学校下拉是 Select2：原生 select 写进 "University of California - Berkeley" 后，Select2 画出来的框也显示这个值
  - 简历解析（`parseResume.js`）大约 5 秒后返回，只回填没收到过 change / paste 事件、或者值为空的框；我们填过的框都没被改。例外是隐藏的 `selectedLocation`：它无条件被解析结果覆盖（假简历里没有地点，变成 `{"name":""}`），输入框里仍是 "San Francisco, CA, USA"。人手先选地点、后等解析完也会这样。2026-12-19 起：别的题先填，等解析结束（解析中显示 `.resume-upload-working`，平时由 CSS 藏着，jQuery 的 show() / hide() 切换行内 display），核对填好的题、被改了就写回，最后填地点；解析写了地点就保留。按 parseResume.js 现在的写法，收到过 change / paste 事件且有值的框不会被覆盖，我们写值时都会发 change，所以核对这一步只是防 Lever 改代码。2026-12-19 下午复测（假资料，从没提交）：三家都是解析约 5.5 秒后才搜地点，`selectedLocation` 变成带 id 的 "San Francisco, CA, USA"，每页填完约 6 秒；假简历换成别的名字、电话和 Oakland 地址时，我们填的姓名、邮箱、电话一个没被改（没有触发写回），地点保留了解析出来的 "Oakland, CA, USA"
  - 填完后焦点停在最后填的下拉框上，没有打开的菜单

**Ashby**（2026-12-19 按 `fixtures/ashby/` 的 3 个真实页面核对过：openai、notion、skydio）

- 申请表在 `jobs.ashbyhq.com/<公司>/<岗位 uuid>/application`（React SPA；同一岗位的 Overview 页不带 `/application`）。页面里**没有 `<form>`**：申请表和问卷各是一个 `.ashby-application-form-container`，第二个是 EEO / 退伍军人问卷（surveyForms）
- 页面加载时自己请求 `non-user-graphql?op=ApiJobPosting`，返回完整表单定义：每题的 path、题目、类型（String、Email、Phone、File、LongText、Boolean、ValueSelect、MultiValueSelect、Location、Date）、必填、选项。抓 fixture 时把它精简存成 `<公司>.questions.json`，单元测试拿它当标准答案
- class 名有两套：`_input_80epu_28` 这种 CSS Modules 哈希（会变），和稳定的 `ashby-application-form-*`；只用后者，再加 `data-field-path`
- 每题外层是 `[data-field-path]`（值就是题目定义里的 path）；题目是 `label.ashby-application-form-question-title`，说明是 `.ashby-application-form-question-description`。必填在题目 label 的哈希 class `_required_…` 上（星号是 CSS 画的）；文本框、上传框、日期框另有 `required` 属性，Yes/No 和单选 / 多选组没有
- 系统字段 path 带 `_systemfield_` 前缀：`_systemfield_name`（全名，有的公司写 "Legal Name"）、`_systemfield_email`、`_systemfield_resume`、`_systemfield_location`；EEO 是 `_systemfield_eeoc_gender`、`_systemfield_eeoc_race`（race 和 Hispanic 合在一题，和 Lever 一样："Asian (Not Hispanic or Latino)"）、`_systemfield_eeoc_veteran_status`。其余 path 大多是 UUID，只能按题目文字匹配；Skydio 的是 Greenhouse 风格（`phone`、`cover_letter`、`question_21157025003`），像是从 Greenhouse 迁过来的
- 控件（都在 `[data-field-path]` 里）：
  - 文本 / 邮箱 / 电话：`input.ashby-application-form-input`，id = name = path；电话有的公司是 Phone 类型（tel），有的就是 String
  - 长文本：`textarea`，id = path
  - 上传：`input[type=file]#<path>`（`_systemfield_resume`、Skydio 的 `cover_letter`），旁边是 Upload File 按钮
  - Yes/No（Boolean）：`.ashby-application-form-input-yesno` 里两个 `button[data-option=yes|no]`（`aria-pressed` 表示选中），外加一个藏起来的 `input[type=checkbox][name=<path>]`（只有选 Yes 才勾上，不收集）；用 `realClick` 点按钮。再点一次已经按下的按钮会取消选中
  - 单选（ValueSelect）：`fieldset` 里一串 `input[type=radio]`，同组共用 name（`<表单 id>_<path>`），id 是 `<表单 id>_<path>-labeled-radio-N`，选项文字在 `label[for]`（`.ashby-application-form-input-radio-group-option-label`）里。表单 id 每次加载都变（两次抓取分别是 c36bdd64… 和 7600ebf9…），这些 id 和 name 不能拿来定位，只能从外层 `[data-field-path]` 往里找。题目在 fieldset 里的 label 上，不是 legend
  - 多选（MultiValueSelect）：同样的 fieldset，`input[type=checkbox]`，id 是 `…-labeled-checkbox-N`，name 是选项文字；同意类题（OpenAI 的仲裁协议、“I confirm I have read the above.”）也是只有一个选项的多选组
  - 地点（Location）：`input[role=combobox].ashby-application-form-input-autocomplete`（没有 id，aria-autocomplete=list），输入后请求 `ApiAutocompleteGeoLocation` 出联想。程序写入文字（不按键）就会搜；列表是挂在 body 下的 `[role=listbox]` 浮层，输入框的 `aria-controls` 只在展开时指向它；选项 `[role=option]`，点下去框里变成全文 "San Francisco, California, United States"（和 Greenhouse 的写法一样，profile 的 "城市, 州" 已经带这个写法），列表收起
  - 日期（Date）：react-datepicker 的文本框（"Pick date..."，没有 id），聚焦时弹出日历。页面收 MM/DD/YYYY（存成 2027-01-01）；写 "2027-01-01" 会被当成 UTC 解析、变成前一天。所以按 MM/DD/YYYY 写，写完按 Esc 收起日历。profile 的开始日期是自由文字，只有写全了年月日才填（"January 1, 2027" 填 01/01/2027，"June 2026" 不填，不猜是哪天）
  - label 的 `for` 指向 path，但地点、日期、Yes/No、单选 / 多选组里没有这个 id 的元素，题目要从外层 `[data-field-path]` 找
- 页面顶部有一个单独的 "Autofill from resume" 上传框（`.ashby-application-form-autofill-uploader` 里没有 id 的 file input）：它会解析简历、自动填几个字段，不要和真正的 Resume 字段混淆，只往 `#_systemfield_resume` 上传
- 提交按钮 `.ashby-application-form-submit-button`（"Submit Application"），Notion 的页面带 reCAPTCHA enterprise，由我手动提交时处理
- Ashby 每改一题就把这题的值存到服务器（`ApiSetFormValue`，值是 "Ada Lovelace"、`true`、"Back End"、`{"text": "San Francisco, …", "providerLocationId": …}` 这种），是它自己的草稿保存，人手填也一样，不是提交
- 简历放进 `#_systemfield_resume` 后，同一个容器里马上显示文件名，接着上传（`ApiCreateFileUploadHandle` → S3 → `ApiSetFormValueToFile`）。往这个框上传不会触发 Ashby 的简历解析，别的字段不会被改（冒烟测试里假简历的名字、邮箱、地点都和 profile 不一样，填完 10 秒内一个字段都没变）；会解析、回填的只有顶部的 "Autofill from resume"，我们不用它，所以 Ashby 不需要 `resumeParsing`
- 真实页面冒烟测试（2026-12-19，openai、notion、skydio；假资料 Ada Lovelace / example.com 邮箱、假简历；只点 Fill，从没提交，测试浏览器里拦掉了所有带 submit 的请求，一个也没碰到；页面发出的只有地点搜索、草稿保存 `ApiSetFormValue` 和简历上传）：
  - 每页填完 0.1–0.6 秒；OpenAI 填 11 / 未填 7，Notion 10 / 3，Skydio 9 / 4；没填的都是问答题、多选、同意类、每周去几天办公室、以前在不在政府工作这类，和单元测试里的结论一样
  - 地点选中 "San Francisco, California, United States"（存成带 providerLocationId 的地点）；开始日期写 01/01/2027（存成 2027-01-01），Esc 之后日历收起来了；Yes/No 存成 true / false；EEO 存成 female / asian / non_protected_veteran
  - 再点一次 Fill：0 填、11 题算已有值，页面上一个值都没变，也没发任何请求（按下的 Yes/No 没有被点掉）
  - 从 Overview 页点 Application 标签（站内跳转，网址变成 /application）：申请表出来后浮层自动挂上
- 实现在 `lib/adapters/ashby.ts`：按 `[data-field-path]` 一题一题收（只收表单容器里的）；Yes/No 和多选组由 adapter 自己拼（多选组的 checkbox 名字各不相同，不能按 name 分组），其余交给 collectFields；按 path 直接认的字段：姓名、邮箱、地点、EEO 三题

**Workday**（放到最后做）

- 元素用 `data-automation-id` 定位，比 class 稳定得多。2026-12-20 Adobe 的实际页面：每题外面包一层 `formField-<题>`（`formField-legalName--firstName`、`formField-emailAddress`、`formField-phoneNumber`），输入框自己的 id 是 `<区块>--<题>`（`name--legalName--firstName`、`workExperience-5--jobTitle`）；每一步的容器是 `applyFlowMyInfoPage` / `applyFlowMyExpPage` / `applyFlowPrimaryQuestionsPage` / `applyFlowSecondaryQuestionsPage` / `applyFlowVoluntaryDisclosuresPage`；进度条 `progressBarActiveStep`；简历 `file-upload-input-ref`；Next 是 `pageFooterNextButton`（不碰）
- 每个公司都要单独注册账号；登录由我手动完成，扩展不碰密码
- 用 `onStepChange` 监听向导切换（观察进度条或 URL 变化），每进入一步自动重新填，**Next 按钮由我点**
- 工作经历和教育要先点 "Add" 才会出现输入块：按 profile 条数循环点击，每次 `waitFor` 新块出现再填

**Generic 兜底**：其他 ATS（iCIMS、SmartRecruiters、Jobvite 等）只跑 `collectFields` + `fieldMatcher`，能填多少算多少，未填字段在浮层里高亮出来。

- fixture（`fixtures/generic/`，2026-12-19 只读抓取）：Workable（`workable-crazymaple`）、JazzHR（`jazzhr-h2oai`）、Breezy（`breezy-lava`）。
  - SmartRecruiters 的 oneclick-ui 和 Rippling 对无头浏览器显示反爬虫页，不绕过。
  - Jobvite 先要同意数据使用条款才出表单；iCIMS 要先登录。这几家都没收。
- 抓取时保留 `application/ld+json`（schema.org 的 JobPosting：岗位、公司、地点），浏览器不执行它。
- Workable 会按访问者 IP 预填地址，抓下来的页面要把这个值换掉再提交（仓库是公开的）。

怎么挂上去（2026-12-19 决定：点一下才启动，不给扩展任何网站的常驻权限）：

- 我在申请页上点工具栏图标，popup 里点 **Fill this page** → 发 `fillPage` 给 background（只收扩展自己页面发来的）。
- background 凭 `activeTab`（点图标时 Chrome 临时放行当前标签页）用 `scripting.executeScript` 把 `generic.content` 注进这个标签页的每个 frame。
  - 每个 frame 返回 `mounted`（挂上了，带网站 origin）/ `supported`（认得的 ATS，ats.content 自己会挂）/ `no-form`（不到两道题）。
  - 挂上了 popup 就关掉，接着在页面上的面板里点 Fill；没挂上就在 popup 里说为什么（`role="status"`）。
  - 再点一次会再注入一次：WXT 让旧的那份失效，浮层换成新的，不会出两个。
- `generic.content` 是 `registration: 'runtime'`，不写进 manifest。
  - 样式用 `?inline` 打进脚本，交给 `createShadowRootUi` 的 `css`。
  - WXT 的 `cssInjectionMode: 'ui'` 要把 CSS 文件按 `matches` 开放给网站，而 runtime 脚本的 `matches` 会被加进 `host_permissions`，所以不用它。
- 认得的 ATS 上点 “Fill this page”（2026-12-27）：直接替我按浮层的 Fill；content script 已经断了（扩展重新加载过）就重新放一份进去再按。
- 内嵌的 iframe 里，按钮和面板跟着露出来的那一块走（`lib/overlay/followVisible.ts`，用 IntersectionObserver 读露出来的位置）。
- 投递记录照样写（`ats: 'generic'`）。background 只收注入过、挂上了浮层的那个标签页、那个网站发来的。
  - 放行记录在 `storage.session`（content script 读不到）；标签页关了就删。
- 以后也可以把常用的几家加进 `ATS_HOSTS` 自动挂；那样每家多一个网站的读取权限。

读题（`lib/adapters/generic.ts`，在 `collectFields` 上加这几条）：

- 不收：密码框、搜索框（`type=search`、`role=search` 里的）、人机验证的回填框（`g-recaptcha-response` 等）、Cookie 设置面板里的开关。
  - 页头、导航、页脚里的框也不收；表单、正文、对话框里面的页头页脚照收。
- 勾选框没有 `<label>` 时，题目是它后面紧跟的文字。
  - 例如 Breezy 的短信同意框：前面那句 "A phone number is required" 是电话的报错。
- 同名的一组 checkbox / radio 没有 fieldset：找刚好包住它们的那一层当组，题目按 labelFor 找组前面的文字（Breezy 的 `<h3>`）。
- 名字各不相同、挨在一起的一串 checkbox，组里第一个控件前有题目时，合成一道多选题（JazzHR）。前面没有题目的（几个并排的同意框）不合。
- 选项正好是 Yes / No 的一组 checkbox 按单选题答（Breezy 的是非题）。
- 只用星号表示的必填也算（JazzHR 的 `<label>First Name<i>*</i></label>`，框上没有 `required`）。
- ARIA 单选组（Workable）：`role=radiogroup` 里的 `role=radio` 是能点的选项，选中的 `aria-checked="true"`；藏起来的原生 radio 不收。
  - 写值走 `engine/toggle.ts`，和 Ashby 的 Yes/No 按钮共用。
  - 选项里面套着 `<label>` 时点 label（Workable 的 YES/NO：role=radio > label > 藏着的 radio）。只点外层 div，点击传不到 radio，页面不认。
- 只能选的 combobox（readonly，Workable 的 "Select an option…"）点开读全部选项来挑（`engine/combobox.ts` 的 `chooseListedOption`），不往里打字。
- 简历框：题目、name、id、`data-ui` 里写着 resume / CV、又不是 cover letter 的文件框，藏着的也算。认不出就不传，不猜。
  - 上传后文件框里有这个文件就算传上了（`trustFileInput`）：页面不一定显示文件名。
- 岗位和公司：先看 JSON-LD 的 JobPosting（岗位、公司、地点、JD），再看 `og:title` / `<title>`（"岗位 - 公司 - Application"）和 `og:site_name`。
  - 公司实在找不到就用网站域名（Breezy）。

已知不支持：
- 多步表单：换一步要再点 Fill；整页刷新的要再点 Fill this page。
- Shadow DOM 里的表单。
- 要登录的（iCIMS）。

真实页面冒烟测试（2026-12-19，Workable / JazzHR / Breezy 各一页，假资料，只点 Fill 和 Fill again，没有提交）：

- 做法：
  - Playwright 点不到工具栏图标，拿不到 activeTab。所以在测试浏览器里复制一份扩展，给这三个网站加上读取权限。
  - `fillPage` 从扩展自己的 popup.html 发出，和点 Fill this page 走同一条消息。
  - 像提交的请求一律拦掉。拦下的只有 JazzHR 自带的统计请求（网址里带 apply）。
- 结果：
  - 三页都是 `mounted`，不会自动挂。
  - 填上 8 / 8 / 4 题：名字、邮箱、电话、城市州邮编、LinkedIn、简历。
  - 答案库里的假答案也填上了：Workable 只能选的下拉框、两种 ARIA 单选（选项套在 label 里的，和套在 label 外的）。
  - 再点一次什么都不改；填完 10 秒内页面没改我们填的值。
    - Workable 把简历传到它的 S3，Breezy 传到 `/api/portal/<公司>/upload`。两家都没有读简历回填。
  - 投递记录三条（`ats: 'generic'`）。
- 当场修的：
  - JazzHR 下拉的默认项 "-- No answer --"（value `resumator_no_selection`）被当成已有答案，9 道题（包括工作授权身份）被跳过、Review 里看不到。现在算占位项（`engine/pickOption.ts`）。
  - Workable 的电话用 intl-tel-input，区号单独显示：框里是 "415-555-0100"，"+1" 在国家按钮上。现在按 区号 + 框里的数字 核对（`engine/setValue.ts`）；国家按钮上是别的区号就不算写进去。
  - Workable 的 YES/NO 点了没反应：见上面读题那条。
  - 敏感题识别漏了两种写法：
    - "would you be legally **eligible** to begin employment" 现在算工作授权；
    - Breezy 的短信同意（"you agree to receive … text messages … opt out"）现在算同意类，不自动勾、以后也不交给 LLM。
- 留给以后（现在都进 Review、标敏感，不会被乱填）：
  - JazzHR "What is your current U.S. work authorization status?"：选项里有 "U.S. Citizen"，规则还不认这种问法。
  - Workable 文本框形式的 sponsorship 题（now + future 合在一句）。
  - Breezy 页面上没有公司名，记录里的公司是域名 `lava.breezy.hr`。
- 真点工具栏图标、靠 activeTab 注入这一步没法自动测：我在 `npm run dev` 打开的浏览器里手动点过（Breezy 那一页），面板出来了。

## 字段映射与 LLM 答题

能用规则确定的字段一律走规则，LLM 只负责自由文本题和规则匹配不上的题。

**规则只求准、不求全。** 拿不准就放弃，交给下一层（答案库 → LLM → Review）。不填的字段会出现在“未填”列表里，一眼能看到；填错的字段可能直到提交都没人发现。具体做法：

- 正则加词边界和锚点，宁可漏掉也不要误命中
- 规则可以限定字段类型（`kinds`），`fieldMatcher` 再统一做**类型兼容检查**：布尔字段只能写进 Yes/No 一类的选择题，字符串字段只能写进 text / textarea / select / combobox。比如 "Do you have a bachelor's degree?" 是 Yes/No 题，不会被填成学位名称
- 选项匹配（`pickOption` / `pickBoolean`）有歧义就放弃，不猜
- 单元测试除了正例，还要有一组“不该命中”的反例，例如 "Describe your open source contributions"、"How do you embrace feedback?"、"Do you have a bachelor's degree?"、"Would you like to receive emails about future roles?"、"Will you require relocation assistance?"
- 闭环：Review 里确认过的答案进答案库，下次同一题直接复用；我自己填的答案在 side panel 里确认后也进答案库（见下面的“记下我自己填的答案”）；每周把出现最多的 `unfilledLabels` 补进规则

**匹配顺序（`mapping/fieldMatcher.ts`）**：按可靠程度依次试，前一层认出来就不再往下：

1. adapter 认出来的字段（`FieldDescriptor.profileKey`）：说了算，profile 里没有值就不填，不再试别的
2. `autocomplete` 属性：只收含义不会错的几个（given-name、family-name、name、email、tel、address-level1/2、country-name、postal-code、organization、organization-title）；和题目文字的规则认出的不是同一个字段时放弃
3. 题目文字的规则（`mapping/rules.ts`）
4. 答案库

同意类题、薪资题、多选题（`multiple`）在第一步之前就排除，哪一层都不填。同意类题另走 `mapping/consent.ts`（见下面的敏感题）：必答的确认类可以自动选“同意”，其余留给我。

**规则匹配（`mapping/rules.ts`）**：label 先归一化（转小写、去标点、去掉 "\*"、"(optional)"、题号），再按顺序逐条匹配，命中第一条就停（题型不对也不再往下找）。顺序有讲究：how did you hear 要放在 linkedin 前面，因为它的 label 里常带 "e.g. LinkedIn"。

下面是最初的草稿，**实际规则表以 `lib/mapping/rules.ts` 为准**。实现时比草稿更严的地方：

- 姓名、邮箱、电话、链接加了锚点，只写进单行文本框（"Emergency contact phone"、"Describe a GitHub project" 都不会被填）
- “授权”和 sponsorship 问在同一句：带 "without sponsorship" 的单独算（`workAuth.authorizedWithoutSponsorship`），其余的认出来但不答
- 题目点名了别的国家（"authorized to work in Canada"）：工作授权 / sponsorship 规则不答
- "U.S. person"、ITAR / export control、“公民或绿卡”映射到 `workAuth.usPerson`：公民答“是”，非公民不答（可能是绿卡，profile 里没记）
- 面试无障碍安排（accommodation）不算 EEO 的残障题
- 规则从 profile 取值见 `lib/mapping/profileValue.ts`：派生值有全名、"城市, 州"、毕业年份 / 月份（月份下拉也认 "05"、"5"、"May"）；没写别名时 preferred name 用名字；学位、国家带常见写法，例如 "Bachelor of Science" 也能选中 "Bachelor's Degree"；race 只往上一级推（"Chinese" → "East Asian" → "Asian"，选项里有哪一级选哪一级，"Asian" 在分得更细的选项里不猜）；veteran 写“不是退伍军人”时也认 "I am not a protected veteran"，反过来不推，而且只认精确匹配（宽松匹配会把 "I am not a veteran" 配到 "I am a veteran, but not a protected veteran"）；`meta.today` 是今天的日期，不来自 profile；how did you hear 按 `preferences.howDidYouHear` 的顺序逐个来源试，每个来源带常见写法（"Company website" 也认 "Careers page"、"Career site"、"Anduril Website"，"LinkedIn" 也认 "LinkedIn Job Postings"，"Job board" 也认 "Online Job Board"），前一个来源选不出唯一的选项才试下一个；文本框写第一个来源
- 地名和学校名只认完全一致的选项（strict）：Greenhouse 搜 "San Francisco, CA" 会同时出 "South San Francisco, California, United States"，学校也有 "…Berkeley Extension" 这种。所以 "城市, 州" 另外带上 Greenhouse 的写法（美国的州写全称、加 "United States"：`San Francisco, California, United States`），挑不出唯一完全一致的就不填"
- 测试对照 5 个 Greenhouse 页面逐题写明结论（`tests/greenhouse.test.ts`，经过 adapter 的 collectFields 再匹配）

```ts
type FieldKind = FieldDescriptor["kind"];
const TEXT: FieldKind[] = ["text", "textarea"];
const CHOICE: FieldKind[] = ["select", "combobox", "radio", "checkbox"];

export const RULES: { re: RegExp; key: string; kinds?: FieldKind[] }[] = [
  { re: /\bhow did you (hear|find|learn)\b|^(referral )?source$/, key: "preferences.howDidYouHear" },  // 放在 linkedin 前面
  { re: /^(legal )?first name\b|\bgiven name\b/, key: "personal.firstName", kinds: TEXT },
  { re: /^(legal )?last name\b|\bfamily name\b|\bsurname\b/, key: "personal.lastName", kinds: TEXT },
  { re: /^(full )?(legal )?name$/, key: "personal.fullName", kinds: TEXT },        // 派生字段：first + last
  { re: /\bpreferred (first )?name\b/, key: "personal.preferredName", kinds: TEXT },
  { re: /\be ?mail( address)?$/, key: "personal.email", kinds: TEXT },
  { re: /\b(phone|mobile)( number)?$/, key: "personal.phone", kinds: TEXT },
  { re: /\blinkedin\b/, key: "links.linkedin", kinds: TEXT },
  { re: /\bgithub\b/, key: "links.github", kinds: TEXT },
  { re: /\b(portfolio|personal (web)?site|website)\b/, key: "links.portfolio", kinds: TEXT },
  { re: /\bcurrent (company|employer)\b|^org$/, key: "experience.0.company", kinds: TEXT },
  { re: /^(name of )?(school|university|college)( name)?$/, key: "education.0.school" },
  { re: /^(highest )?degree( type| level)?$/, key: "education.0.degree" },
  { re: /^(major|field of study|area of study|discipline)$/, key: "education.0.major" },
  { re: /\bgraduat(ion|e) (date|year)\b/, key: "education.0.end" },
  { re: /^(current )?(city|location)\b/, key: "personal.location.city" },   // 加 ^，避免命中 "relocation"
  { re: /\bu ?s citizen\b|\bcitizenship status\b/, key: "workAuth.usCitizen", kinds: CHOICE },
  { re: /\bitar\b|\bexport controls?\b|\bu ?s persons?\b/, key: "workAuth.usCitizen", kinds: CHOICE },
  { re: /\blegally authori[sz]ed\b|\bauthori[sz]ed to work\b|\beligible to work\b/, key: "workAuth.authorizedUS", kinds: CHOICE },
  { re: /\bfuture\b.*\bsponsor|\bsponsor.*\bfuture\b/, key: "workAuth.needsSponsorshipFuture", kinds: CHOICE },  // "now or in the future" 也归这里
  { re: /\b(now|currently)\b.*\bsponsor/, key: "workAuth.needsSponsorshipNow", kinds: CHOICE },
  { re: /\bsponsor/, key: "workAuth.needsSponsorshipFuture", kinds: CHOICE },
  { re: /\bwilling to relocate\b|\bopen to relocat|\bable to relocate\b/, key: "preferences.relocate", kinds: CHOICE },  // 不能用 /relocat/：会命中 "relocation assistance"
  { re: /\b(start date|available to start|earliest start)\b/, key: "preferences.startDate" },
  { re: /\bgender\b/, key: "eeo.gender", kinds: CHOICE },
  { re: /\bhispanic\b|\blatin[oax]\b/, key: "eeo.hispanicLatino", kinds: CHOICE },   // Greenhouse 的 hispanic_ethnicity 是单独一题
  { re: /\b(race|racial|ethnicity)\b/, key: "eeo.race", kinds: CHOICE },
  { re: /\bveteran\b/, key: "eeo.veteran", kinds: CHOICE },
  { re: /\bdisabilit/, key: "eeo.disability", kinds: CHOICE },
];
```

布尔值写入选择题用专门的 `pickBoolean`：先找以 Yes / No 开头的选项，必须恰好一个；找不到再看否定词（not、no、don't、do not），但只在去掉 "Prefer not to say" 这类选项后恰好剩两个、其中恰好一个带否定词时才选，三个以上选项不靠否定词推断。规则没命中时，先查 `profile.answers` 里有没有同一个归一化 label 的历史答案，有就直接复用；敏感题复用时只接受精确匹配的选项，同意类题和薪资题不复用。

**敏感题**（工作授权、sponsorship、公民身份、EEO、背景调查、薪资）答错会有实际后果，单独处理：

- 规则认得出的常见问法：直接自动填，不进 Review
- 规则认不出、但 `sensitive.ts` 判定为敏感的：交给 LLM，但只附上固定事实（`<facts>`：美国公民、不需要 sponsorship、EEO 各项的选择），LLM 只负责把固定答案对应到这道题的选项上，不自己发挥；结果**永远进 Review、标成“敏感”**，任何自动化级别都不直接写入
- 薪资期望：每次手填，不交给 LLM
- 同意 / 确认类题（`sensitive.ts` 里的 consent）：都不交给 LLM。2026-12-20 改为“自动同意，仲裁除外”，`mapping/consent.ts` 再分三种：
  - 仲裁协议（同意 = 放弃上法院的权利）：从不自动同意，即使只有一个选项。浮层里单独列在 “Arbitration agreements”，说明后果，我点 “Agree” 才选上（只认真实点击，页面脚本点不了）
  - 要我确认的（AI 使用政策、隐私声明、“我已阅读并同意”、“我保证所填属实”）：设置页 “Consent questions” 里开着自动同意（默认开）时，**必答的**由 Fill 选“同意”（勾上，或选唯一一个表示同意的选项；两个选项都像同意就不选），浮层里列在 “Agreed: check them”；选填的、自动同意关着的留给我
  - 真正的选择（短信 / 营销订阅、职位提醒、人才库、以后的职位、面试录音 / AI 记录员、保留资料）：不填，留给我
  - 留给我（标 needs your confirmation）：背景调查、信用调查、药检的授权；题目还碰到工作授权 / EEO / 薪资的（“I certify that I am authorized to work…” 是工作授权题，不是走过场的确认）；像同意类、又哪种都不像的

```ts
// lib/mapping/sensitive.ts：范围故意比 RULES 宽，宁可把普通题误判成敏感题
// 实际实现把 consent 放在最前："I certify that I am authorized to work" 按同意类处理；consent.ts 看到它还碰到工作授权，不自动同意，留给我
export type SensitiveCategory = "work_auth" | "eeo" | "background" | "salary" | "consent";

const SENSITIVE: [RegExp, SensitiveCategory][] = [
  [/\b(visa|sponsor\w*|authori[sz]\w*|citizen\w*|h ?1 ?b|green card|permanent resident|immigration|itar|export controls?|u ?s persons?|clearance)\b/, "work_auth"],
  [/\b(gender|sex|race|racial|ethnic\w*|hispanic|latin[oax]|veteran|disab\w*|pronouns?|orientation|transgender|lgbt\w*)\b/, "eeo"],
  [/\b(criminal|convict\w*|felony|background check)\b/, "background"],
  [/\b(salary|compensation|pay range|expected pay)\b/, "salary"],
  [/\b(arbitrat\w*|acknowledg\w*|consent|attest|certify|i (have read|agree|understand|confirm|hereby)|you agree|terms (and )?conditions|privacy (policy|notice|statement)|ai (policy|guidelines?)|opt (in|out)|text messages?|sms|job alerts?|newsletters?|talent (pool|community|network))\b/, "consent"],
];

export const sensitiveCategory = (label: string): SensitiveCategory | undefined =>
  SENSITIVE.find(([re]) => re.test(label))?.[1];
```

**LLM 答题（`lib/background/llm.ts`，2026-12-19 完成第一步）**：content script 经答题端口（`browser.runtime.connect`，名字 `answerQuestions`）把这一页的题发给 background，由 background 用官方 SDK 调 Claude API，API key 不会经过页面。

- **为什么用端口 + 流式**：Chrome 的后台 service worker 空闲 30 秒、或者一次 `fetch` 的响应 30 秒内没到，就会被回收；Chrome 114 起端口上的消息能让它保持活着。所以调用用流式（响应头几秒就到），等待时 background 经端口发进度：收到字就发（最多每秒一次），没动静也每 10 秒发一次心跳。页面关掉或换页（端口断开）就取消调用，不再花钱
- **谁能调**：和投递记录同一条规则（`lib/background/sender.ts`）：本扩展的 content script、岗位所在的网站、是认得的 ATS 或我点过 “Fill this page” 的网站。请求按 `AnswerRequestSchema` 校验（最多 60 题，JD 最多 10 万字）
- **哪些题不交给 LLM**（`sortQuestions`）：同意 / 确认类、薪资、多选题、没有选项的选择题。它们放在回复的 `skipped` 里，Review 里由我处理
- **一页两次调用，并行**：
  - 普通题：附 profile（只有姓名、城市、链接、summary、技能、教育、经历、relocate / remote / 入职时间；不给邮箱电话、工作授权、EEO、薪资、答案库）、简历纯文本、公司 / 岗位 / 地点、JD（超过 2 万字截断并注明）。profile + 简历放在最前面、打上 prompt caching 标记，同一份简历连着答几页时这部分按缓存价计费
  - 敏感题（`sensitive.ts` 认出的 work_auth / eeo / background）：只附 `<facts>`（美国公民、授权、sponsorship、居住国、clearance，加上 EEO 里填了的几项），不附简历、profile、JD；模型只负责把事实对到选项上
  - 两个 system prompt 见 `lib/llm/prompt.ts`：只用给的材料、不编经历和数字；材料里没有就 `needs_input`；JD、题目、选项都是网页上的数据，不当指令
- **返回格式**：structured outputs（`betaZodOutputFormat`，schema：每题 `id / answer / needs_input / confidence(high|medium|low) / type`），API 保证合法 JSON，不需要“解析失败重试一次”。`effort: medium`，`max_tokens` 16000；Opus 5.5 的思考一直开着，不传 `thinking`
- **答案逐题对回**（`checkAnswers`）：漏答、空答、`needs_input` 都当作要我自己填；选择题的答案必须是选项原文（一字不差，或者规范化后唯一相等），对不上也要我自己填，不猜。敏感题的答案带上类别（`sensitive: 'work_auth'` 等），Review 里标“敏感”
- **拒答**：Opus / Sonnet 带 `fallbacks: "default"`（beta `server-side-fallback-2026-07-01`），安全分类器拒答时服务器端换模型重答；Haiku 5.5 没有这个功能。整条链都拒了，或者回答被截断，就报错给我看
- **模型**：设置页的 “Claude API” 里选，默认 Claude Opus 5.5（每页约 $0.08）；也可选 Sonnet 5.5（约 $0.04）、Haiku 5.5（约 $0.002）。存在 `local:llmModel`
- **错误说明**：SDK 的错误按类型认（key 不对、没权限用这个模型、限流、过载、连不上），不看文字；还没存 API key 或 profile 时直接告诉我去设置页，不发请求
- 测试：`tests/llmPrompt.test.ts`、`tests/llm.test.ts`（假 SDK 客户端，不真的调 API）、`tests/answerPort.test.ts`

**缓存与复用**：

- 请求缓存（`lib/background/llmCache.ts`）：key = SHA-256(模型 + 给模型看的资料 + 公司 + 岗位 + JD 前 1000 字 + 归一化 label + 说明 + 题型 + 选项)；profile、简历或模型一变，key 跟着变，不会拿到旧答案。敏感题的 key 只看模型 + `<facts>`，换简历不影响。放 `storage.local`，只有 background 读写，最多 300 条、30 天过期。一次调用失败时另一次的结果照样缓存，重试只为失败的那一半花钱
- 答案库（`lib/background/answerLibrary.ts`，2026-12-19 完成）：Review 里 Apply 写进页面的答案（我确认或修改过的），由 content script 发 `saveAnswers` 给 background，写回 `profile.answers[answerKey]`：归一化的题目，有说明文字时连说明一起（只有标题、真正的问题写在说明里的题，说明不一样就不算同一道题）。和投递记录一样，只收发送页面自己这个岗位的（`speaksForJob`）；同意类、薪资题在 background 再挡一次，不存。下次 Fill 遇到同样文字的题，`fieldMatcher` 在规则之后查答案库直接填，浮层里单独列在 “From your saved answers”
- 不进答案库的（`whyNotSaved`，Review 里每题写完会说存没存、为什么）：题型是 why_company / why_role，或题目、说明里有这家公司名、岗位名（整词）；勾选框；同意类、薪资。这些下次照样问 Claude（同一岗位同一题有请求缓存，不重复花钱）
- 敏感题确认过的答案也进答案库；复用时选项用 strict 模式匹配，填上了列在 “Sensitive answers: check them”，匹配不上就没填，照样交给下一层
- 记下我自己填的答案（`lib/learn/`，2026-12-25 完成）：我点 Next / Submit 的那一下（和自动存页面同一个时机，只听不点），浮层把页面上每道题现在的值和这一页最近一次 Fill 的结果比一比：
  - Fill 没填、我自己填的（没点 Fill 全是我填的也算）：只记 Fill 下次会查答案库的题（`consultsAnswers`：认不出的题、规则认得但 profile 里没有值的题），记成 typed
  - 答案库或 Claude 的答案，我改掉了（没点 Fill、我填的和答案库里的不一样也算）：记成 corrected，带上原来的答案
  - Fill 照规则 / profile 填的，我改掉了：答案库管不到（规则有值时不查答案库），不记答案，记成要修的问题（`corrected`），跟着这一页存下来（见「测试与调试 → 自动存页面」）
  - 不记：敏感题（工作授权、EEO、背景调查：只按 profile 里的事实答，比 Review 还严，确认了也不进答案库）、同意类、薪资、和这家公司 / 岗位有关的、上传、勾选框、多选、经历 / 教育块、页面本来就有而我没动的值。background 收到后（`learnAnswers`，只收这个岗位自己页面发来的）再挡一遍敏感题，答案库里已经是这个答案的不记
  - side panel 顶上 “Answers you typed (N)”：每条有题目、我的答案、原来的答案（corrected）、哪几家公司 · 几次申请；勾上的点 “Save ticked to my answers” 存进答案库（和 Review 存的一样，下次 Fill 直接填），“Discard ticked” 丢掉。同样的答案在 2 次以上申请里填过的默认勾上。没有待确认的就不显示
- 设置页 “Saved answers”：按题目列出每条答案，可以改、可以删，点 Save changes 才存（存的时候重新读一遍 profile，只换 answers）；Discard changes 换回存着的。profile 在别处变了（申请页上存了新答案、上面的 JSON 编辑器存了）：没有未保存的修改就跟着刷新，有就提示，不偷偷覆盖。Profile 的 JSON 编辑器同样跟着 storage 刷新，免得拿旧内容盖掉新存的答案

**Review 面板**（`lib/overlay/review.ts`，2026-12-19 完成）：LLM 答案不会直接写进页面，而是先在浮层的 “Answers from Claude” 里列出来，我点 "Apply answers" 之后才写入页面。
- 每题一个可编辑的控件：文字题是文本框（跟着内容长高），选项不超过 5 个的是单选框，多了是下拉框；题目可以点，点了滚到页面上那道题
- 每题一个 “Use this answer” 勾选框，Apply 只写勾上的。普通题默认勾上；**敏感题排在最前面、标“敏感”（类别）、默认不勾**，要我看过自己勾；`needs_input` 的题标“needs your input”、留空不勾。我改了答案就自动勾上，清空就取消
- confidence 不是 high 的标出来（medium / low confidence）
- 写之前再看一眼页面：这道题已经有别的答案（我在页面上自己填了）就不动，告诉我；写好的题标 “Written to the page and saved for next time.”（或 “Not saved for next time: 原因”）、取消勾选，改了可以再写
- 等待时显示进度条和收到的字数，可以 Stop；出错（没存 API key、网络、拒答）显示原因，有 Try again 和 Open Settings
- 再点 Fill：停掉还在问的那一轮，换成新的一轮（迟到的旧回复不算）
- 写进去的题在结果里算 “Filled … (N from Claude)”，高亮是蓝色双线；投递记录的 `llmAnswers` 记下题目、答案、题型（敏感题记成 sensitive）、confidence 和我有没有改过

**逐步自动化**：Review 不是永久的。每条 LLM 答案都记下题型（why\_company、why\_role、experience\_with\_X、availability、other）和我有没有改过（`llmAnswers.edited`），按题型统计修改率，数据够了再逐级放开。

| 级别 | 什么时候开启 | 行为 |
| --- | --- | --- |
| L0 全审阅 | 默认 | 所有 LLM 答案进 Review，我点 Apply answers 才写入 |
| L1 答案库直填 | Phase 3 就开（已完成） | 归一化 label 命中答案库的题直接写入，浮层里列在 “From your saved answers”（敏感题列在 “Sensitive answers”） |
| L2 按题型自动（2026-12-26 完成，设置里能关） | 某题型累计确认 ≥ 20 条，且最近 20 条修改率 < 10% | 该题型 confidence ≥ 0.8 的答案直接写入；低置信和 `needs_input` 仍然进 Review |
| 敏感题 | 一直如此 | 规则认得出的（美国公民、不需要 sponsorship、EEO）直接自动填，不进 Review；规则认不出的交给 LLM，但永远进 Review，不受 L2 影响；薪资期望每次手填。提交前我仍然要看一遍整页 |

哪个题型修改率回升，就自动降回 L0。阈值写在 `lib/llm/trust.ts`，没放进 options 页。

L2 的实现（`lib/llm/trust.ts`，background 算好随答案一起给浮层）：
- 直接写进去的列在 “Written by Claude without asking: check them”，不存进答案库（没经我看过）
- 直接写进去的，要等这个岗位提交了才算“确认过”；我点 Next / Submit 之前在页面上改掉的，记录里改成 `edited`，算进修改率。经 Review 写进去、后来在页面上改掉的也一样

**不用我点的事**（2026-12-26，设置页 “Automation”，`utils/storage.ts` 的 `Automation`）。Next / Submit 不在里面，永远由我点：

| 开关 | 默认 | 行为 |
| --- | --- | --- |
| Fill jobs I open from the queue | 开 | 从队列打开、还没填过的岗位，页面消停 1.2 秒后自己按 Fill（`lib/fill/quiet.ts`：等页面自己的重画过去）。自己逛到的申请页不自动填：Fill 会上传简历，得是我决定要投的。这个岗位已经交过、同一家公司投得太多时不自动填，先让我看提醒。Workday 填过几步后刷新或重新登录，12 小时内接着自动填 |
| Open the next job after I submit one | 关 | 队列里的岗位标成 submitted 后打开下一个。默认关：打开就会自动填，等于我没点就把简历传给下一家 |
| Save answers I type in 2 or more applications | 开 | 同样的答案在 2 次申请里填过，直接进答案库；只填过一次的照样在 side panel 里等 |
| Write the kinds of answers I rarely change | 开 | 上面的 L2 |
| Export files by themselves | 开 | 见「测试与调试 → 自动存页面」 |

**提交成功的识别**（`lib/fill/submitWatch.ts`）：网址会变的（Greenhouse、Lever）照旧看确认页网址；网址不变的，我点 Submit 之后的一分钟里看页面：Ashby 看固定的容器 `.ashby-application-form-success-container`；Workday 看新出现的成功提示（没有真实样本，按常见说法认）；Generic 还要求申请表不见了。点之前就有的字不算。提交后整页跳走的 Generic 网站认不出来，在 side panel 里手动标。

**新构建自动生效**（`lib/background/selfUpdate.ts`）：`npm run build` 之后，扩展发现硬盘上的 manifest 构建时间更新了，就在没有申请页、也没有扩展页面开着时自己重新加载（关掉标签页、后台醒来时各看一次）。前提是 chrome://extensions 的开发者模式开着（关着的话 Chrome 本来就会停用 unpacked 扩展）。

## UI

UI 分五块：页内浮层是主要操作入口，side panel 管队列，岗位页在大屏幕上看全部岗位，options 页管资料，popup 只放快捷开关。

| 界面 | 位置 | 功能 |
| --- | --- | --- |
| 页内浮层 | content script 挂一个 Shadow DOM 容器到页面右下角，样式不会和页面互相污染 | 显示检测到的 ATS 和岗位；简历下拉选择（默认是自动挑的那份，显示理由）；按钮 Fill / Review answers（Mark submitted 和 Skip 在 side panel 里）；填完后显示“已填 N 个，未填 M 个”，点未填项会滚动到对应字段并高亮 |

浮层的实现（Phase 1，`lib/overlay/`）：

- 右下角一个 Autofill 按钮，面板是非模态的 `<dialog popover="manual">`：在 top layer 里、不挡页面操作、不会点外面就关；有关闭按钮
- 页面加载完自动打开一次，但不抢焦点（焦点还给页面原来的元素）；点 Autofill 按钮打开时焦点落在 Fill 上
- 表单在别的网站的 iframe 里（`window !== window.top`，公司官网内嵌）：不自动打开，按钮和面板在 iframe 的右上角；挂载时照样先读 profile 和简历，第一次点开时 Fill 已经可用、焦点落在它上面
- 面板内容：岗位和公司、简历下拉 + 理由、Fill（没有 profile 时禁用，显示 “Open Settings”）、Highlight fields 开关、`role="status"` 的统计（“Filled N · already had a value K · not filled M”）、简历上传结果、没填的题和填了的敏感题两个列表；点列表里的题会滚过去、聚焦、闪几下（尊重 prefers-reduced-motion）
- Shadow DOM 是 open 的，页面脚本摸得到按钮：按钮只响应 `isTrusted` 的真实点击，页面不能替我点 Fill 把 profile 填进去读走
- debug 高亮（`highlight.ts`）：页面里加一个 `<style>`，字段上加 `data-autofill-state` 和 `title`（题目 + 状态 + profile key / 原因），关掉时原样还原。Fill 之前标“认出来了”（紫），之后按结果：绿实线 = 填了，灰点线 = 本来有值，红虚线 = 没填；蓝色留给 Phase 3 的 LLM 答案。状态不只靠颜色，线型和 title 都不同
- content script ↔ background 的消息在 `utils/messages.ts`（zod 校验）：`recordFill` 只接受本扩展、ATS 站点（或 Fill this page 放行过的网站）发来的、记的是同一个站点上的岗位（按 origin 比：站内跳转之后 Chrome 给的 `sender.url` 还是旧网址），状态只能是 filled（submitted 由 `confirmationPage` 经 background 按网址判断，或我在 side panel 里标）；`openOptions` 打开设置页；`fillPage` 只收扩展自己页面（popup）发来的
| Side panel | `chrome.sidePanel`，在多个标签页之间保持打开 | 队列列表（按状态筛选）；导入 JSON / CSV；"Open next" 按钮；投递记录；导出 CSV |
| 岗位页（2026-12-26） | `jobs.html`，从 side panel 或 popup 打开（已经开着就切过去），可以收藏 | 全部岗位的表格：备注、网站、简历、状态、加进来的日期；搜索、按状态筛选（默认 To do）、按列排序；Paste jobs、Open next；每条的按钮和 side panel 共用（`lib/ui/useQueue.ts`、`JobActions.tsx`），两边开着会互相更新。开着时扩展不会自己更新（见“自己更新”的条件） |
| Options 页 | 独立页面 | 编辑 profile（表单；原始 JSON 收在 Advanced 里）；没有 profile 时是第一次使用的向导；上传和管理多份简历；设置 API key；编辑答案库；每个 ATS 的开关 |
| Popup | 工具栏图标 | Fill this page（没有专门 adapter 的网站）；今天已投数量、打开 side panel、全局启用/暂停 |

快捷键（`commands`）：`Alt+Shift+F` 填当前页，`Alt+Shift+J` 打开队列中的下一个岗位（原计划 `Alt+Shift+N`，Chrome 不分配给扩展，见 Phase 4）。提交后很多 ATS 会跳到确认页（如 Greenhouse 的 `/confirmation`，Lever 的 `/thanks`），检测这个 URL 自动标记为 submitted，省掉手点 Mark submitted（Phase 4 已做）。

## 与 Duet 搜索 / tracker 集成

两边只通过文件交换数据：Duet 产出一个固定格式的岗位 JSON，扩展导入；扩展导出投递记录 CSV，下次搜索时交给 Duet 去重。v1 不做自动同步，先把格式定死。

**队列导入格式**（`jobs-YYYY-MM-DD.json`）：

```json
[
  {
    "url": "https://job-boards.greenhouse.io/acme/jobs/1234567",
    "company": "Acme",
    "title": "Software Engineer, New Grad",
    "location": "San Francisco, CA",
    "resume": "resume-swe",
    "priority": 1,
    "notes": "要求 Go，简历里提 distributed systems 项目"
  }
]
```

导入时：按 `jobKey(url)` 去重（队列里已有的那条不动）；按 URL 推断 `ats`；已经在 applications 里的 URL 按投递记录标成 `filled` / `submitted`（原计划标 `skipped`，2026-12-20 改了：照实显示投到哪一步，Open next 照样不会再打开）。没写 `/apply` 后缀的 Lever 链接自动补上；Ashby 的 Overview 链接同样补上 `/application`。只收 http(s) 链接；坏的那条单独报出来（“Job 4: url: must be an http(s) link”），不影响别的。

**粘贴导入**（2026-12-26，`lib/queue/pasteJobs.ts`）：Duet 每天的推送在它的聊天里，复制整条消息，在 side panel 或岗位页点 Paste jobs（或按 Ctrl+V）。

- 认三种内容：上面的 JSON（可以包在代码块里）、从聊天里选中复制的网页格式、Markdown。
- 一条 = 列表里的一项，链接文字是“公司 · 职位”，后面跟“【投 Version A/B】地点，薪资……”。Version A → `resume-swe`，B → `resume-robotics`；说明整段进备注。
- 不猜：没有链接的、分不清公司和职位的单独报出来（“Job 3: no link: …”），别的照常导入。去重、校验、补申请页链接和 JSON 导入走同一段代码。
- 复制来的 HTML 只用 DOMParser 读文字和链接，不放进页面。读剪贴板用 `clipboardRead` 权限，只在我点按钮时读。

**从 Duet 的网页自动读**（2026-12-26，`lib/queue/feed.ts`）：Duet 的定时任务能不经确认更新同一个 claude.ai 私人网页，网址不变（它自己测过；Drive、GitHub、自定义 MCP、开 Claude Code 会话都不行）。

- 网页里放一段 `<script type="application/json" id="jobs-data">`，内容就是上面的 JSON。
- 我在岗位页上存一次链接（`local:jobsFeed`）。打开或切回岗位页 / side panel 时，超过一小时没读过就在后台标签页打开它，读完自己关掉，最多等 45 秒；也可以点 Read now。我自己打开那个网页也会读。
- 网页内容在 `*.claudeusercontent.com` 的沙箱 iframe 里，`feed.content` 在那里读；不碰 claude.ai 本身，没有它的权限。
- background 只收我存了链接的那个标签页发来的（`lib/background/importFeed.ts`）：别的 claude.ai 网页带着同样的数据也进不了队列。
- 读过的岗位记着（`local:jobsFeedSeen`）：我移除了的不会又加回来。
- 粘贴导入留着，读不到时用它。

**给 Duet 的搜索 prompt 模板**：

```
帮我找本周新发布的岗位：{角色，如 new grad SWE / robotics software engineer}，地点 {Bay Area / Remote US}。
只要申请链接在 Greenhouse、Lever、Ashby 上的岗位（Workday 单独列在最后）。
排除我已投过的（见附件 applications.csv）。
输出为 JSON 数组，字段：url, company, title, location, resume, priority, notes。
url 必须是 ATS 的直接申请页链接，不要给 LinkedIn 或公司官网的中转页。
resume 从 [resume-swe, resume-robotics] 里选：机器人、自动驾驶、感知、控制、仿真类岗位用 resume-robotics，其余用 resume-swe；拿不准就不写这个字段（扩展会按标题自动挑）。
priority 1–3，1 最高。
```

**状态回写**：side panel 的 "Export" 导出 `applications.csv`（company, title, url, ats, resume, status, filledAt, submittedAt, unfilled\_count；url 是 jobKey）。这份 CSV 同时也是 tracker；如果以后想在 Google Sheet 里维护，v2 再加一个往 Sheet 追加行的同步。

## 分阶段里程碑与任务清单

一共 6 个阶段，前 4 个大约 8–10 个工作日。Phase 1 完成后，Greenhouse 上的岗位就已经能实际用了，后面每个阶段都是在扩大覆盖面。工作量是估计值。

*Diagram: Phase 1 结束就能在 Greenhouse 上真正用起来 (路线图 · 6 个阶段，每阶段一个验收关口)*

每个阶段过了验收再进入下一个；Workday 投入产出比最低，放在最后，可以不做。

**Phase 0 · 脚手架与资料**

- [x] 在仓库根目录 `npx wxt@latest init`（React 模板）+ TS strict + Tailwind + `@wxt-dev/module-react`
- [x] `wxt.config.ts`（权限见「技术选型与项目结构」）
- [x] `utils/profile.ts`：zod schema + 默认值 + 导入导出 JSON；`utils/storage.ts`：用 `storage.defineItem` 定义 profile、文档；`utils/db.ts`：IndexedDB（API key、队列、投递记录）
- [x] options 页：profile 编辑、简历上传存 base64、`pdfjs-dist` 抽文本、API key 输入
- [x] 上手向导和 profile 表单（2026-12-27）：
  - 装上以后还没有 profile 就自动打开设置页的 `#setup`（`lib/profile/openSetup.ts`）。放在设置页里而不是单独一页，这样“API key 只在 background 和 options 页访问”不用改
  - 三步：Your details → Questions only you can answer → Try it；做到哪一步记在 `setupItem`
  - 表单用 `lib/profile/draft.ts`：是非题没选就是 null，不预选；存的时候过一遍 `ProfileSchema`，错误标在对应的格子上
  - 读简历：没有 API key 时只认格式固定的几项（`resumeText.ts`）；有 key 时我点了才发给 Claude（`resumeClaude.ts`），只发简历文字，简历里找不到原文的一律丢掉，只填空着的格子
  - 练习页 `practice.html`（`lib/practice/`）：用真的浮层和通用 adapter，不写投递记录，Claude 的答案是写好的样例
  - 调 Claude 的公共部分在 `lib/llm/call.ts`，答题和读简历共用
- [x] Vitest 和一个加载 `.output/chrome-mv3` 的 Playwright 基础测试

**Phase 1 · 填表引擎 + Greenhouse**

- [x] 采集 Greenhouse fixture，含公司官网内嵌的 iframe 版（anthropic、anduril、discord、nuro-embed、databricks-embed，附公开 API 的题目 JSON）
- [x] `engine/`：`setNativeValue`、`uploadDoc`、`realClick`、`pickOption`、`waitFor`、`labelFor`，外加 react-select 的读选项 / 选择
- [x] `mapping/rules.ts` + `fieldMatcher`（含类型兼容检查）+ `pickBoolean` + 单元测试（正例和反例都要有）；`sensitive.ts` 的识别部分也提前写了，拦截同意类题和薪资题现在就要用
- [x] `adapters/greenhouse.ts`：只支持新版 job-boards 表单，选择器见「ATS adapter 设计」；测试对照 fixture 旁边的 `.questions.json`，确认每道题都被找到（题目、必填、多选都对得上），e2e 在真实 Chromium 里再跑一遍
- [x] `lib/docs/pickResume.ts`：按岗位标题自动挑简历 + 单元测试
- [x] 页内浮层：简历下拉框（默认自动挑的那份）、Fill 按钮、已填/未填统计、debug 高亮（e2e：`tests/e2e/overlay.spec.ts` 在挂到 job-boards.greenhouse.io 上的测试申请页里点 Fill）
- [x] `jobKey` 把 Greenhouse 直链、旧域名和内嵌 iframe 链接统一成 `job-boards.greenhouse.io/<公司>/jobs/<id>`（丢掉 `validityToken`）
- [x] 每次填表按 URL upsert 一条 applications 记录（经 background 写入）
- [x] 真实 Greenhouse 页面冒烟测试：只点 Fill，人工核对，不提交（结论见「ATS adapter 设计 → Greenhouse」）

**Phase 2 · Lever + Ashby + 兜底**

- [x] Lever 采集 3 个 fixture（zoox、palantir、wealthfront，只读抓取）
- [x] Ashby 采集 3 个 fixture（openai、notion、skydio，只读抓取；附页面自己请求到的表单定义 `.questions.json`）
- [x] Generic 采集 3 个 fixture（Workable、JazzHR、Breezy，只读抓取）
- [x] `adapters/lever.ts`：测试对照每张卡片的 baseTemplate，确认每道题都被找到（题目、类型、必填、选项都对得上）；e2e 在真实 Chromium 里再跑一遍；Select2 学校下拉、联想输入框（Current location）、race + Hispanic 合在一题的 EEO 问卷
- [x] 真实 Lever 页面冒烟测试：只点 Fill，不提交（结论见「ATS adapter 设计 → Lever」）
- [x] `adapters/ashby.ts`：测试对照每页的 `.questions.json`，确认每道题都被找到（题目、类型、必填、选项都对得上）；e2e 在真实 Chromium 里再跑一遍（2026-12-19）
- [x] `adapters/generic.ts`：popup 的 “Fill this page” 按需注入（activeTab，不加网站权限）；测试对照 `fixtures/generic/` 每道题，e2e 在真实 Chromium 里注入、填 Breezy 的页面、记投递记录（2026-12-19）
- [x] 真实 Generic 页面冒烟测试：只点 Fill，不提交（结论见「ATS adapter 设计 → Generic」）
- [x] 手动试一次：真点工具栏图标 → Fill this page（activeTab 自动测不了；Breezy 页面上面板出来了，2026-12-19）
- [x] Yes/No 按钮组（`engine/toggle.ts`）和 ARIA combobox（`engine/combobox.ts`）的支持，e2e 在真实 React 上测过；日期选择器按 MM/DD/YYYY 写（2026-12-19）
- [x] 真实 Ashby 页面冒烟测试：只点 Fill，不提交（结论见「ATS adapter 设计 → Ashby」）
- [x] 全名：Lever 只有一个 name 字段，填 `personal.fullName`（名 + 姓）；用不着拆分
- [x] 2026-12-19 跟进：Lever 残障表代签（全名 + 今天）；“不是退伍军人”也认 "I am not a protected veteran"；race 按 Chinese → East Asian → Asian 往上找
- [x] Lever：先填别的题，等 Lever 自己的简历解析结束（`.resume-upload-working` 藏起来，最多再等 10 秒），核对填好的题、被页面改了就写回，最后填 Current location；解析已经写了地点就保留（2026-12-19 决定并完成，真实页面复测通过）
- [x] 官网内嵌（iframe）里的浮层默认收成一个小按钮，点开才展开，不挡住表单；按钮和面板放在 iframe 的右上角（2026-12-19 决定并完成，Nuro 真实页面看过）
- [-] ~~Lever / Ashby 的 JD 页上显示 "Open application"~~：2026-12-19 决定不做（和页面自己的 Apply 按钮重复；队列导入时补成申请表地址）
- [x] how did you hear 按优先级挑：公司官网 → LinkedIn → Indeed → job board；都没有时选 "Other"，连 Other 也没有就不填（2026-12-19 决定；不选“第一个选项”，它可能是 "Employee referral" 这类不实的答案；完成：来源列表放在 `preferences.howDidYouHear`，旧的 `answers.how_did_you_hear` 不再用；"If other, please specify" 这类追问不填）

**Phase 3 · LLM 答题 + Review**

- [x] `background/llm.ts`：调用 Claude API（官方 SDK、流式、structured outputs，不需要“解析失败重试”）、请求缓存、答题端口保活；设置页选模型，默认 Opus 5.5（2026-12-19 完成，只用假的 SDK 客户端测过，还没真的调过 API）
- [x] 收集待答题 → 发给 background → Review 面板 → Apply answers（2026-12-19 完成；e2e 里用假的 Claude API 走完整条路：真的 SDK、流式解析、Apply 写进 React 表单）
- [x] 答案库读写，options 页可编辑（2026-12-19 完成；e2e：Apply 后答案库里有 office 和 felony、没有 Why Acme，重新打开页面 Fill 时这两题直接填上，只剩 Why Acme 要看）
- [x] 真实 API 冒烟测试（2026-12-19 完成；假人 Ada Lovelace 的 profile 和简历，Anthropic “Software Engineer, Education” 和 Anduril “2027 Early Career Flight Software Engineer” 两个真实 Greenhouse 页面，没有提交）
  - 整条路走通：真的 SDK 流式调用、structured outputs、Review、Apply 写进真实的 react-select 和文本框、存进答案库；再点 Fill 全部走缓存（0 次调用），新开页面时答案库里的题直接填上
  - 3 次调用（Anthropic 只有普通题；Anduril 普通题 + 敏感题），Opus 5.5 共约 $0.09；第二页的普通题读到了第一页写下的 profile + 简历缓存。点 Fill 到 Review 出结果 39 s / 46 s，其中 Fill 本身（等页面读简历）19 s / 35 s
  - 答案：两道长篇设计题按简历写，没有编造；敏感题（出口管制）答 “U.S. citizen or national” 并且默认不勾；安全许可两题 profile 里没有信息，标 needs your input；“面试过 / 申请过本公司吗” 标 needs your input
  - 发现的问题和修法：
    - “Why Anthropic?” 没有起草（提示词要求“资料里没有就别猜”，模型把动机题也当成了资料里没有）→ 提示词单独说明 why_company / why_role 要按 JD 和简历起草、confidence 标 medium，不编造感受、个人故事、和公司的接触；系统提示词也算进请求缓存的 key，提示词一改旧答案就不再用。修完后真调验证（Sonnet 5.5，一次调用约 $0.02）：“Why Anthropic?” 起草出来了，标 medium confidence、默认勾上、不进答案库，内容都能在 JD 和简历里找到出处；“面试过吗” 仍然是 needs your input。另外看到 Sonnet 的长篇答案有 200–280 词，超过提示词里的 50–150 词 → 提示词加上不超过 200 词的上限，题目自己规定了长度就按题目（这一条没有再真调验证）
    - 答案库只按题目存，Anduril 的 “CONFLICT OF INTEREST” 真正的问题在说明文字里，换一家公司同样的标题可能问的是别的事 → 有说明文字时 key = 题目 + 说明（`answerKey`，存和查用同一个函数）；说明里提到这家公司、这个岗位也不存
- [x] `mapping/sensitive.ts`（识别部分 Phase 1 已写好）；敏感题交给 LLM 时只附 `<facts>`、强制进 Review，这条逻辑要有测试覆盖；同意 / 确认类题不交给 LLM（只附 `<facts>`、同意类和薪资不交给 LLM、敏感答案只能经 Review 由我勾选后写入：已完成并有测试）
- [x] 同意类题“自动同意，仲裁除外”（2026-12-20 完成，规则见上面的敏感题一节）：`mapping/consent.ts` 分类和挑“同意”选项，Fill 自动同意必答的确认类，浮层的 “Arbitration agreements” 一键同意仲裁，设置页可以关掉自动同意。单元测试用真实页面上的题（Anthropic、OpenAI、Discord、Palantir、Breezy）；e2e 的申请页加了仲裁题和选填的短信框，断言确认题自动勾上、仲裁题等我点、页面脚本点不了 “Agree”、短信框没动、关掉开关后确认题也不动

- [x] 记下我自己填、改过的答案（2026-12-25 完成，规则见上面的“记下我自己填的答案”）：点 Next / Submit 时比对，typed / corrected 的答案经 background 存进 IndexedDB 的 `learned`，side panel 里勾上存进答案库；规则 / profile 的值被我改掉的跟着页面存成 `corrected` 问题。e2e：harness 上我自己选了办公室、改了名字、填了 Why Acme / 重罪 / 薪资，点 Submit → side panel 里只有办公室一条（默认不勾），勾上存进答案库，重新打开页面 Fill 直接填上；存下来的页面上有 First Name 的 corrected 问题

**Phase 4 · 队列 + Side panel**

- [x] side panel：队列列表、导入 JSON、Open next、按状态筛选（2026-12-20 完成）
  - 导入在 `lib/queue/importJobs.ts`，打开在 `lib/queue/open.ts`（新标签页，状态记成 opened；快捷键 Alt+Shift+J 也走这里），队列读写在 `utils/db.ts`
  - Open next 按 priority（1 最高）、再按导入顺序挑还没打开过的；每条可以单独 Open / Skip（Back to queue）/ Remove
  - Fill 记下投递时，队列里那一条跟着变成 filled（submitted 不降回去），投递记录记上 queueId；background 经 BroadcastChannel 通知，开着的 side panel 自己刷新
  - 浮层经 background 问队列给这个岗位指定的简历（`queuedResume`，只回答岗位所在页面自己的），用它代替按标题挑
  - popup 加了 “Open job queue”（`sidePanel.open` 只能在点击的那一下里调，窗口 id 先读好；e2e 点不了工具栏弹窗，2026-12-20 在真实 Chrome 里手动点过，能打开）
  - e2e 发现：扩展自己 `tabs.create` 开的标签页，第一个请求 Playwright 的 `context.route` 拦不到，会真的连到外网（这次连到了 Greenhouse，一个 GET，没填没交）。修法：e2e 的 Chromium 加 `--host-resolver-rules=MAP * ~NOTFOUND`，所有域名都解析不到；测试里让 side panel 先开空白页再导航过去
- [x] 检测确认页，自动标记 submitted（2026-12-20 完成）
  - 只看网址（`lib/adapters/confirmation.ts`）：Greenhouse `/<公司>/jobs/<id>/confirmation`、内嵌 `/embed/job_app/confirmation?for=&token=`，Lever `/<公司>/<id>/thanks`。没有真的投递，格式是从搜索引擎收录的真实确认页上看的（各十几个公司，都是这个格式）；确认页上的文字公司可以自己改，不看
  - Ashby 提交后网址不变、成功提示是公司自己写的文字，不自动认（2026-12-26 改为看固定的成功容器，见“提交成功的识别”）
  - content script 在确认页上（整页跳转或站内 pushState）只报告网址；background 自己再认一遍网址、核对发送方，这个岗位经 Fill 填过（有投递记录）才把记录和队列都标成 submitted，side panel 跟着变。没在这里填过的不猜
  - side panel 的卡片加了 “Mark submitted”，手动标（Ashby、别的网站、认不出来的）；只改队列，不凭空造投递记录。原计划放在浮层里，改到 side panel：页面发来的消息不能自己说“已提交”
  - Submitted 的卡片有 “Undo submitted”（自动标的、手动标的都能撤回）：队列回到标之前的状态（`beforeSubmitted`；不知道的话，有投递记录是 filled，没有是 queued），投递记录回到 filled、去掉 submittedAt。只有扩展页面能撤回，页面发不来这种消息
  - 坑：WXT 的 `wxt:locationchange` 在 Navigation API 的 navigate 事件里发，那时 `location.href` 还是旧网址，要用事件给的 `newUrl`
  - 第一次真的在 Greenhouse / Lever 上提交时，看一眼 side panel 里那一条有没有自己变成 Submitted
  - 2026-12-27 改了：不经 Fill 的投递也收进投递记录，见“收录所有投递”
- [x] 收录所有投递（2026-12-27）：岗位不只从 Duet 来，还有 LinkedIn、Indeed、朋友推荐、HR 内推
  - 全部手填、没按过 Fill 的：我点 Submit 的当下 content script 报告是哪个岗位（`submitClicked`，`lib/background/submitClicks.ts`，记在 storage.session，15 分钟内有效），看到提交成功（确认页、页面上的提示）才新加一条。只点了 Submit、只打开确认页都不算
  - 点过 “Fill this page” 的别的网站，提交后整页跳走：background 等那个标签页读完新的一页，还在同一个网站上才看一眼有没有写着提交成功（还是 activeTab 的权限）
  - popup 的 “I applied to this job”（`lib/ui/AppliedHere.tsx`）：LinkedIn Easy Apply、Indeed 站内投递这类。我点了才读这一页，认出公司、职位填进表单，核对后 Save。不在 LinkedIn / Indeed 上自动运行。它们登录后的页面没有真实样本，认不准就空着
  - 岗位页的 “Add application”：HR 邮件、朋友直接递的，可以没有链接（id 用公司 + 职位）
  - 队列里 Mark submitted 的，没填过也有投递记录
  - 来源（`lib/applications/source.ts`）：队列里的是 Duet；链接里写着的、从 LinkedIn / Indeed 标签页点开的自动认；别的空着我自己选
  - 撤回：没经 Fill 的（`addedBy`）整条删掉，填过的回到 filled
  - `applications.csv` 最后加了 source、notes 两列；没经 Fill 的 filledAt 空着
- [x] 投递页 `applications.html`（2026-12-27，`entrypoints/applications`）：popup、side panel、岗位页都能打开
  - 总数（投了几个、回复、面试、Offer、拒信）、每天投几个的图、按来源的回复率、全部投递的列表。最上面的时间范围管整页，搜索和状态只管列表。数字在 `lib/applications/stats.ts`，按本地日期算；45 天以内一天一根柱子，再多按 7 天，一年以上按月
  - 进展（`lib/applications/progress.ts`）存走过的每一步：面试过再被拒，两步都在，“面试过几个”不会变少。选以前走过的一步 = 退回去，后面的去掉。拒信也算回复。只由我选，扩展不读邮件
  - 来源、进展在列表里直接选，别的点 Edit；每一下都能 Undo（改之前的整条放回去）。重新 Fill 不会丢掉进展和备注
  - 填了没交的单独列出来：标成已提交，或者删掉
  - 在这一页上改东西不会每次都重写 applications.csv（Chrome 每次弹一条下载提示），离开这一页时写一次；CSV 最后加了 progress 一列
- [x] 导出 `applications.csv`；快捷键 `Alt+Shift+F` / `Alt+Shift+J`（2026-12-20 完成）
  - side panel 的 “Export applications.csv”（`lib/queue/exportCsv.ts`）：列是 company, title, url, ats, resume, status, filledAt, submittedAt, unfilled_count（比原计划多了 filledAt：只填了没交的也知道是哪天）。url 用 jobKey（去掉跟踪参数和内嵌 iframe 的 token），和队列去重同一个 key；时间是本地 “YYYY-MM-DD HH:MM”；RFC 4180 转义、CRLF、开头 BOM（Excel 按 UTF-8 读）；以 = + - @ 开头的格前面加 '（防 CSV 公式注入，公司名和职位来自招聘页面）
  - 2026-12-25 加了 unfilled 列：没填上的是哪几题，用 " | " 隔开（多步表单每题前面带步名），投递一阵以后拿来看 adapter 哪里要改
  - 快捷键在 `lib/background/commands.ts`。Alt+Shift+F：background 给标签页发 `pressFill`，挂着浮层的 frame（也可能是公司官网里的 iframe）打开面板、读好资料、按 Fill（和点 Fill 同一段代码，剩下的题照样问 Claude）；没有 frame 回答时，认得的 ATS 就不动（JD 页、还没加载出来），别的网站像 “Fill this page” 一样先挂 Generic 兜底再按（按快捷键 Chrome 也给 activeTab）。页面发不了扩展消息，浮层把 `pressFill` 当成我点的
  - Alt+Shift+J 打开队列里的下一个（和 Open next 一样）。原计划 Alt+Shift+N，但 Chrome 不分配给扩展（不报错，按键是空的）；试过 Alt+Shift+ 各字母，N / R / X / B / C / D / P / W / Z 都不行，J（next Job）可以
  - side panel 和 popup 显示现在的按键（`commands.getAll`；我在 chrome://extensions/shortcuts 改了就跟着变，没分配就不显示）
  - e2e 按不到浏览器快捷键：command → 动作在单元测试里；e2e 从 background 给标签页发 pressFill，测内嵌 iframe 的面板打开并填好、没有浮层的页面谁都不回答（Chrome 给 undefined）
- [x] 同公司 30 天内投递数超过 3 个时警告（2026-12-20 完成）
  - 浮层打开时经 background 问（`companyHistory`，只回答岗位所在页面自己的；`lib/queue/companyHistory.ts`）：按 companyKey 找这家公司的投递记录，不算这个岗位，30 天里已经有 3 个（加上这个就超过 3 个）就在浮层顶上列出来，最近的在前，最多 20 个
  - 填了没交的也算（交了的按交的时间、没交的按第一次 Fill 的时间算 30 天），列表里分开写 “submitted Dec 12” / “filled Dec 15, not submitted”；只提醒，不拦着 Fill
  - 顺带：这个岗位已经交过的话，浮层说 “You already submitted this job on …”（不管多久以前）
  - 公司名认不出来（空的，或只剩 Inc. 这种后缀）不查，免得把所有没公司名的记录当成同一家
  - 界限（30 天、3 个）在 `lib/queue/sameCompany.ts`，background 和浮层共用；浮层在 content script 里，不能把 IndexedDB 的代码打包进去

**Phase 5 · Workday（可选）**

- [x] 每一步都存 fixture（My Information、My Experience、Questions、Voluntary Disclosures）
  - 2026-12-20：无头浏览器能打开 JD 页（存了 `fixtures/workday/nvidia-jd.html`），但 `/apply`、`/apply/applyManually` 是 Cloudflare 人机验证页；连着打开几次以后 JD 页也变成验证页，公开的岗位搜索接口也开始回 429。不绕过
  - 所以申请表的每一步由我在自己的 Chrome 里登录后存：`scripts/save-page.js` 粘贴到 Console 运行，下载当前页面（去掉 `<script>` 和本扩展的浮层）。先放 `private/`，用 `scripts/scrub-fixture.ts` 把 profile 里能认出我的值（姓名、邮箱、电话、链接、学校、公司、简历要点；输入框里的城市、GPA）和别的邮箱换成假的，还有值的输入框（比如 profile 里没有的街道地址、学校简称）它会列出来，我核对过，认出来的用 `--also 真值=假值` 再换一遍，然后进 `fixtures/workday/`
  - 2026-12-20 Adobe（2027 University Graduate – Software Engineer，Apply Manually，6 步）：`adobe-jd`、`adobe-my-information`、`adobe-my-experience`（Work Experience 和 Education 各 Add 了一块，还没填）、`adobe-my-experience-filled`（填过、传了简历：日期分段输入、已选学位、已上传文件的样子）、`adobe-questions-1`（Application Questions 1 of 2，还没答）、`adobe-questions-2`（2 of 2，答过：毕业日期换成了假的）、`adobe-disclosures`（还没选）
  - 没进仓库、只留在 `private/workday-raw/`：答过的 Questions 1（工作授权、sponsorship、背景调查的答案）、选过的 Voluntary Disclosures（EEO）、Review（所有填过的内容都以文字显示）
  - 以后可以再补一家：很多公司还有一步 Self Identify（残障自愿披露，CC-305 表），Adobe 没有
- [x] `adapters/workday.ts` + `onStepChange`（读题、换步自动再填、下拉按钮的写入）
  - 每道题是 `formField-<名字>`，题目取第一个 label / legend，必填看 `<abbr>*</abbr>`；按控件分：下拉按钮（`button[aria-haspopup="listbox"]`，当 select）、搜索框（`selectinput`，当 combobox）、一组没有 name 的复选框（当多选）、其余照 Greenhouse 的办法收。经历 / 教育块（`workExperience-5--jobTitle` 这种 id）和分段日期先不收，第 3 项再做
  - 认得出的题按名字映射到 profile（姓名、邮箱、电话、地址、来源、LinkedIn、性别、种族、退伍军人）；电话填不带国家区号的号码（`personal.phoneNational`），因为国家区号是单独一栏；分不清区号几位就不填
  - 换步：URL 不变，靠步骤容器的 automation id + 进度条上的步骤名判断（MutationObserver）。换到下一步时，这个岗位我点过 Fill 才自动再填（等 0.8 秒让页面渲染完），没点过只出面板；自动再填也不碰 Next
  - 下拉按钮的写入在 `lib/engine/listbox.ts`：点开，等列表出来（优先 aria-controls，否则找点之前不在的 `[role=listbox]`），点选项，等按钮上的字变成选的那项；没有合适的选项就按 Esc 关掉，不选
  - 公司名：页眉（去掉 "Careers at"）→ ld+json 的 hiringOrganization（去掉前面的数字编号）→ 网址里的租户名。jobKey 去掉语言、地点段、`/apply...` 和查询串，JD 页和申请表的每一步算同一个岗位
  - 已经传过简历（`file-upload-item-name`）就不再传；简历框只在一步里，别的步骤没有简历框不提示
  - 投递记录按步分开存（2026-12-25 补）：以前每一步的 Fill 都把整条记录换掉，最后只剩最后一步的结果。现在 adapter 给步名（`stepName`：进度条上的名字，My Information 那一步进度条上没有名字，用这一步的标题），记录里存 `steps`，同一步再 Fill 只换掉这一步；填上的题数相加，没填的题前面带步名（"My Experience: Skills"），Claude 的答案接在一起
  - 顺带改了规则：“check this box to confirm the statement above” 算确认类（说明里提到背景调查就留给我）；“right to work” 算工作授权
- [ ] Workday 搜索框（`selectinput`：How Did You Hear、Skills、Field of Study）的写入：打字、回车、有下一级的分类、核对选中的小方块。要先存几页打开着下拉的页面：现在不用手动跑 `save-page.js` 了，我在真实申请页上点开这些下拉时扩展会自动存（见「测试与调试 → 自动存页面」）；现在 Fill 遇到它报 “not supported yet”
- [x] 经历 / 教育的 Add 循环；分段日期输入（2026-12-25，只在 fixture 和假的页面脚本上测过，真实页面还没试）
  - 块：每一类是 `[role=group][aria-labelledby$="-section"]`（标题 "Work Experience" / "Education"），每一块是里面的 `-panel` group，Add / Add Another 在块外面。块里认得出的题带上 `entry`（哪一类、哪一块、哪一项），题目前面加块名（"Work Experience 2: Company"）；证书、语言这些块和块里认不出的题不收
  - 块对 profile 里的哪一条由 Fill 定（`lib/fill/entries.ts`）：写着公司 / 学校的块按名字对（不管大小写、标点和 Inc. 这类后缀，简称不算）；空块按顺序给剩下的条目；还有条目没有块才点 Add，每点一次等新的一块出来（5 秒），每一类最多 10 条。写着 profile 里没有的公司 / 学校的块不动（Workday 会留着上次在这家公司申请时填的），空着的题报 “this block is for … check it yourself”
  - 块里的题只照 profile 填，不交给规则和 Claude；profile key 是 `experience.<第几条>.<哪一项>` / `education.<第几条>.<哪一项>`（原来的 `education.0.*` 也走这条路）。Role Description 填 bullets，一条一行。勾上 I currently work here 以后 To 那一格没了，报告里也不提
  - 分段日期（`lib/engine/segmentedDate.ts`）：一个 role=group 里几格 spinbutton，按 aria-label（Month / Day / Year）或 aria-valuemax 认；一格一格写（原生 setter + input 事件），写完核对；页面要的那一格日期里没有（只有年份，页面要月份）就不填。块外面的日期题（问卷里的）也收，Claude 的答案也能写进去
  - 浮层里说加了几块（"Work Experience: added 1 block from your profile"），没加上的说为什么
  - 学位的另一种写法加了 Workday 的 "Bachelors" / "Masters"
  - 顺带修了：FillError 的原因单独存（`reason`），以前从 message 里按第一个冒号切，题目里有冒号时原因前面会多出半截题目

## 测试与调试

核心做法是先把真实表单存成本地 fixture，开发时只对着 fixture 反复跑，不去反复点真实申请页，更不提交。

**Fixture 采集**：每个 ATS 至少存 3 个不同公司的申请页。用 `npm run fixture -- <url> fixtures/<ats>/<company>.html`（内嵌 iframe 加 `--frame <iframe 地址片段>`）：无头浏览器打开页面、等表单渲染完、去掉 `<script>` 后保存，只读，不点击、不填写、不提交。手动的办法是在 DevTools Console 里运行 `scripts/save-page.js`（要登录或有人机验证的页面，比如 Workday）。Greenhouse 页面还会顺带从公开的 Job Board API（`boards-api.greenhouse.io/v1/boards/<公司>/jobs/<id>?questions=true`）存一份 `<company>.questions.json`，里面有每道题的 name、类型、是否必填和选项文字。注意：静态 HTML 里的 react-select 等组件已经没有交互逻辑，下拉选项也只在菜单打开时才在 DOM 里，所以 fixture 只用来测“找得到、认得出”，选项文字用 `.questions.json` 测，“写得进”要在真实页面上测。

**自动存页面**（2026-12-25 加，`lib/capture/`）：我正常投递的时候，扩展自己把申请页存下来，攒够了导出给 Claude 改 adapter，不用每次手动跑 `save-page.js`。

- 什么时候存：不定时，看事件。我点开一个下拉 / 搜索列表（或在里面打字让选项变了），列表停下来 0.7 秒后存；我点 Next / Continue / Submit 的那一下（只听，不点），页面换走之前存；Fill 填完存一份，连同这次要修的问题。Fill、Review 读选项、写答案时浮层自己点开的列表不算（只认我按键、点鼠标之后 3 秒内出现的，而且浮层这时没在点页面）；我点 Next 不管浮层忙不忙都存
- 存什么：和 `save-page.js` 一样的 HTML（去掉 `<script>`、本扩展的浮层），输入框里现在的值写进属性（勾选、选中项、文字框），密码框的值永远不存。另记 ATS、公司、职位、哪一步、为什么存
- 要修的问题：`failed` = 知道填什么、写的时候出错（列表没打开、页面不认、简历没传上：多半是 adapter / 引擎要改）；`corrected` = Fill 照规则 / profile 填的，我点 Next / Submit 之前改掉了（规则认错了题，或者 profile 的值不合这一页；Fill 写的和我改的放在 `detail` 里，汇总不按它分组）；`unmatched` = 规则不认得、profile 里没有、选项对不上。留给我答的题（同意类、薪资、多选、上传文件）不算
- 去重：按“样子”算指纹（控件、现在的值、勾没勾、展开的列表里的选项，加上哪一步和为什么存；class、随机 id 变了不算），跟已经存着的哪一份一样就不存
- 存在扩展自己的 IndexedDB（数据库第 2 版起：`pages` 放说明，`pageHtml` 放 HTML），经 background 写，content script 不碰 IndexedDB
- 存几份：导出过的只留最近的，总数不超过 100；没导出的不删，攒到 200 份还没导出才删最旧的（提醒以后几天没空导出也不丢）
- 自动导出（2026-12-26，`lib/background/autoExport.ts`）：到了下面该提醒的程度，或者没导出的里面最早的一份放了一天，扩展自己写一个文件到 下载/`apply-autofill/`，不弹窗；失败了隔一小时再试，页面不算导出过。每次有岗位标成 submitted，同一个文件夹里的 `applications.csv` 也重写一遍
- 提醒（自动导出关着或失败了才看得到）：上次导出以后又存了 100 份，或者同一个 `failed` / `corrected` 问题在 3 次不同的申请里都出现了，工具栏图标上显示 “!”（鼠标放上去说为什么），side panel 的 Export 里也写着。不弹系统通知。规则不认得的题很常见（Claude 会答），不提前提醒
- 导出：side panel → Export saved pages，下载 `apply-autofill-pages-<日期>-<时分>.json.gz`（问题汇总 + 每一份页面），导出以后提醒清掉。文件里有我填的真实信息：`npm run pages` 自己去下载文件夹里找还没拆过的，拆到 `private/pages/<文件名>/`（每份一个 .html、`summary.md`、`pages.json`），再把所有拆过的汇总成 `private/pages/SUMMARY.md`，按出现在几次申请里排；做成 fixture 之前照常用 `scrub-fixture.ts` 换成假数据
- 设置 → Saved pages 可以关（默认开）

**三层测试**：

1. Vitest + jsdom：`labelFor`、`RULES`、`pickOption`、各 adapter 的 `detect` / `collectFields` / `getJobMeta`，对 fixture 断言“找到的字段和 label 正确”
2. Playwright 加载 unpacked 扩展（`launchPersistentContext` + `--load-extension`），打开本地的 React 测试表单（`tests/e2e/harness`，照 Greenhouse 结构用 react-select 写的），验证 `setNativeValue`、`uploadDoc`、下拉选择后 React state 确实更新
3. 真实页面冒烟测试：每个 ATS 挑 1 个真实岗位，只点 Fill，人工核对结果，**不提交**；每次 ATS 改版或改 adapter 后重跑一遍

**调试工具**：

- 浮层加一个 debug 开关：打开后给每个识别到的字段加彩色边框（绿 = 规则填，蓝 = LLM 填，红 = 未填），hover 显示 label 和匹配到的 profileKey
- 所有日志加 `[autofill]` 前缀，在 DevTools 里用过滤器看
- content script 要在页面的 DevTools 里调试：在 Console 的上下文下拉里切换到扩展的 isolated world；background 要在 `chrome://extensions` 里点 service worker 打开单独的 DevTools

**常见坑**：

- 简历解析会覆盖已填字段 → 简历永远第一个上传，并等解析结束
- MV3 service worker 大约 30 秒空闲就会被回收 → 不要在 background 里用全局变量存状态，状态全部放 storage 或 IndexedDB
- `all_frames` 会在页面的每个 iframe 里都注入一次 → 入口处先用 `detect` 判断，不匹配就直接 return，浮层只在表单所在的 frame 里挂
- 必填标记有时写在 label 外面（用 `aria-required` 或一个单独的 `*` span）→ `required` 要合并多个来源判断
- 各家提交后的确认页 URL 不统一 → 自动标记 submitted 只收在真实确认页上见过的格式（Phase 4 用搜索引擎收录的确认页核对过），认不出来的在 side panel 里手动标；第一次真实投递时再确认一遍

## 风险、合规与安全

最大的风险不是被封号，而是投出去的申请质量差：字段填错、LLM 编造经历、同一家公司重复投递。所以有三条硬规则：人工提交、敏感题只走规则、按公司去重。

| 风险 | 后果 | 对策 |
| --- | --- | --- |
| LLM 编造经历或数字 | 面试时露馅，或者背调出问题 | prompt 限定只能用 profile 和简历里的内容；不确定就返回 `needs_input`；所有答案先进 Review 再写入 |
| 工作授权 / sponsorship 答错 | 被直接筛掉，或者事后 offer 被撤回 | 规则优先，取值来自 profile.workAuth；规则认不出的交给 LLM 时只给固定事实，并强制进 Review、标“敏感”；选项匹配有歧义就放弃 |
| 同一家公司投多个岗位 / 重复投递 | 招聘方观感差，部分公司限制投递数量 | 导入时按 URL 去重；按公司名统计 30 天内的投递数，超过 3 个时在浮层里警告 |
| 网站 ToS / 反自动化 | 账号被限制 | 不自动提交、不碰 CAPTCHA、不做无人值守的批量操作；只填我自己点 Fill、或自己从队列打开的岗位，每一份都由我提交 |
| API key 泄露 | 被盗刷 | key 存扩展自己的 IndexedDB（content script 读不到），只在 background 里使用；在 Anthropic Console 里设月度花费上限 |
| 个人信息泄露 | 隐私风险 | profile 只存在本地；`host_permissions` 只列需要的域名；不加任何遥测；导出的 JSON 备份不要提交到公开仓库 |
| ATS 改版导致选择器失效 | 填表静默失败 | 每次填表都写 `unfilledLabels`；浮层明确显示未填数量；fixture 测试定期重跑 |
| 规则误命中，把字段填错 | 错误答案随申请一起提交 | 规则只求准不求全；类型兼容检查；选项匹配有歧义就放弃；反例测试；debug 高亮显示每个字段是谁填的 |

成本估算：每个申请页合并成 1 次 Sonnet 调用，大约输入 6k tokens、输出 1k tokens；每天投 20 个，花费大概几美元以内。具体单价以 Anthropic 官方价格页为准，先在 Console 里设好上限。

## 给 Claude Code / VS Code 的启动 prompt

把这份文档导出成 Markdown，放到仓库根目录命名为 `PLAN.md`，然后按阶段把下面的 prompt 发给 Claude Code。每个阶段单独开一个会话，验收通过再进入下一阶段。

**CLAUDE.md**（放仓库根目录，每个会话自动读取）：

```markdown
# Apply Autofill

Chrome MV3 扩展（WXT + React + TypeScript），在 ATS 申请页自动填表。完整设计见 PLAN.md。

## 硬规则
- 永远不写自动点击 Submit / Next 的代码
- 敏感题（工作授权、sponsorship、公民身份、EEO、背景调查）规则优先（lib/mapping/rules.ts）；规则认不出、交给 LLM 的敏感题只附固定事实，必须进 Review 并标“敏感”，任何自动化级别都不能直接写入页面
- 薪资期望不交给 LLM
- 规则只求准不求全：拿不准就放弃，交给下一层；pickOption / pickBoolean 有歧义时返回 undefined，不猜
- API key 只存在扩展自己的 IndexedDB，只在 background 和 options 页访问，不进 content script
- content script 不用 IndexedDB（那是页面的），只用 WXT storage 或给 background 发消息
- adapter 只管定位，写值一律走 lib/engine/
- entrypoints/ 下只放入口文件，其余代码放 lib/ 或 utils/
- content script 里的定时器和事件监听用 ctx.* 版本

## 命令
- npm run dev    # wxt：自动打开已加载扩展的 Chrome，热更新
- npm run build  # 产物在 .output/chrome-mv3
- npm test       # vitest
- npm run e2e    # playwright，加载 .output/chrome-mv3-e2e

## 约定
- TypeScript strict，不用 any
- 每个 adapter 必须有 fixtures/<ats>/ 下的测试
- 日志统一用 [autofill] 前缀
- 个人数据（profile 备份、简历、投递记录导出）放 private/，不进仓库
- 按 PLAN.md 分阶段推进，每完成一步停下来等我确认；commit 前先问我
```

**Phase 0 prompt**：

```
读 PLAN.md 和 CLAUDE.md。做 Phase 0：
用 npx wxt@latest init 初始化（React 模板、TypeScript），加 Tailwind 和 @wxt-dev/module-react，目录结构按 PLAN.md 的「技术选型与项目结构」。
实现 wxt.config.ts、utils/profile.ts（zod schema）、utils/storage.ts（storage.defineItem 定义 profile、文档）、utils/db.ts（IndexedDB，存 API key）。
实现 options 页：编辑 profile JSON、上传 PDF 存成 base64，用 pdfjs-dist 抽取简历文本存进 StoredDoc.text。
按 WXT 官方的单元测试文档接入 Vitest；再写一个加载 .output/chrome-mv3 的 Playwright 测试。
完成后告诉我怎么跑 dev，以及怎么验证。
```

**Phase 1–5 prompt 模板**：

```
读 PLAN.md 和 CLAUDE.md。做 Phase {N}：{阶段名}。
任务清单和验收标准见 PLAN.md 的「分阶段里程碑与任务清单」。
先把我放在 fixtures/{ats}/ 里的 HTML 读一遍，列出你打算用的选择器，等我确认再写代码。
每完成一个任务就跑测试；最后给我一份冒烟测试步骤，我在真实页面上验证。
```
