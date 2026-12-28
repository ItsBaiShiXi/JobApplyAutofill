// 页内浮层（原生 DOM，挂在 createShadowRootUi 的 Shadow DOM 里，样式在 lib/overlay/overlay.css）。
// 右下角一个 Autofill 按钮；面板是非模态的 <dialog popover="manual">：在 top layer 里，不挡页面操作，
// 也不会点外面就关掉。页面加载完自动打开一次；表单嵌在公司官网的 iframe 里时（embedded）不自动打开，
// 按钮和面板改到露出来的那一块的右上角，跟着页面滚（followVisible.ts）：这种 iframe 被撑得和内容一样高，右下角在表单末尾。面板里有岗位、简历下拉（默认自动挑的那份 + 理由）、Fill、高亮开关、结果统计，
// 以及没填的题和填了的敏感题列表（点一下滚到那道题）。Fill 之后剩下的题问 Claude，候选答案在 Review 里（review.ts）。
// 只填，不提交：这里没有任何点击 Submit / Next 的代码，也不能加。
// 按钮只认真实的点击（isTrusted）：Shadow DOM 是 open 的，页面脚本摸得到按钮，不能让它替我点 Fill 读走 profile。

import type { AtsAdapter, FieldDescriptor, JobMeta } from '@/lib/adapters/types';
import { pickResume, type ResumeChoice } from '@/lib/docs/pickResume';
import { agreeTo, currentValue, fillForm, type FieldResult, type FillReport } from '@/lib/fill/fillForm';
import { toFillRecord, type LlmAnswerRecord } from '@/lib/fill/record';
import { answersToLearn, type LearnResult } from '@/lib/learn/learn';
import type { AskOptions } from '@/lib/llm/ask';
import { matchField } from '@/lib/mapping/fieldMatcher';
import type { AnswerReply, AnswerRequest, CompanyHistory, Message, Reply } from '@/utils/messages';
import type { Profile } from '@/utils/profile';
import type { DocMeta } from '@/utils/storage';
import { createH, onTrustedClick, type OverlayEnv } from './dom';
import { followVisible } from './followVisible';
import { createHighlighter, highlightTarget, type HighlightEntry } from './highlight';
import { createReview, type AppliedAnswer } from './review';
import { companyNotes, entryNotes, fieldTip, fillSummary, resultSections, resumeHint, resumeNote, type Note } from './text';

export type { OverlayEnv };

export type ProfileLoad = { ok: true; profile: Profile } | { ok: false; reason: string };

export type OverlayDeps = {
  adapter: AtsAdapter;
  /** 申请表所在的页面 */
  doc: Document;
  /** 申请表在别的网站的 iframe 里（公司官网内嵌） */
  embedded?: boolean;
  env: OverlayEnv;
  loadProfile(): Promise<ProfileLoad>;
  listResumes(): Promise<DocMeta[]>;
  /** 读出简历文件；找不到返回 undefined */
  loadResume(id: string): Promise<File | undefined>;
  send(message: Message): Promise<Reply>;
  /** 经 background 问 Claude（lib/llm/ask.ts）；API key 不经过页面 */
  ask(request: AnswerRequest, options: AskOptions): Promise<AnswerReply>;
  /** 设置里的“自动同意”：必答的确认类同意题（AI 政策、隐私声明）由 Fill 选“同意”；仲裁协议不算 */
  autoAgree(): Promise<boolean>;
  /** 开始填了（我点 Fill、快捷键）：多步表单（Workday）靠它决定下一步要不要自动再填 */
  onFill?(): void;
  /** 填完了（还没问 Claude）：自动存页面时把这次的问题一起存下来（lib/capture/） */
  onReport?(report: FillReport): void;
};

export type Overlay = {
  remove(): void;
  /**
   * 快捷键 Alt+Shift+F（background 转来的，页面发不出）：打开面板（不抢焦点）、读好资料、按 Fill，
   * 和我点 Fill 一样（剩下的题照样问 Claude）
   */
  pressFill(): Promise<void>;
  /**
   * 从队列打开的岗位（background 说的 autoFill）：不等我点，自己按一次 Fill。我已经按过、没有 profile，
   * 或者有该我先看的提醒（这个岗位交过、同一家公司投得太多）就不动
   */
  fillIfQueued(): Promise<void>;
  /** 宿主被页面拿掉又挂回去之后调用：popover 被移出文档时浏览器会关掉它，我没关过就重新打开 */
  reattached(): void;
  /** 正在填、正在点开下拉读选项、或者正在写 Claude 的答案：这时页面上展开的列表不是我点开的 */
  busy(): boolean;
  /** 我点 Next / Submit 的当下：我自己填了、改了哪些题（lib/learn/learn.ts）；profile 还没读好返回 undefined */
  answersToLearn(): LearnResult | undefined;
};

type State = {
  job: JobMeta;
  profile: ProfileLoad | undefined; // undefined = 还在读
  resumes: DocMeta[];
  choice: ResumeChoice | undefined;
  chosenByMe: boolean; // 我手动改过下拉框
  autoFill: boolean; // 从队列打开的，不用等我点 Fill
  busy: boolean;
  report: FillReport | undefined;
  error: string | undefined;
  recordError: string | undefined;
  /** 答案存不进答案库的原因 */
  libraryError: string | undefined;
  /** 这一页写进去的 Claude 答案（按题目），记进投递记录；再点 Fill 也保留 */
  llmAnswers: Map<string, LlmAnswerRecord>;
  /** 投递记录里这个岗位交过没有、同一家公司最近投了哪些（经 background 查）；问不到 = undefined */
  history: CompanyHistory | undefined;
};

export function mountOverlay(container: HTMLElement, deps: OverlayDeps): Overlay {
  const { adapter, doc, env } = deps;
  const ui = container.ownerDocument;
  const highlighter = createHighlighter(doc, (fn, ms) => env.setTimeout(fn, ms));
  const state: State = {
    job: adapter.getJobMeta(doc),
    profile: undefined,
    resumes: [],
    choice: undefined,
    chosenByMe: false,
    autoFill: false,
    busy: false,
    report: undefined,
    error: undefined,
    recordError: undefined,
    libraryError: undefined,
    llmAnswers: new Map(),
    history: undefined,
  };

  const h = createH(ui);
  /** 只响应真实的点击，见文件开头 */
  const onClick = (el: HTMLElement, handler: () => void) => onTrustedClick(env, el, handler);

  // ---------- 结构 ----------

  const launcher = h('button', { type: 'button', class: 'launcher' }, 'Autofill');
  const titleId = 'apply-autofill-title';
  const close = h('button', { type: 'button', class: 'icon', 'aria-label': 'Close Autofill panel' }, '✕');
  const job = h('p', { class: 'job' });
  // 这个岗位已经交过 / 同一家公司最近投得太多（lib/queue/companyHistory.ts）
  const companyWarn = h('div', { class: 'warn company', hidden: '' });
  const resumeSelect = h('select', { id: 'apply-autofill-resume' });
  const resumeHintEl = h('p', { class: 'hint', id: 'apply-autofill-resume-hint' });
  resumeSelect.setAttribute('aria-describedby', resumeHintEl.id);
  const profileText = h('p');
  const openSettingsButton = h('button', { type: 'button' }, 'Open Settings');
  const profileWarn = h('div', { class: 'warn' }, profileText, openSettingsButton);
  // 点开面板时焦点落在主操作上：打开前才加 autofocus（下面的 beforetoggle）
  const fillButton = h('button', { type: 'button', class: 'primary' }, 'Fill');
  const highlightBox = h('input', { type: 'checkbox' });
  const status = h('p', { role: 'status', class: 'status' });
  const notes = h('div', { class: 'notes' });
  // 仲裁协议：从不自动同意，列在这里，我读过以后点一下才同意（2026-12-20 决定）
  const agreements = h('section', { class: 'agreements', hidden: '' });
  const lists = h('div', { class: 'lists' });
  const review = createReview({
    h,
    env,
    ask: deps.ask,
    jumpTo: (field) => void jumpTo(field),
    openSettings,
    applied,
  });

  const panel = h(
    'dialog',
    { class: 'panel', popover: 'manual', 'aria-labelledby': titleId },
    h('header', {}, h('h2', { id: titleId }, 'Apply Autofill'), close),
    job,
    companyWarn,
    h('div', { class: 'field' }, h('label', { for: resumeSelect.id }, 'Resume'), resumeSelect, resumeHintEl),
    profileWarn,
    h('div', { class: 'actions' }, fillButton, h('label', { class: 'check' }, highlightBox, 'Highlight fields')),
    status,
    notes,
    agreements,
    review.el,
    lists,
    h('p', { class: 'footnote' }, 'Autofill never submits. Check every answer, then submit yourself.'),
  );
  launcher.popoverTargetElement = panel; // 自带 aria-expanded
  const root = h('div', { class: deps.embedded ? 'overlay embedded' : 'overlay' }, launcher, panel);
  container.append(root);
  let stopFollowing: (() => void) | undefined;
  if (deps.embedded) {
    const probe = h('div', { class: 'probe', 'aria-hidden': 'true' });
    root.prepend(probe);
    stopFollowing = followVisible(env, root, probe);
  }

  // ---------- 显示 ----------

  function noteEl(note: Note): HTMLParagraphElement {
    return h('p', { class: note.warn ? 'note warn-text' : 'note' }, note.text);
  }

  function renderResumes(): void {
    const keep = state.chosenByMe ? resumeSelect.value : undefined;
    const options = state.resumes.map((d) => {
      const option = h('option', { value: d.id }, d.fileName);
      if (d.tags.length > 0) option.append(` (${d.tags.join(', ')})`);
      return option;
    });
    resumeSelect.replaceChildren(h('option', { value: '' }, 'No resume'), ...options);
    const ids = new Set(state.resumes.map((d) => d.id));
    resumeSelect.value = keep !== undefined && (keep === '' || ids.has(keep)) ? keep : (state.choice?.id ?? '');
    renderResumeHint();
  }

  function renderResumeHint(): void {
    const note = state.chosenByMe
      ? { text: 'Chosen by you.', warn: false }
      : resumeHint(state.choice, state.resumes.length);
    resumeHintEl.textContent = note.text;
    resumeHintEl.classList.toggle('warn-text', note.warn);
  }

  function render(): void {
    const { title, company } = state.job;
    job.replaceChildren(h('strong', {}, title || 'Untitled job'), company ? ` at ${company}` : '');
    renderCompanyWarn();

    const profile = state.profile;
    profileWarn.hidden = profile === undefined || profile.ok;
    if (profile && !profile.ok) profileText.textContent = profile.reason;
    fillButton.disabled = state.busy || !profile?.ok;
    fillButton.textContent = state.busy ? 'Filling…' : state.report ? 'Fill again' : 'Fill';
    resumeSelect.disabled = state.busy;

    if (state.busy) status.textContent = 'Filling…';
    else if (state.error) status.textContent = `Fill stopped: ${state.error}`;
    else if (state.report) status.textContent = fillSummary(state.report);
    else status.textContent = '';
    status.classList.toggle('warn-text', state.error !== undefined);

    const report = state.busy ? undefined : state.report;
    const resume = report && resumeNote(report.resume, adapter.onStepChange !== undefined);
    notes.replaceChildren(
      ...(resume ? [noteEl(resume)] : []),
      ...entryNotes(report?.entries).map(noteEl),
      ...(state.recordError ? [noteEl({ text: `Not recorded: ${state.recordError}`, warn: true })] : []),
      ...(state.libraryError ? [noteEl({ text: `Answers not saved for next time: ${state.libraryError}`, warn: true })] : []),
    );
    lists.replaceChildren(...(report ? resultLists(report) : []));
    renderAgreements(report);
  }

  function renderCompanyWarn(): void {
    const company = companyNotes(state.job.company, state.history);
    companyWarn.hidden = company === undefined;
    companyWarn.replaceChildren(
      ...(company?.submitted ? [h('p', {}, company.submitted)] : []),
      ...(company?.recent
        ? [
            h('p', {}, company.recent.heading),
            h('ul', {}, ...company.recent.items.map((item) => h('li', {}, item))),
            h('p', { class: 'hint' }, company.recent.hint),
          ]
        : []),
    );
  }

  /** 还没同意的仲裁协议：可以点过去读原文，再一键同意 */
  function renderAgreements(report: FillReport | undefined): void {
    const pending = report?.fields.filter((r) => r.status === 'unfilled' && r.consent === 'arbitration') ?? [];
    agreements.hidden = pending.length === 0;
    if (pending.length === 0) {
      agreements.replaceChildren();
      return;
    }
    const items = pending.map((r) => {
      const button = h('button', { type: 'button', class: 'jump' }, h('span', { class: 'label' }, r.field.label || '(no label)'));
      if (r.field.required) button.append(h('span', { class: 'tag' }, 'required'));
      // 点了同意但没写进去：说为什么
      if (r.reason && !r.reason.startsWith('arbitration agreement')) button.append(h('span', { class: 'detail' }, r.reason));
      onClick(button, () => void jumpTo(r.field));
      return h('li', {}, button);
    });
    const agree = h(
      'button',
      { type: 'button', class: 'primary' },
      pending.length === 1 ? 'Agree to this arbitration agreement' : `Agree to all ${pending.length} arbitration agreements`,
    );
    onClick(agree, () => void agreeToArbitration(agree));
    agreements.replaceChildren(
      h('h3', {}, `Arbitration agreements (${pending.length})`),
      h('p', { class: 'note' }, 'Agreeing means disputes go to private arbitration instead of a court. Read them on the page first.'),
      h('ul', {}, ...items),
      agree,
    );
  }

  /** 我点了“同意”：把列出来的仲裁协议都选上“同意”，结果、高亮、投递记录跟着更新 */
  async function agreeToArbitration(button: HTMLButtonElement): Promise<void> {
    const report = state.report;
    if (!report || state.busy) return;
    button.disabled = true;
    button.textContent = 'Agreeing…';
    try {
      const done = new Map<Element, FieldResult>();
      for (const r of report.fields) {
        if (r.status === 'unfilled' && r.consent === 'arbitration') done.set(r.field.el, await agreeTo(r.field, { signal: env.signal }));
      }
      report.fields = report.fields.map((r) => done.get(r.field.el) ?? r);
    } catch (err) {
      if (env.signal.aborted) return;
      console.error('[autofill] agreeing failed', err);
      state.error = err instanceof Error ? err.message : String(err);
    }
    if (env.signal.aborted) return;
    render();
    applyHighlight();
    // 按钮跟着重画掉了：焦点放回主操作上，别掉到页面上
    if (!button.isConnected) fillButton.focus({ preventScroll: true });
    state.recordError = await record(report, filledWith);
    if (!env.signal.aborted) render();
  }

  function resultLists(report: FillReport): HTMLElement[] {
    return resultSections(report).map((s) => section(s.title, s.results, s.detail));
  }

  function section(title: string, results: FieldResult[], detail: (r: FieldResult) => string): HTMLElement {
    const items = results.map((r) => {
      const button = h('button', { type: 'button', class: 'jump' }, h('span', { class: 'label' }, r.field.label || '(no label)'));
      if (r.field.required) button.append(h('span', { class: 'tag' }, 'required'));
      const text = detail(r);
      if (text) button.append(h('span', { class: 'detail' }, text));
      onClick(button, () => void jumpTo(r.field));
      return h('li', {}, button);
    });
    return h('section', {}, h('h3', {}, `${title} (${results.length})`), h('ul', {}, ...items));
  }

  // ---------- 高亮和跳转 ----------

  function highlightEntries(): HighlightEntry[] {
    if (state.report) {
      return state.report.fields.map((r) => ({
        field: r.field,
        state: r.answered ? 'answered' : r.status,
        tip: fieldTip(r.field.label, r.answered ? 'answered' : r.status, { key: r.match?.key, reason: r.reason, auto: r.auto }),
      }));
    }
    // 还没 Fill：只标出认出来的题，和规则会把它当成哪个 profile key
    const profile = state.profile?.ok ? state.profile.profile : undefined;
    return adapter.collectFields(doc).map((field) => {
      const key = (profile && matchField(field, profile)?.key) ?? field.profileKey;
      return { field, state: 'found', tip: fieldTip(field.label, 'found', { key }) };
    });
  }

  function applyHighlight(): void {
    if (highlightBox.checked) highlighter.show(highlightEntries());
    else highlighter.clear();
  }

  let jumpRound = 0;
  async function jumpTo(field: FieldDescriptor): Promise<void> {
    if (!field.el.isConnected) return;
    const round = ++jumpRound;
    const reduceMotion = doc.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches ?? false;
    // Chrome 150+ 的 scrollIntoView 返回滚动结束的 Promise；旧版本返回 undefined，直接往下走
    const scrolled: unknown = highlightTarget(field).scrollIntoView({
      behavior: reduceMotion ? 'instant' : 'smooth',
      block: 'center',
    });
    if (scrolled instanceof Promise) await scrolled.catch(() => undefined);
    if (round !== jumpRound || env.signal.aborted) return; // 滚动途中又点了别的题
    const focusable = field.inputs?.[0] ?? field.el;
    if (focusable instanceof HTMLElement) focusable.focus({ preventScroll: true });
    highlighter.flash(field);
  }

  // ---------- 读资料、Fill ----------

  async function refresh(): Promise<void> {
    if (state.busy) return;
    const { company } = adapter.getJobMeta(doc);
    const [profile, docs, queued, history] = await Promise.all([
      deps.loadProfile(),
      deps.listResumes(),
      queueInfo(),
      companyHistory(company),
    ]);
    if (env.signal.aborted || state.busy) return;
    state.job = adapter.getJobMeta(doc);
    state.profile = profile;
    state.history = history;
    state.autoFill = queued.autoFill === true;
    state.resumes = docs.filter((d) => d.kind === 'resume');
    state.choice = pickResume(state.resumes, { title: state.job.title, ...(queued.resumeId ? { resumeId: queued.resumeId } : {}) });
    renderResumes();
    render();
  }

  /** 队列里给这个岗位指定的简历、要不要自动 Fill（经 background 查）；问不到就当没指定：按标题挑简历，等我点 Fill */
  async function queueInfo(): Promise<{ resumeId?: string; autoFill?: boolean }> {
    try {
      const reply = await deps.send({ type: 'queuedResume', url: doc.location.href });
      return reply.ok ? reply : {};
    } catch {
      return {};
    }
  }

  /** 这个岗位交过没有、同一家公司最近投了几个（经 background 查投递记录）；问不到就不提醒 */
  async function companyHistory(company: string): Promise<CompanyHistory | undefined> {
    try {
      const reply = await deps.send({ type: 'companyHistory', url: doc.location.href, company: company.slice(0, 300) });
      return reply.ok ? reply.history : undefined;
    } catch {
      return undefined;
    }
  }

  /** 这次 Fill 用的简历（之后下拉框可能被我改了） */
  let filledWith = '';

  async function fill(): Promise<void> {
    if (state.busy) return;
    deps.onFill?.();
    state.busy = true;
    state.error = undefined;
    state.recordError = undefined;
    state.libraryError = undefined;
    review.reset();
    render();
    try {
      const profile = await deps.loadProfile();
      state.profile = profile;
      if (!profile.ok) return;
      const resumeId = resumeSelect.value;
      filledWith = resumeId;
      const resume = resumeId ? await deps.loadResume(resumeId) : undefined;
      if (resumeId && !resume) throw new Error(`resume "${resumeId}" is gone: upload it again in Settings`);

      // 读不出设置就当没开：宁可不自动同意
      const autoAgree = await deps.autoAgree().catch(() => false);
      const report = await fillForm(adapter, doc, { profile: profile.profile, resume, signal: env.signal, autoAgree });
      state.report = report;
      deps.onReport?.(report);
      console.info(
        '[autofill] filled',
        fillSummary(report),
        report.fields.map((r) => ({ label: r.field.label, status: r.status, key: r.match?.key, reason: r.reason })),
      );
      state.recordError = await record(report, resumeId);
    } catch (err) {
      if (env.signal.aborted) return;
      console.error('[autofill] fill failed', err);
      state.error = err instanceof Error ? err.message : String(err);
    } finally {
      state.busy = false;
      if (!env.signal.aborted) {
        render();
        applyHighlight();
      }
    }
    // 剩下的题问 Claude（没填上的必填文字题和选择题）；问的时候面板照常可用
    if (state.report && !state.error && !env.signal.aborted) {
      void review.start({ results: state.report.fields, job: requestJob(), ...(filledWith ? { resumeId: filledWith } : {}) });
    }
  }

  /** 发给 Claude 的岗位信息（按 AnswerRequestSchema 的长度上限截断） */
  function requestJob(): AnswerRequest['job'] {
    const { company, title, location, jdText } = state.job;
    return {
      url: doc.location.href,
      company: company.slice(0, 300),
      title: title.slice(0, 300),
      ...(location ? { location: location.slice(0, 300) } : {}),
      ...(jdText ? { jdText: jdText.slice(0, 100_000) } : {}),
    };
  }

  /** Review 里的答案写进页面了：结果列表、高亮、投递记录跟着更新 */
  function applied(answers: AppliedAnswer[]): void {
    const report = state.report;
    if (!report) return;
    const byEl = new Map(answers.map((a) => [a.field.el, a]));
    report.fields = report.fields.map((r) => {
      const answer = byEl.get(r.field.el);
      if (!answer) return r;
      const { reason: _reason, ...rest } = r;
      return { ...rest, status: 'filled', value: answer.value, answered: true, ...(answer.auto ? { auto: true } : {}) };
    });
    for (const a of answers) {
      const { candidate } = a;
      state.llmAnswers.set(a.field.label, {
        question: a.field.label,
        answer: a.value,
        type: candidate.sensitive ? 'sensitive' : candidate.type,
        confidence: candidate.confidence,
        edited: a.edited,
        ...(a.auto ? { auto: true } : {}),
      });
    }
    render();
    applyHighlight();
    void record(report, filledWith).then((error) => {
      state.recordError = error;
      if (!env.signal.aborted) render();
    });
    void saveToLibrary(answers.filter((a) => a.save)).then((error) => {
      state.libraryError = error;
      if (!env.signal.aborted) render();
    });
  }

  /**
   * 我点 Next / Submit 时：Claude 答的、写进页面以后我又改掉的，投递记录里记成改过。
   * 按题型放不放开自动写（lib/llm/trust.ts）靠它，不然直接写进去的永远算“没改过”
   */
  function noteEditedAnswers(): void {
    const report = state.report;
    if (!report || state.busy) return;
    const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
    let changed = false;
    for (const r of report.fields) {
      const answer = r.answered && r.field.el.isConnected ? state.llmAnswers.get(r.field.label) : undefined;
      if (!answer) continue;
      const now = currentValue(r.field) ?? '';
      if (squash(now) === squash(r.value ?? '') || (answer.edited && answer.answer === now)) continue;
      state.llmAnswers.set(r.field.label, { ...answer, answer: now, edited: true });
      changed = true;
    }
    if (changed) void record(report, filledWith);
  }

  /** 存进答案库（经 background 写进 profile.answers）；返回出错原因 */
  async function saveToLibrary(answers: AppliedAnswer[]): Promise<string | undefined> {
    if (answers.length === 0) return undefined;
    try {
      const reply = await deps.send({
        type: 'saveAnswers',
        url: doc.location.href,
        answers: answers.slice(0, 60).map((a) => ({
          label: a.field.label.slice(0, 2000),
          ...(a.field.description ? { description: a.field.description.slice(0, 4000) } : {}),
          answer: a.value.slice(0, 20_000),
        })),
      });
      if (reply.ok) return undefined;
      console.warn('[autofill] answers not saved', reply.error);
      return reply.error;
    } catch (err) {
      console.warn('[autofill] answers not saved', err);
      return err instanceof Error ? err.message : String(err);
    }
  }

  function openSettings(): void {
    void deps.send({ type: 'openOptions' }).catch(() => undefined);
  }

  /** 投递记录经 background 写入；返回出错原因 */
  async function record(report: FillReport, resumeId: string): Promise<string | undefined> {
    state.job = adapter.getJobMeta(doc);
    const message: Message = {
      type: 'recordFill',
      record: toFillRecord(
        report,
        { url: doc.location.href, ats: adapter.id, meta: state.job, resumeId, step: adapter.stepName?.(doc) },
        [...state.llmAnswers.values()],
      ),
    };
    try {
      const reply = await deps.send(message);
      if (reply.ok) return undefined;
      console.warn('[autofill] fill not recorded', reply.error);
      return reply.error;
    } catch (err) {
      console.warn('[autofill] fill not recorded', err);
      return err instanceof Error ? err.message : String(err);
    }
  }

  // ---------- 事件 ----------

  // 面板该关着：我关掉的，或者内嵌在 iframe 里、还没点开过
  let keepClosed = deps.embedded === true;
  onClick(close, () => {
    keepClosed = true;
    panel.hidePopover();
  });
  // Autofill 按钮的点击监听先于它切换面板：这时面板开着，就是要关
  onClick(launcher, () => {
    keepClosed = panel.matches(':popover-open');
  });
  onClick(fillButton, () => void fill());
  onClick(openSettingsButton, openSettings);
  env.addEventListener(highlightBox, 'change', applyHighlight);
  env.addEventListener(resumeSelect, 'change', () => {
    state.chosenByMe = true;
    renderResumeHint();
  });
  // dialog 打开时浏览器按 autofocus 移焦点。不能一直带着：带 autofocus 的元素一插进别的网站的 iframe，
  // Chrome 就报 “Blocked autofocusing…”，记在扩展的错误页上
  env.addEventListener(panel, 'beforetoggle', (event: Event) => {
    fillButton.toggleAttribute('autofocus', (event as ToggleEvent).newState === 'open');
  });
  // 每次打开面板都重新读 profile 和简历：可能刚在 Settings 里改过
  env.addEventListener(panel, 'toggle', (event: Event) => {
    fillButton.removeAttribute('autofocus'); // 焦点已经移好了；页面把浮层拿掉再挂回去时不能带着
    if ((event as ToggleEvent).newState === 'open') void refresh();
  });

  /**
   * 页面加载完自动打开一次，但不抢焦点：dialog 打开时浏览器会把焦点移进来，
   * 这不是我点开的，焦点还给页面原来的元素（没有就清掉）
   */
  function openWithoutFocus(): void {
    const previous = doc.activeElement;
    panel.showPopover(); // 触发 toggle → refresh
    if (previous instanceof HTMLElement && previous !== doc.body) {
      previous.focus({ preventScroll: true }); // 本来就在那儿，不需要滚动
      return;
    }
    const root = panel.getRootNode();
    const focused = root instanceof ShadowRoot ? root.activeElement : doc.activeElement;
    if (focused instanceof HTMLElement && panel.contains(focused)) focused.blur();
  }

  render();
  // 不自动打开时也先读好 profile 和简历：Fill 在读完之前是禁用的，第一次点开时焦点会落到别的按钮上
  if (keepClosed) void refresh();
  else openWithoutFocus();
  return {
    remove() {
      stopFollowing?.();
      highlighter.remove();
      container.replaceChildren();
    },
    busy: () => state.busy || review.busy(),
    answersToLearn() {
      noteEditedAnswers();
      const profile = state.profile;
      if (!profile?.ok) return undefined;
      return answersToLearn({ fields: adapter.collectFields(doc), report: state.report, profile: profile.profile, job: state.job });
    },
    reattached() {
      if (!keepClosed && panel.isConnected && !panel.matches(':popover-open')) openWithoutFocus();
    },
    async fillIfQueued() {
      if (state.busy || state.report) return;
      await refresh();
      // refresh 是异步的：这中间我可能自己点了 Fill
      if (!state.autoFill || state.busy || state.report || !state.profile?.ok) return;
      if (companyNotes(state.job.company, state.history)) {
        console.log('[autofill] from the queue, but there is a warning to read first: not filling by itself');
        return;
      }
      console.log('[autofill] opened from the queue: filling');
      keepClosed = false;
      if (!panel.matches(':popover-open')) openWithoutFocus();
      await fill();
    },
    async pressFill() {
      keepClosed = false;
      if (!panel.matches(':popover-open')) openWithoutFocus();
      await refresh(); // 打开面板触发的那次 refresh 是异步的：等资料（简历下拉）读好再填
      await fill();
    },
  };
}
