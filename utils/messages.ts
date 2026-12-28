// content script / popup ↔ background 的消息。content script 不能用扩展的 IndexedDB（它打开的是招聘网站的），
// 投递记录经 background 写入；也不能调 runtime.openOptionsPage。
// popup 的 “Fill this page” 也经 background：它把 Generic 兜底的 content script 注进当前标签页。
// background 收到后按 MessageSchema 校验：页面所在的渲染进程被攻破时，消息内容不可信。

import { browser } from 'wxt/browser';
import { z } from 'zod';

const LlmAnswerSchema = z.object({
  question: z.string(),
  answer: z.string(),
  type: z.enum(['why_company', 'why_role', 'experience_with_x', 'availability', 'sensitive', 'other']),
  confidence: z.number().min(0).max(1),
  edited: z.boolean(),
  /** 没经我在 Review 里看、直接写进页面的（lib/llm/trust.ts） */
  auto: z.boolean().optional(),
});

/**
 * 一次 Fill 的结果。content script 只能记成 filled；submitted 由我在 side panel 里标，
 * 或者由 background 按确认页的网址自己判断（confirmationPage）
 */
const FillRecordSchema = z.object({
  url: z.url(),
  company: z.string().max(300),
  title: z.string().max(300),
  ats: z.string().max(40),
  resumeId: z.string().max(100),
  /** 多步表单（Workday）里这是哪一步：投递记录按步分开存 */
  step: z.string().min(1).max(300).optional(),
  filledFields: z.number().int().min(0),
  unfilledLabels: z.array(z.string().max(2000)).max(500),
  llmAnswers: z.array(LlmAnswerSchema).max(200),
  status: z.literal('filled'),
});

export type FillRecord = z.infer<typeof FillRecordSchema>;

/** 一份自动存下来的页面最长多少字（Workday 一步大约 15 万字） */
export const MAX_PAGE_HTML = 5_000_000;

/** 自动存的一份页面（lib/capture/save.ts）：background 按指纹去重后存进扩展的 IndexedDB */
const SavedPageSchema = z.object({
  url: z.url(),
  ats: z.string().max(40),
  company: z.string().max(300),
  title: z.string().max(300),
  step: z.string().min(1).max(300).optional(),
  trigger: z.enum(['list', 'advance', 'fill']),
  fingerprint: z.string().min(1).max(100),
  problems: z
    .array(
      z.object({
        label: z.string().max(300),
        reason: z.string().max(500),
        kind: z.enum(['failed', 'unmatched', 'corrected']),
        detail: z.string().max(1000).optional(),
      }),
    )
    .max(300),
  html: z.string().min(1).max(MAX_PAGE_HTML),
});

export type SavedPageMessage = z.infer<typeof SavedPageSchema>;

/** Duet 的岗位网页里那段 JSON 最长多少字 */
export const MAX_FEED_JSON = 2_000_000;

export const MessageSchema = z.discriminatedUnion('type', [
  /** Duet 的岗位网页上读到的岗位 JSON（lib/queue/feed.ts）。是不是我存的那个网页，background 按标签页的网址判断 */
  z.object({ type: z.literal('jobsFeed'), json: z.string().min(1).max(MAX_FEED_JSON) }),
  z.object({ type: z.literal('recordFill'), record: FillRecordSchema }),
  /** 自动存页面（设置里能关）：跟已经存着的一样就不存 */
  z.object({ type: z.literal('savePage'), page: SavedPageSchema }),
  /**
   * 我点 Next / Submit 时自己填了、改了的答案（lib/learn/learn.ts）：记下来，等我在 side panel 里确认后存进答案库。
   * url 是岗位页面，按它核对发送方
   */
  z.object({
    type: z.literal('learnAnswers'),
    url: z.url(),
    company: z.string().max(300),
    answers: z
      .array(
        z.object({
          label: z.string().min(1).max(2000),
          description: z.string().max(4000).optional(),
          answer: z.string().min(1).max(20_000),
          how: z.enum(['typed', 'corrected']),
          was: z.string().max(20_000).optional(),
        }),
      )
      .min(1)
      .max(60),
  }),
  z.object({ type: z.literal('openOptions') }),
  /** popup：在这个标签页上挂 Generic 兜底的浮层（只收扩展自己页面发来的） */
  z.object({ type: z.literal('fillPage'), tabId: z.number().int().nonnegative() }),
  /** 浮层：这个岗位在队列里指定了哪份简历、要不要自动 Fill（队列在扩展的 IndexedDB 里，content script 读不到） */
  z.object({ type: z.literal('queuedResume'), url: z.url() }),
  /**
   * 页面跳到了提交后的确认页（lib/adapters/confirmation.ts）：url 是这一页的网址。
   * background 自己再认一遍网址，这个岗位经 Fill 填过、或者刚才点过 Submit 才标成 submitted
   */
  z.object({ type: z.literal('confirmationPage'), url: z.url() }),
  /** 我点了 Submit，成没成功还不知道（lib/background/submitClicks.ts）：看到提交成功时按它收进投递记录 */
  z.object({ type: z.literal('submitClicked'), url: z.url(), company: z.string().max(300), title: z.string().max(300) }),
  /**
   * 网址不变的网站（Ashby、Workday、Generic）：我点了 Submit，页面上出现了提交成功的提示（lib/fill/submitWatch.ts）。
   * url 是岗位页面；同样只标经 Fill 填过、或者刚才点过 Submit 的
   */
  z.object({ type: z.literal('submittedHere'), url: z.url() }),
  /** 浮层：这家公司最近投了几个、这个岗位是不是已经交过（投递记录在扩展的 IndexedDB 里） */
  z.object({ type: z.literal('companyHistory'), url: z.url(), company: z.string().max(300) }),
  /** Review 里我确认过、写进页面的答案存进答案库（profile.answers）；url 是岗位页面，按它核对发送方 */
  z.object({
    type: z.literal('saveAnswers'),
    url: z.url(),
    answers: z
      .array(
        z.object({
          label: z.string().min(1).max(2000),
          description: z.string().max(4000).optional(), // 有说明文字时答案库的 key 连说明一起（answerKey）
          answer: z.string().min(1).max(20_000),
        }),
      )
      .min(1)
      .max(60),
  }),
]);

export type Message = z.infer<typeof MessageSchema>;

/**
 * fillPage 的结果：mounted = 浮层挂上了；supported = 这是认得的 ATS，浮层自己会出来；
 * 但是还没有申请表；filling = 认得的 ATS 上挂着浮层，已经替我按了 Fill；no-form = 页面上没找到申请表
 */
export type PageOutcome = 'mounted' | 'supported' | 'filling' | 'no-form';

/** companyHistory 的答案（lib/queue/companyHistory.ts） */
export type CompanyHistory = {
  /** 这个岗位自己已经交过：交的时间 */
  submittedAt?: number;
  /** 最近 30 天里同一家公司别的岗位（不算这个），新的在前；at 是交的时间，没交的是第一次 Fill 的时间 */
  others: { title: string; status: 'filled' | 'submitted'; at: number }[];
};

/**
 * resumeId：queuedResume 的答案，队列里没指定就没有。autoFill：也是 queuedResume 的，这个岗位该自动按 Fill。submitted：confirmationPage 这次把投递记录标成了 submitted。
 * history：companyHistory 的答案。saved：savePage 这次真的存了一份（false = 跟存着的一样，或者设置里关了）
 */
export type Reply =
  | { ok: true; page?: PageOutcome; resumeId?: string; autoFill?: boolean; submitted?: boolean; history?: CompanyHistory; saved?: boolean }
  | { ok: false; error: string };

// ---------- background → content script ----------

/**
 * 只有扩展自己发得出（页面发不了扩展消息）；background 发给标签页的每个 frame。
 * pressFill（快捷键 Alt+Shift+F，lib/background/commands.ts）：在这一页的浮层上按 Fill，当成我点的；挂着浮层的那个 frame 回答，别的不出声。
 * anyoneThere（lib/background/selfUpdate.ts）：这一页有没有我们的 content script，在就回答，挂没挂浮层都算
 */
export const TabMessageSchema = z.object({ type: z.enum(['pressFill', 'anyoneThere']) });

export type TabMessage = z.infer<typeof TabMessageSchema>;

export type TabReply = { pressed: true } | { here: true };

/** generic.content 的 main 在每个 frame 里的返回值（executeScript 带回 background，照样要校验） */
export const InjectResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('mounted'), origin: z.string().max(300) }),
  z.object({ status: z.literal('supported') }),
  z.object({ status: z.literal('no-form') }),
]);

export type InjectResult = z.infer<typeof InjectResultSchema>;

// ---------- LLM 答题（Phase 3）：content script 经长连接端口（runtime.connect）问 background ----------
// 不用 sendMessage：一次调用可能要几十秒，MV3 后台空闲 30 秒就会被回收。等待时 background 经端口发进度，
// Chrome 114 起端口上的消息会让后台保持活着，页面也能显示进度。API key 只在 background 读，不经过页面。

export const ANSWER_PORT = 'answerQuestions';

export const LlmQuestionSchema = z.object({
  /** 这一页里的题号（content script 自己编），答案按它对回来 */
  id: z.string().min(1).max(100),
  label: z.string().max(2000),
  description: z.string().max(4000).optional(),
  kind: z.enum(['text', 'textarea', 'select', 'combobox', 'radio', 'checkbox', 'date']),
  required: z.boolean(),
  multiple: z.boolean().optional(),
  /** 选择题的选项原文（react-select 由 content script 先打开读出来）；单个勾选框写成 ["Yes", "No"] */
  options: z.array(z.string().max(500)).max(300).optional(),
});

export type LlmQuestion = z.infer<typeof LlmQuestionSchema>;

export const AnswerRequestSchema = z.object({
  job: z.object({
    url: z.url(),
    company: z.string().max(300),
    title: z.string().max(300),
    location: z.string().max(300).optional(),
    jdText: z.string().max(100_000).optional(),
  }),
  /** 这次用的简历：background 自己从 storage 读它的文字 */
  resumeId: z.string().max(100).optional(),
  questions: z.array(LlmQuestionSchema).min(1).max(60),
});

export type AnswerRequest = z.infer<typeof AnswerRequestSchema>;

export type AnswerConfidence = 'high' | 'medium' | 'low';
export type AnsweredType = 'why_company' | 'why_role' | 'experience_with_x' | 'availability' | 'other';

/** LLM 给的一条候选答案：进 Review，我确认后才写进页面 */
export type AnswerCandidate = {
  id: string;
  /** 选择题是某个选项的原文；needsInput 时是 "" */
  answer: string;
  /** 资料里没有答案（或没有对得上的选项）：要我自己填 */
  needsInput: boolean;
  confidence: AnswerConfidence;
  type: AnsweredType;
  /** 敏感题（只按固定事实答的）：Review 里排最前面、标“敏感”，任何自动化级别都不直接写入 */
  sensitive?: 'work_auth' | 'eeo' | 'background';
  /** 来自缓存，这次没花钱 */
  cached: boolean;
};

/** 没交给 LLM 的题和原因（同意类、薪资、多选……） */
export type SkippedQuestion = { id: string; reason: string };

export type AnswerReply =
  /** trusted：这些题型的答案我几乎不改（lib/llm/trust.ts），high confidence 的不用等我点 Apply */
  | { ok: true; model: string; answers: AnswerCandidate[]; skipped: SkippedQuestion[]; trusted?: AnsweredType[] }
  | { ok: false; error: string };

/** background 经端口发回的消息：等待中的进度（收到的字数），和最后的结果 */
export type AnswerPortMessage = { type: 'progress'; chars: number } | { type: 'done'; reply: AnswerReply };

export async function sendMessage(message: Message): Promise<Reply> {
  const reply = (await browser.runtime.sendMessage(message)) as Reply | undefined;
  return reply ?? { ok: false, error: 'no reply from the background script' };
}
