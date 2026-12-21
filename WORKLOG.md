# 工作日志

每天收工时补一段：做了什么、定了什么、测试状态、下次从哪里接着做。
设计和每一步的细节在 PLAN.md，代码改动看 git log；这里只记每天的进度。

## 2026-12-20（做到 12-21 凌晨）

### 做完的

- **Phase 4：投递队列**（全部做完）
  - 第 1 步（735d92f）：Side panel 队列。导入 JSON 岗位列表、按状态筛选、Open next；Fill 之后队列里那一行变成 filled；浮层用队列给这个岗位指定的简历。popup 里加了 "Open job queue" 按钮。
  - 第 2 步（2adf172）：识别提交后的确认页（Greenhouse 的 /confirmation、Lever 的 /thanks，只看网址），把投递记录标成 submitted。Side panel 里可以手动 "Mark submitted"，标错了可以 "Undo submitted"。
  - 第 3 步（53d452a）：导出 `applications.csv`；快捷键 Alt+Shift+F（Fill）、Alt+Shift+J（Open next）。
  - 第 4 步（d77251c）：同一家公司 30 天内已经有 3 个以上投递（填过或提交过）时，浮层里列出来提醒；这个岗位已经提交过也会提示。
  - e2e 补了一个漏洞：扩展自己打开的新标签页，第一个请求 Playwright 拦不住，测试碰到过一次真实的 Greenhouse（只是 GET）。现在测试浏览器把所有域名都解析到不存在的地址。
- **Phase 5：Workday 第 1 步**（a1f2842）
  - 无头浏览器打开 Workday 的申请页是 Cloudflare 人机验证页；连着打开几次以后，岗位页和公开的搜索接口也被拦了（429）。不绕过，停止一切自动访问。
  - 改成我在自己的浏览器里登录后手动存：`scripts/save-page.js` 在 Console 里运行，下载当前页面（去掉脚本和扩展浮层）。
  - `scripts/scrub-fixture.ts`：把页面里能认出我的值换成假资料；还有值的输入框列出来人工核对，认出来的再用 `--also` 换掉；有残留就不写文件。
  - Adobe 的 6 步全部存好，7 个样本进了 `fixtures/workday/`。答过的工作授权题、选过的 EEO、Review 页只留在本地。

### 定下的事

- 导入队列时已经投过的岗位标成 filled / submitted，不跳过。
- Open next 的快捷键从 Alt+Shift+N 改成 J：Chrome 不把 Alt+Shift+N 分配给扩展。
- 同公司提醒：30 天、3 个；提交过的按提交时间算，填过没提交的按填表时间算。
- Workday 样本由我手动存，不让无头浏览器去碰；带答案的敏感页面不进仓库（仓库是公开的）。
- Workday 的公司名从哪里读，等写 adapter 时再定：岗位页上是法人名（比如 "2100 NVIDIA USA"）和页头的 "CAREERS AT …"，和队列里的公司名对不上。

### 测试状态

tsc 无错误；单元测试 1195 个（39 个文件）、e2e 61 个，全部通过。Workday 第 1 步只加了样本和脚本，还没有新测试。

### 下次接着做

- **Phase 5 第 2 步**：`lib/adapters/workday.ts` + `onStepChange`（每进入一步重新认题，Next 由我点）；定下公司名从哪里读。
- **第 3 步**：经历 / 教育的 Add 循环；分段日期输入（月、年分开的输入框）。
- 还没做的小事：
  - 在真实 Chrome 里按一下 Alt+Shift+F / Alt+Shift+J 试试。
  - 扩展还没装进日常用的 Chrome。
  - 200 词上限还没用真实 API 验证过。
  - 可以再存一家有 Self Identify（残障自愿披露）那一步的 Workday 公司，Adobe 没有这一步。

## 2026-12-19（做到 12-20 凌晨）

### 做完的

- **Lever 收尾**（336cc59、3435b20）：Lever 读完简历会改写已经填好的字段。现在 Fill 先填别的题，等页面读完简历（最多 10 秒），把被改掉的字段写回去，最后再填地点。用 zoox、palantir、wealthfront 三个真实页面冒烟测试过（假数据，没提交）。
- **嵌在公司官网 iframe 里的申请页**（fd23630）：面板默认收起，按钮放在 iframe 右上角，进页面就能看到。
- **"How did you hear about us"**（466433e）：按公司官网 → LinkedIn → Indeed → 招聘网站 → Other 的顺序挑选项，都没有就留空。
- **Ashby**（03b9fda、fa9b61f、15387ac）：3 个 fixture（OpenAI、Notion、Skydio）、adapter、Yes/No 按钮、ARIA 下拉框；真实页面冒烟测试通过。
- **Generic 兜底 adapter**（b76ad45、74ca487、b67a9de）：没有专门 adapter 的网站，点工具栏图标 → "Fill this page"。在 Workable、JazzHR、Breezy 上冒烟测试，当场修了几处问题。
- **Phase 3：剩下的题问 Claude**
  - 第 1 步（8a9bc51）：在 background 里调 Claude API（官方 SDK、流式、structured outputs、请求缓存）。设置页可以选模型，API key 不经过页面。
  - 第 2 步（f103913）：Review 面板。Claude 的答案先列出来，我勾选、修改后点 Apply 才写进页面；敏感题排最前、默认不勾。
  - 第 3 步（47b28d0）：答案库。我确认过的答案存起来，下次遇到同一题直接填；设置页可以编辑、删除。
  - 第 4 步（e80bdf0）：真实 API 冒烟测试，用 Anthropic、Anduril 两个真实 Greenhouse 页面（假人资料，没提交）。Opus 5.5 约 $0.09，Sonnet 5.5 约 $0.02。修了两处问题："Why Anthropic?" 这类题没起草；答案库的 key 加上了题目说明。
- **同意类题**（5247ae1）：
  - 必答的确认题（AI 使用政策、隐私声明、"我已阅读并同意"）由 Fill 自动同意，浮层里单独列出来核对；设置页可以关掉。
  - 仲裁协议从不自动同意，在浮层里点一下 Agree 才写进去。
  - 短信订阅、录音这类真正的选择，背景调查授权，还有碰到工作授权 / EEO / 薪资的声明，都留给我自己选。
  - CLAUDE.md 里同意类那条硬规则跟着改了。

### 定下的事

- Lever 地点用混合方案：先填别的，等简历读完再填地点，被页面改掉的写回去。
- 职位描述页上的 "Open application" 不做了。
- Phase 3 默认模型是 Opus 5.5，设置里可以换；测试浏览器里存的是 Sonnet 5.5。
- Claude 起草的长答案不超过 200 词；题目自己规定了长度的，按题目来。
- 同意类题：自动同意，仲裁除外。

### 测试状态

tsc 无错误；单元测试 1101 个、e2e 52 个，全部通过。

### 下次接着做

- **Phase 4**，分四步，每步做完停下来确认：
  1. Side panel：导入 JSON 队列、列表、按状态筛选、Open next
  2. 识别提交后的确认页，自动把投递记录标成 submitted（只标记，不点任何按钮）
  3. 导出 `applications.csv`；快捷键 Alt+Shift+F（Fill）/ Alt+Shift+N（Open next）
  4. 同一家公司 30 天内投了超过 3 个时提醒
- 还没做的小事：
  - 扩展还没装进日常用的 Chrome。`npm run build` 以后加载 `.output/chrome-mv3`，再在设置页导入 profile 和简历。
  - 200 词上限还没用真实 API 验证过。

## 2026-12-16 ~ 12-18

- 12-16：实施计划、CLAUDE.md、WXT + React + Tailwind 项目骨架。
- 12-17：manifest、数据层（profile schema、storage、IndexedDB）、设置页（profile JSON 编辑、简历文件、API key）。
- 12-18：
  - Playwright e2e 测试、Greenhouse fixture。
  - 填表引擎、匹配规则、Greenhouse adapter、按职位标题自动挑简历、页内浮层和 Fill。
  - 晚上：Greenhouse 真实页面冒烟测试的修复，Lever adapter（12-19 凌晨提交）。
  - 那天的详细报告在一份 Claude Docs 文档里。
