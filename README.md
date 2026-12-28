# Apply Autofill

一个自用的 Chrome 扩展：打开招聘网站的申请页后，自动填写表单、上传简历。检查内容、点 Next 和 Submit 永远由你自己来。

- 自动出现填表面板的网站：Greenhouse、Lever、Ashby、Workday
- 其他网站：点工具栏图标里的 **Fill this page**
- 规则答不了的题可以让 Claude 起草，你看过再写进页面（需要 Claude API key，不填也能用）
- 个人资料、简历和 API key 只存在你自己的浏览器里。只有让 Claude 答题时，题目和相关资料才会发给 Claude API

## 安装

需要 Chrome、[Git](https://git-scm.com/) 和 [Node.js](https://nodejs.org/) 22.12 或更新的版本。

### 1. 下载并构建

在终端（PowerShell 就行）里依次运行：

```
git clone https://github.com/ItsBaiShiXi/JobApplyAutofill.git
cd JobApplyAutofill
npm install
npm run build
```

最后一行出现 `Finished` 就是构建好了，扩展在 `.output/chrome-mv3` 文件夹里。

### 2. 加载到 Chrome

1. 在 Chrome 地址栏输入 `chrome://extensions`，回车。
2. 打开右上角的 **开发者模式（Developer mode）**，以后也一直开着。
3. 点左上角的 **加载已解压的扩展程序（Load unpacked）**。
4. 选项目里的 `.output/chrome-mv3` 文件夹。注意要选到 `chrome-mv3` 这一层，不是项目文件夹。
5. 点地址栏右边的拼图图标，把 **Apply Autofill** 固定到工具栏。

加载以后不要移动或删除这个文件夹，Chrome 每次都从那里读。

### 3. 填好资料（只做一次）

点工具栏上的 Apply Autofill 图标，再点 **Settings**：

1. **Profile**：点 **Load template** 填自己的资料，或者点 **Import JSON…** 导入备份，然后点 **Save**。
2. **Documents**：选简历 PDF，填好 ID 和 Tags，点 **Save document**。有几份简历就重复几次。
   - 默认用的那份，Tags 写 `default`。
   - 其他的写岗位标题里会出现的词，例如 `robotics, perception`，扩展按标题自动挑。
3. **Claude API**（可选）：粘贴 API key，点 **Save key**。建议在 Anthropic Console 里设好每月花费上限。
4. **Automation**：哪些事不用你点，一项一个开关，默认的就能用。

## 使用

1. 打开一个岗位的申请页，右下角会出现 Autofill 面板。
2. 看一下选的简历对不对，点 **Fill**（快捷键 Alt+Shift+F）。
3. 检查整页，补上没填的题。面板里列着它们，点一下就跳过去。
4. 自己点 Next / Submit。

有一批岗位要投时，用岗位队列：

1. 点工具栏图标里的 **Open job queue**，侧边栏会打开。
2. 点 **Import jobs (JSON)…** 导入岗位，格式见 [PLAN.md](PLAN.md) 的“与 Duet 搜索 / tracker 集成”。
3. 点 **Open next**（快捷键 Alt+Shift+J），从队列打开的申请页会自己填好。

岗位还有两种进队列的办法，都在岗位页上（点工具栏图标里的 **See all jobs**，可以收藏）：

- **从 Claude Duet 的网页自动读**：让 Duet 每天更新同一个 claude.ai 私人网页，把链接存进 “Jobs page from Claude Duet”。以后打开岗位页或侧边栏就会自己读，最多一小时一次。这个 Chrome 要在 claude.ai 网站上登录和 Duet 同一个账号。
- **粘贴**：在 Duet 里复制整条职位推送，点 **Paste jobs**。

提交成功后，队列里的状态一般会自己变成 Submitted；没变的话点 **Mark submitted**。

不是从队列打开的岗位也会记下来：

- **Greenhouse、Lever、Ashby、Workday**：不管从哪点进来、有没有按 Fill，提交成功就自动记下。
- **LinkedIn Easy Apply、Indeed 站内投递、别的网站**：投完在那一页点工具栏图标 → **I applied to this job**，核对后点 **Save**。
- **HR 邮件、朋友推荐**：在岗位页点 **Add application** 自己写一条。

投递记录自动存到 `下载/apply-autofill/applications.csv`（每次覆盖同一个文件，别在里面改）。

## 看投过的岗位

点工具栏图标 → **See my applications**（可以收藏），或者在岗位页最上面点 **Applications**：

- 投了几个、今天几个、多少有回复、面试、Offer、拒信，每天投了几个的图，每个来源的回复率。点图上的一根柱子，列表只看那天的。
- 收到回复后，在列表的 **Progress** 里选 Online assessment / Interview / Offer / Rejected。扩展不读邮件，要自己选。
- 来源也直接在列表里选；公司、职位、日期、备注点 **Edit** 改。
- 记错了的点 **Not submitted**。每一步都可以在下面弹出来的条里点 **Undo**。

## 更新

```
git pull
npm install
npm run build
```

构建完，关掉申请页、侧边栏和扩展的其他页面，过一会儿扩展会自己换上新版。想马上换，就到 `chrome://extensions` 点它的刷新按钮。

## 常见问题

- **“加载已解压的扩展程序”提示找不到 manifest**：文件夹选错了，要选 `.output/chrome-mv3`；没有这个文件夹就先运行 `npm run build`。
- **申请页上没有面板**：刷新一下页面。不是上面四种网站的，点工具栏图标里的 **Fill this page**。
- **Fill 是灰色的**：还没有保存 Profile，先去 Settings 填。
- **扩展被停用了**：看看 `chrome://extensions` 里的开发者模式是不是关了。

## 开发

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 打开一个已加载扩展的 Chrome，改代码自动更新 |
| `npm run build` | 构建到 `.output/chrome-mv3` |
| `npm test` | 单元测试 |
| `npm run e2e` | 浏览器测试（第一次先运行 `npx playwright install chromium`） |

设计和分阶段计划见 [PLAN.md](PLAN.md)，每天的进度见 [WORKLOG.md](WORKLOG.md)。个人资料、简历和投递记录只放 `private/`，不进仓库。
