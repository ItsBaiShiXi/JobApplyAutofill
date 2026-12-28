# 工作日志

每天收工时补一段：做了什么、定了什么、测试状态、下次从哪里接着做。
设计和每一步的细节在 PLAN.md，代码改动看 git log；这里只记每天的进度。

## 2026-12-27

### 做完的

- **收录所有投递**：岗位不只从 Duet 来，还有 LinkedIn、Indeed、朋友推荐、HR 内推。
  - 四种认得的网站：全部手填、没按 Fill 的，提交成功也自动记下。
  - 点过 “Fill this page” 的别的网站：提交后跳到感谢页，也自动标成 submitted。
  - popup 多了 “I applied to this job”（LinkedIn Easy Apply、Indeed 站内投递），岗位页多了 “Add application”（HR 邮件、朋友递的）。
  - 每条记来源；`applications.csv` 多了 source、notes 两列。
  - 队列里手动 Mark submitted 的，以前没有投递记录，现在有。

- **嵌在公司官网里的 Greenhouse 表单**（study.com 上碰到的）：
  - Autofill 按钮和面板跟着页面滚，滑到表单也看得见（以前钉在 iframe 最上面）。
  - 点 “Fill this page” 直接填，不再只说“面板自己会出来”。
  - 扩展更新之前就开着的页面，点一下就能重新接上，不用刷新。

- **投递页 “My applications”**：投了几个、每天投几个的图、按来源的回复率、全部投递的列表。
  - 来源和进展（测评 / 面试 / Offer / 拒信）在列表里直接选，每一步能撤回；填了没交的可以在这里标成已提交或删掉。
  - 改进展不会每次都弹 CSV 下载，离开这一页时才写一次。

- **扩展错误页上的两条**（study.com 上看到的）：
  - “Blocked autofocusing…”：无害的警告，改了写法，不再出现。
  - “Extension context invalidated”：扩展重新加载以后，旧页面里的脚本就断了。扩展自己换新版本前，以前认不出嵌在公司官网里的申请表，可能在填到一半时重新加载；现在先问一声每个标签页，有人在就不换。
  - 手动点刷新的话，开着的申请页还是要自己刷新一下。

- **给别人用的第一步：上手向导**
  - 第一次装上，向导自己打开，分三步：填资料、只有本人能答的题、在练习页上试一次 Fill。
  - 选简历 PDF 就先填上认得的几项；有 API key 的话，点一下让 Claude 读完整份。简历里没写的一律不填。
  - 工作授权这类题不预选。
  - 设置页的 JSON 框换成了表单；JSON 的导入、备份收在 Advanced 里。
  - 已经有资料的不受影响：向导不弹，资料照旧。我的真实资料从表单走一圈，没有丢东西。
- **给别人用的第二步：默认设置**
  - 自动存申请页、自动导出文件，新用户默认都关，想用在设置里打开。
  - 我自己的不变：新版第一次启动时看一次，已经有资料的把这两项写成“开”；自己关过的不动。
- **删掉 Duet 和岗位队列**：定位改成轻量的填表工具，只管填和记，不推荐岗位。
  - 删掉的：侧边栏、岗位页、导入和粘贴岗位、读 Duet 网页、Alt+Shift+J、从队列打开自动填、投完开下一个。
  - 权限少了三个：侧边栏、读剪贴板、claudeusercontent.com。
  - 搬家的：导出 CSV 到投递页，存下来的页面和“我自己填的答案”到设置页。
  - 没动的：投递记录全在，以前从 Duet 来的照样写着 Claude Duet。浏览器里存着的旧队列没有删，只是不再用。
  - Workday 填到一半刷新，还是会自己接着填（单独一个开关）。
- **MIT 许可证**：`LICENSE`、`package.json`、README。`fixtures/` 和 `.claude/skills/modern-web-guidance` 不是我写的，不包括在内。

### 测试状态

- 单元测试 1360 个、浏览器测试 94 个（队列的测试跟着删了），全部通过；类型检查没有错误。

### 还没验证的

- study.com 真实页面上按钮跟不跟着滚、填得对不对。
- LinkedIn、Indeed 登录后的真实页面能不能认出公司和职位（测试用的是照着写法编的页面）。
- 没按 Fill 的自动收录，在真实网站上提交时看一眼。
- 日常 Chrome 换上新版后，设置页 Saved pages 和 Export files by themselves 是不是还开着。

### 下次接着做

- 第三步：上 Chrome 应用商店，先用不公开列出的方式。要准备权限说明和隐私说明。
- 定一下：“自动同意必答的确认类题”给新用户要不要也默认关。
- 投递页用几天，看看还缺什么。
- Workday 搜索框的写入（要先存几页打开着下拉的页面）。

## 2026-12-26（我出门，Claude 自己做的）

目标：投递时、收集数据时，尽量少要我动手。全部在 e17ed2f，已推送。

### 回来先做这两件（都只做一次）

1. 日常 Chrome 里装上 / 刷新扩展：打开 `chrome://extensions`，“开发者模式”开着；没装过就“加载已解压的扩展程序”选 `.output/chrome-mv3`，装过就点一下刷新。以后重新 build 不用再点。
2. 没导入过的话，在设置页导入 `private/profile.json`、上传两份简历、填 API key。

### 现在投递时要做什么

| 步骤 | 以前 | 现在 |
| --- | --- | --- |
| 打开岗位 | 点 Open next | 一样（可以在设置里打开“提交后自动打开下一个”） |
| 填表 | 点 Fill | 从队列打开的自己填；自己逛到的申请页还是点一下 Fill |
| Workday 刷新、重新登录以后 | 再点 Fill | 12 小时内自己接着填 |
| Claude 的答案 | 每次看完点 Apply | 一样；某类题确认过 20 条、最近 20 条改得不到 10% 以后，这类题直接写进页面 |
| 我自己填的答案 | 去 side panel 勾选、保存 | 两次申请里填过同样的，自动进答案库 |
| 标记已提交 | Ashby、Workday、别的网站要手动点 | 我点 Submit 以后自己认出来 |
| 收集页面 | 看到 “!” 去点导出，把文件放好，再跑脚本 | 自动写进 下载/`apply-autofill/`（满 100 份、同一问题 3 次、或放了一天） |
| 投递记录 CSV | 手动导出 | 每次提交后自动更新 下载/`apply-autofill/applications.csv` |
| 改完代码 | 去 chrome://extensions 刷新 | build 完，关掉申请页后扩展自己换上 |

**还是要我做的**：检查整页、点 Next / Submit，敏感题、薪资、仲裁协议。这些是硬规则，没动。

### 定下的事（不同意就在设置页 “Automation” 里关，一项一个开关）

- “提交后自动打开下一个”默认**关**：打开就会自动填，等于我没点就把简历传给下一家公司。想连着投就打开它。
- 自己逛到的申请页不自动填，原因一样：Fill 会上传简历。
- 这个岗位交过、或同一家公司 30 天里投了 3 个以上，从队列打开也不自动填，先让我看提醒。
- 答案自动进答案库改了 12-25 定的“要我勾才存”：填过两次才自动，只填过一次的照样等我勾。敏感题还是完全不学。

### 顺手做的维护

- `npm run pages`：自己去下载文件夹找没拆过的导出，合成一份 `private/pages/SUMMARY.md`。以后跟 Claude 说“看一下收集的页面”就行，不用给文件。
- e2e 的测试构建放到单独的文件夹：以前会盖掉日常 Chrome 加载的那一份。两个打包也改成同时跑。

### 晚上：岗位页和粘贴导入

Duet 每天的推送只在它自己的聊天里，看着不方便，也进不了队列。

- **粘贴导入**：在 Duet 里复制整条消息，在 side panel 或岗位页点 Paste jobs（或按 Ctrl+V）。公司、职位、链接、地点、备注自己认出来，“投 Version A / B”对应两份简历。没有链接的单独列出来。
- **岗位页**（`jobs.html`）：side panel 的 “See all jobs in a full page” 或 popup 的 “See all jobs” 打开，可以收藏。能搜索、筛选、排序，直接打开岗位、跳过、标已提交。链接不是 Greenhouse / Lever / Ashby / Workday 的标着 “Not filled by itself”。
- 新增“读剪贴板”权限，只在点 Paste jobs 时读。试过：扩展自己更新到这一版不会被 Chrome 停用。
- 岗位页或 side panel 一直开着时，扩展不会自己换新版；重新 build 以后把它们关一下。
- **从 Duet 的网页自动读**：Duet 测过，它的定时任务能每天更新同一个私人网页，网址不变。在岗位页的 “Jobs page from Claude Duet” 里存一次链接，以后打开岗位页或 side panel 时，超过一小时没读过就在后台标签页里读一次，读完自己关掉。
  - 只认存了链接的那个网页；移除过的岗位不会又加回来。读不到时还能粘贴。
  - 日常 Chrome 要登录和 Duet 同一个 claude.ai 账号。
  - 晚上 10:37 在日常 Chrome 里用 Duet 的测试网页试过：读到了（“Added 1.”），队列里字段都对。

测试：单元 1338 个、e2e 84 个，全部通过；故意改坏 14 处，第一次漏了 4 处，补了测试后全部发现。机器很忙时 `overlay.spec.ts` 的 iframe 焦点那一条偶尔会失败，单独重跑能过。**还没用 Duet 真的复制出来的内容试过**：格式是照截图写的。

### 测试状态（白天那部分）

tsc 无错误；单元测试 1313 个、e2e 80 个，全部通过。故意改坏 8 处，7 处被发现；剩下 1 处是敏感题的第二道保险，第一道（默认不勾）已经挡住了。

**没在真实网站上试过的**：

- 从队列打开后的自动填（只在模拟的 Greenhouse 页面上跑过）。
- Ashby 提交成功的识别：看的是 Ashby 给公司写样式用的固定 class，从网上公开的样式文件里核对的。
- Workday 提交成功的识别：没有真实样本，按常见说法写的，最没把握。没标上就在 side panel 里点 Mark submitted。
- 提交后整页跳走的其他网站认不出来，照旧手动标。

### 下次接着做

- 让 Duet 每天更新正式的岗位网页，把岗位页里的测试链接换成它；第二天早上看新岗位有没有自己进来。
- **Phase 5 第 2b 步**（Workday 搜索框）还没做：下载文件夹里还没有导出的页面。正常投一次 Workday，把 How Did You Hear、State、Field of Study 的列表点开过就行，页面会自己存、自己导出。

## 2026-12-25（做到 12-26 凌晨）

### 做完的

- **Phase 5 第 2a 步**（d3c3d94）：Workday 一步一步地填。
  - Fill 填当前这一步。我自己点 Next 进了下一步，浮层会接着填新的一步（只限我在这个岗位上按过 Fill 的）。扩展从不点 Next。
  - 电话框填不带国家码的号码；分好几步的申请不再提示"没找到简历框"。
- **Phase 5 第 3 步**（772e47c）：My Experience 里的工作经历和教育。
  - profile 里每条经历、每段学历各对一块，块不够就点 Add 加，一类最多 10 块。
  - 已经写了公司 / 学校的块按名字对上；写着 profile 里没有的公司的块不动，留给我。
  - 月 / 年分开的日期格逐格写，写完核对页面收下了没有。
  - 块里的题只照 profile 填，不交给 Claude。
- **测试提速**（2f5f289）：见下面"测试太慢"。
- **投递记录**（3adfe4a）：导出的 CSV 加了一列 unfilled，列出 Fill 没填上的题。Workday 每一步分开记，填第 2 步不再盖掉第 1 步。
- **自动存申请页面**（357b107）：不用再手动跑 save-page.js。
  - 我打开下拉框或搜索列表、点 Next / Submit（扩展只看，不点），还有按完 Fill 之后，扩展把页面存进它自己的数据库。Fill 的那份会记下哪些题出了问题。
  - 和已经存过的一样的页面不再存。导出过的页面最多留 100 份，旧的自动删掉；没导出的最多留 200 份。密码从来不存。
  - 攒够 100 份新页面，或者同一个问题在 3 次申请里都出现，工具栏图标显示 "!"，side panel 提醒我导出。导出是一个 .json.gz，交给 Claude 汇总改代码。
  - 设置页里可以关掉（默认开着）。
- **记下我自己填和改过的答案**（253a25a）：
  - 点 Next / Submit 时，Fill 没填、我自己填的题，还有我改掉的答案库 / Claude 答案，会出现在 side panel 的 "Answers you typed" 里。我勾上的存进答案库，下次 Fill 直接填。同样的答案在 2 次以上申请里填过的，默认勾上。
  - Fill 按 profile 或规则填的、被我改掉了，不记成答案，而是当成要修的问题跟页面一起存，也算进"3 次申请"的提醒。
  - 敏感题（工作授权、EEO、背景调查）、同意类、薪资、只问这家公司的题，一律不记。

### 这次的问题

**用真实信息测试，公司能不能看到**

- 仓库里的自动测试只在本机跑，不连网，公司看不到。但仓库是公开的，所以测试里只用假资料。提交前的个人信息检查拦下了一处真实信息，已经换掉。
- 在真实申请页上试用时，不点 Next / Submit，填进去的东西大多只在浏览器里，但有例外：
  - Fill 会上传简历，Workday 还会马上解析，不用等提交。
  - 搜索框（学校、Field of Study、How did you hear）里输入的字会作为搜索词发给网站。
  - 有的招聘页装了记录操作的统计脚本。
  - Workday 点 Save and Continue 会把这一页存成那家公司的草稿，下次申请同一家会预填出来。
  - 交给 Claude 的题会发给 Anthropic。
- 所以：真想投的岗位直接用真实资料，检查后自己提交；只拿来试的岗位用假 profile、不放真简历、不点 Next。

**测试太慢、有重复**

- 量了一下，整套测试本身只要 1 分钟左右：类型检查 4 秒，单元测试 16 秒，e2e 打包 4 秒 + 跑 38 秒。
- 时间主要花在检查方式上：每做完一步，故意把代码改坏 30 多处（第 3 步改了 33 处），每处都跑一遍测试看能不能发现，完整的 e2e 也跑好几遍。
- 改法：
  - 以后每步只挑最容易出错的新逻辑改坏 5–8 处；写代码时只跑相关的测试文件，最后完整跑一次。
  - 删掉 labelFor 里 55 个和 greenhouse.test.ts 重复的题目文字检查。
  - sameCompany 的 e2e 直接往扩展的数据库写 3 条投递记录，不再真跑 3 次 Fill：25 秒 → 4 秒。
  - Lever / Ashby 的存档页每个只解析一次（原来同一页要解析十几次）。
  - 3 个等满 2 秒超时的测试改成 300 毫秒。
  - 结果：单元测试 1268 → 1213 个，16 秒 → 7 秒。
- e2e 整体还是 38 秒左右：69 个测试每个都启动一个 Chromium，CPU 是满的。试过让同一个文件里的测试也并行（fullyParallel），没有变快，撤回了。
- 顺带发现：Git Bash 里跑 vitest，所有文件突然都报 "Vitest failed to find the runner"，把改动收起来也一样；PowerShell 里正常。是环境问题，不是代码问题，原因还没查。单元测试先改用 PowerShell 跑。

### 定下的事

- 页面在我操作的时候存（输入、打开列表、点 Next / Submit、按 Fill），不每隔几秒存一次。
- 攒够 100 份页面就提醒我导出，汇总后改代码、重新 build；代码不会自己改。
- 记下的答案要我在 side panel 勾选才进答案库。敏感题完全不学：它们只按 profile 里的事实答，规则认不出时该改的是规则。

### 测试状态

tsc 无错误；单元测试 1271 个、e2e 74 个，全部通过。

### 下次接着做

- 正常投递就行，扩展会自己攒页面。工具栏出现 "!" 时在 side panel 导出交给 Claude；"Answers you typed" 里有条目时，勾上要存的。
- **Phase 5 第 2b 步**：Workday 的搜索框（How Did You Hear About Us?、Field of Study 等）。需要下面 4 个打开着下拉框的页面；现在投一次 Workday，自动存页面会顺带存下来：
  1. My Information，打开 "How Did You Hear About Us?" 的列表
  2. 同一个列表里点开一个带子项的分类
  3. 打开 State 下拉框
  4. My Experience，在 Field of Study 里输入 `Computer` 再按 Enter
- 2b 之后，用 `npm run dev` 在真实 Workday 页面上试一次：下拉框、Add、日期格都还只在模拟页面上测过。
- 以后：Workday 确认页识别；找一家带 Self Identify 步骤的 Workday 公司。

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
