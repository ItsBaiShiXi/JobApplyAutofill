# Apply Autofill

Chrome MV3 扩展（WXT + React + TypeScript），在 ATS 申请页自动填表。完整设计见 PLAN.md。

## 硬规则
- 永远不写自动点击 Submit / Next 的代码
- 敏感题（工作授权、sponsorship、公民身份、EEO、背景调查）规则优先（lib/mapping/rules.ts）；规则认不出、交给 LLM 的敏感题只附固定事实，必须进 Review 并标“敏感”，任何自动化级别都不能直接写入页面
- 薪资期望不交给 LLM
- 同意 / 确认类题（仲裁协议、AI 使用政策、“我已阅读并同意”）不交给 LLM。只有必答的确认类（AI 使用政策、隐私声明、“我已阅读 / 我保证属实”）可以在设置开着时由 Fill 自动选“同意”，并在浮层里列出来；仲裁协议永远要我在浮层里点一下；真正的选择（短信订阅、录音等）、背景调查授权、碰到工作授权 / EEO / 薪资的不自动选（lib/mapping/consent.ts）
- 规则只求准不求全：拿不准就放弃，交给下一层；pickOption / pickBoolean 有歧义时返回 undefined，不猜
- API key 只存在扩展自己的 IndexedDB，只在 background 和 options 页访问，不进 content script
- content script 不用 IndexedDB（那是页面的），只用 WXT storage 或给 background 发消息
- adapter 只管定位，写值一律走 lib/engine/
- entrypoints/ 下只放入口文件，其余代码放 lib/ 或 utils/
- content script 里的定时器和事件监听用 ctx.* 版本

## 命令
- npm run dev    # wxt：自动打开已加载扩展的 Chrome，热更新
- npm run build  # 产物在 .output/chrome-mv3；日常 Chrome 里加载的就是它，没有申请页开着时扩展自己换上新的
- npm test       # vitest
- npm run pages  # 拆开扩展自动导出到 下载/apply-autofill/ 的申请页，汇总在 private/pages/SUMMARY.md（改 adapter 先看它）
- npm run e2e    # 先构建扩展和引擎测试页（tests/e2e/harness），再用 playwright 加载 .output/chrome-mv3-e2e（第一次运行前：npx playwright install chromium）

## 约定
- TypeScript strict，不用 any
- 每个 adapter 必须有 fixtures/<ats>/ 下的测试
- 日志统一用 [autofill] 前缀
- 个人数据（profile 备份、简历、投递记录导出）放 private/，不进仓库
- 按 PLAN.md 分阶段推进，每完成一步停下来等我确认；commit 前先问我
