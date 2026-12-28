// background 的消息处理：只接受本扩展发来的、格式对的、记录的是发送页面自己这个岗位的消息；
// popup 的 “Fill this page” 注入 Generic 兜底，之后只收那个标签页、那个网站的投递记录。
// 答案库（saveAnswers）同样只收发送页面自己这个岗位的；同意类、薪资题不存。
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { forgetTab } from '@/lib/background/fillPage';
import { handleMessage } from '@/lib/background/handleMessage';
import { getApplication, resetDbConnectionForTests } from '@/utils/db';
import { MessageSchema, type FillRecord } from '@/utils/messages';
import { profileItem } from '@/utils/storage';
import { testProfile } from './testProfile';

const JOB = 'https://job-boards.greenhouse.io/acme/jobs/123';
const EMBED = 'https://job-boards.greenhouse.io/embed/job_app?for=acme&token=123&validityToken=abc';

const record = (overrides: Partial<FillRecord> = {}): FillRecord => ({
  url: JOB,
  company: 'Acme',
  title: 'Robotics Engineer',
  ats: 'greenhouse',
  resumeId: 'resume-robotics',
  filledFields: 12,
  unfilledLabels: ['What are your salary expectations?'],
  llmAnswers: [],
  status: 'filled',
  ...overrides,
});

const from = (url: string, id: string = fakeBrowser.runtime.id): Browser.runtime.MessageSender => ({ id, url });

beforeEach(async () => {
  fakeBrowser.reset();
  await resetDbConnectionForTests();
  globalThis.indexedDB = new IDBFactory();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('handleMessage: recordFill', () => {
  it('upserts the application for the page that sent it', async () => {
    expect(await handleMessage({ type: 'recordFill', record: record() }, from(JOB))).toEqual({ ok: true });
    expect(await getApplication(JOB)).toMatchObject({ company: 'Acme', filledFields: 12, status: 'filled' });

    // 再点一次 Fill：同一条记录更新，不新增
    await handleMessage({ type: 'recordFill', record: record({ filledFields: 14 }) }, from(JOB));
    expect(await getApplication(JOB)).toMatchObject({ filledFields: 14 });
  });

  it('accepts the embedded iframe of the same job', async () => {
    const reply = await handleMessage({ type: 'recordFill', record: record({ url: EMBED }) }, from(EMBED));
    expect(reply).toEqual({ ok: true });
    expect(await getApplication(JOB)).toMatchObject({ url: EMBED });
  });

  it('accepts another job on the same site: after in-site navigation the sender URL is stale', async () => {
    const next = 'https://job-boards.greenhouse.io/acme/jobs/456';
    const reply = await handleMessage({ type: 'recordFill', record: record({ url: next }) }, from(JOB));
    expect(reply).toEqual({ ok: true });
    expect(await getApplication(next)).toMatchObject({ url: next });
  });

  it('refuses a record for another site, or from a page that is not an ATS', async () => {
    const lever = 'https://jobs.lever.co/acme/abc-123';
    expect(await handleMessage({ type: 'recordFill', record: record({ url: lever }) }, from(JOB))).toMatchObject({
      ok: false,
    });
    const evil = 'https://evil.example.com/acme/jobs/123';
    expect(await handleMessage({ type: 'recordFill', record: record({ url: evil }) }, from(evil))).toMatchObject({
      ok: false,
    });
    expect(await handleMessage({ type: 'recordFill', record: record() }, from(evil))).toMatchObject({ ok: false });
    // origin 优先于 url（Chrome 两个都给）
    const spoofed = { id: fakeBrowser.runtime.id, url: JOB, origin: 'https://evil.example.com' };
    expect(await handleMessage({ type: 'recordFill', record: record() }, spoofed)).toMatchObject({ ok: false });
    expect(await handleMessage({ type: 'recordFill', record: record() }, { id: fakeBrowser.runtime.id })).toMatchObject({
      ok: false,
    });
    expect(await getApplication(JOB)).toBeUndefined();
    expect(await getApplication(lever)).toBeUndefined();
  });

  it('refuses messages from other extensions', async () => {
    const reply = await handleMessage({ type: 'recordFill', record: record() }, from(JOB, 'another-extension'));
    expect(reply).toEqual({ ok: false, error: 'message from another extension' });
    expect(await getApplication(JOB)).toBeUndefined();
  });

  it('refuses malformed messages, including a page trying to mark a job submitted', async () => {
    const bad = [
      undefined,
      'recordFill',
      { type: 'deleteEverything' },
      { type: 'recordFill' },
      { type: 'recordFill', record: { ...record(), status: 'submitted' } },
      { type: 'recordFill', record: { ...record(), filledFields: -1 } },
      { type: 'recordFill', record: { ...record(), url: 'not a url' } },
      { type: 'confirmationPage' },
      { type: 'confirmationPage', url: 'not a url' },
    ];
    for (const message of bad) {
      expect(await handleMessage(message, from(JOB))).toEqual({ ok: false, error: 'malformed message' });
    }
    expect(await getApplication(JOB)).toBeUndefined();
  });
});

describe('handleMessage: openOptions', () => {
  it('opens the settings page', async () => {
    await profileItem.setValue(testProfile()); // 没有 profile 时打开的是向导（profileDraft.test.ts）
    const open = vi.spyOn(fakeBrowser.runtime, 'openOptionsPage').mockResolvedValue(undefined);
    expect(await handleMessage({ type: 'openOptions' }, from(JOB))).toEqual({ ok: true });
    expect(open).toHaveBeenCalledOnce();
  });
});

describe('MessageSchema', () => {
  it('drops unknown keys instead of passing them to the database', () => {
    const parsed = MessageSchema.parse({ type: 'recordFill', record: { ...record(), submittedAt: 1, id: 'x' } });
    expect(parsed.type === 'recordFill' && Object.keys(parsed.record)).not.toContain('submittedAt');
  });
});

describe('handleMessage: fillPage (the popup\'s "Fill this page")', () => {
  const TAB = 7;
  const SITE = 'https://apply.workable.com';
  const GENERIC_JOB = `${SITE}/acme/j/ABC123/apply/`;
  const popup = (): Browser.runtime.MessageSender => ({ id: fakeBrowser.runtime.id, url: fakeBrowser.runtime.getURL('/popup.html') });
  /** 招聘网站上的 content script（带标签页） */
  const page = (url: string, tabId = TAB): Browser.runtime.MessageSender => ({
    id: fakeBrowser.runtime.id,
    url,
    tab: { id: tabId } as Browser.tabs.Tab,
  });
  const inject = (results: unknown[]) =>
    vi
      .spyOn(fakeBrowser.scripting, 'executeScript')
      // executeScript 有回调和 Promise 两种重载，类型推断落在回调那种（返回 void）上
      .mockResolvedValue(results.map((result, frameId) => ({ frameId, result, documentId: `doc-${frameId}` })) as never);

  it('injects the generic content script into every frame of the tab', async () => {
    const execute = inject([{ status: 'mounted', origin: SITE }, { status: 'no-form' }]);
    expect(await handleMessage({ type: 'fillPage', tabId: TAB }, popup())).toEqual({ ok: true, page: 'mounted' });
    expect(execute).toHaveBeenCalledWith({ target: { tabId: TAB, allFrames: true }, files: ['/content-scripts/generic.js'] });
  });

  it('reports a supported ATS, or a page without a form', async () => {
    vi.spyOn(fakeBrowser.tabs, 'sendMessage').mockResolvedValueOnce(undefined as never); // 浮层的脚本在，还没有申请表
    inject([{ status: 'supported' }, { status: 'no-form' }]);
    expect(await handleMessage({ type: 'fillPage', tabId: TAB }, popup())).toEqual({ ok: true, page: 'supported' });
    inject([{ status: 'no-form' }]);
    expect(await handleMessage({ type: 'fillPage', tabId: TAB }, popup())).toEqual({ ok: true, page: 'no-form' });
  });

  it('ignores frame results that are not what the script returns', async () => {
    inject(['mounted', { status: 'mounted' }, null, { status: 'mounted', origin: 1 }]);
    expect(await handleMessage({ type: 'fillPage', tabId: TAB }, popup())).toEqual({ ok: true, page: 'no-form' });
  });

  it('says why when Chrome refuses (chrome:// pages, the Web Store)', async () => {
    vi.spyOn(fakeBrowser.scripting, 'executeScript').mockRejectedValue(new Error('Cannot access a chrome:// URL'));
    expect(await handleMessage({ type: 'fillPage', tabId: TAB }, popup())).toEqual({
      ok: false,
      error: 'Chrome does not let the extension run on this page (Cannot access a chrome:// URL)',
    });
  });

  it('only the extension\'s own pages can ask; a content script cannot', async () => {
    const execute = inject([{ status: 'mounted', origin: SITE }]);
    expect(await handleMessage({ type: 'fillPage', tabId: TAB }, page(GENERIC_JOB))).toEqual({
      ok: false,
      error: 'only the extension popup can ask for this',
    });
    expect(await handleMessage({ type: 'fillPage', tabId: -1 }, popup())).toEqual({ ok: false, error: 'malformed message' });
    expect(execute).not.toHaveBeenCalled();
  });

  it('records fills only from the site where the panel was put, in that tab, until the tab closes', async () => {
    const generic = record({ url: GENERIC_JOB, ats: 'generic', company: 'Acme' });
    // 还没点过 “Fill this page”：不是 ATS 的网站不收
    expect(await handleMessage({ type: 'recordFill', record: generic }, page(GENERIC_JOB))).toMatchObject({ ok: false });

    inject([{ status: 'mounted', origin: SITE }]);
    await handleMessage({ type: 'fillPage', tabId: TAB }, popup());
    expect(await handleMessage({ type: 'recordFill', record: generic }, page(GENERIC_JOB))).toEqual({ ok: true });
    expect(await getApplication('https://apply.workable.com/acme/j/ABC123')).toMatchObject({ ats: 'generic', company: 'Acme' });

    // 别的标签页、同一个标签页里的别的网站：不收
    expect(await handleMessage({ type: 'recordFill', record: generic }, page(GENERIC_JOB, 8))).toMatchObject({ ok: false });
    const other = record({ url: 'https://acme.breezy.hr/p/1/apply', ats: 'generic' });
    expect(await handleMessage({ type: 'recordFill', record: other }, page(other.url))).toMatchObject({ ok: false });

    await forgetTab(TAB);
    expect(await handleMessage({ type: 'recordFill', record: generic }, page(GENERIC_JOB))).toMatchObject({ ok: false });
  });
});

describe('handleMessage: saveAnswers (the answer library)', () => {
  const save = (answers: { label: string; description?: string; answer: string }[], url = JOB, sender = from(JOB)) =>
    handleMessage({ type: 'saveAnswers', url, answers }, sender);

  it('merges the answers into the profile under the normalized question; consent and salary are never saved', async () => {
    await profileItem.setValue(
      testProfile((p) => {
        p.answers = { 'which office would you prefer': 'New York', 'are you over 18': 'Yes' };
      }),
    );
    const reply = await save([
      { label: 'Which office would you prefer? *', answer: ' Remote ' },
      { label: 'Have you ever been convicted of a felony?', answer: 'No' },
      { label: 'CONFLICT OF INTEREST', description: 'Have you worked for the U.S. government?', answer: 'No' },
      { label: 'I have read and agree to the arbitration agreement', answer: 'Yes' },
      { label: 'Agreement to Arbitrate', description: 'Please read the agreement below.', answer: 'I agree' },
      { label: 'What are your salary expectations?', answer: '$150,000' },
      { label: 'Why robots?', answer: '   ' },
      { label: '?', answer: 'x' },
    ]);
    expect(reply).toEqual({ ok: true });
    const profile = await profileItem.getValue();
    expect(profile?.answers).toEqual({
      'which office would you prefer': 'Remote',
      'are you over 18': 'Yes',
      'have you ever been convicted of a felony': 'No',
      'conflict of interest have you worked for the u s government': 'No',
    });
    expect(profile?.personal.firstName).toBe('Ada'); // 别的部分不动
  });

  it('only from the page the answers belong to', async () => {
    await profileItem.setValue(testProfile());
    const answers = [{ label: 'Which office would you prefer?', answer: 'Remote' }];
    const evil = 'https://evil.example.com/apply';
    for (const reply of [
      await save(answers, evil, from(evil)),
      await save(answers, 'https://jobs.lever.co/acme/1', from(JOB)),
      await save(answers, JOB, from(JOB, 'another-extension')),
      await save(answers, JOB, { id: fakeBrowser.runtime.id }),
    ]) {
      expect(reply).toMatchObject({ ok: false });
    }
    expect(await save(answers, evil, from(evil))).toEqual({
      ok: false,
      error: 'the answers do not belong to the page that sent them',
    });
    expect((await profileItem.getValue())?.answers).toEqual({});
  });

  it('needs a valid saved profile', async () => {
    const answers = [{ label: 'Which office would you prefer?', answer: 'Remote' }];
    expect(await save(answers)).toEqual({ ok: false, error: 'No profile yet: fill it in on the Settings page.' });
    await fakeBrowser.storage.local.set({ profile: { personal: 'not a profile' } });
    expect(await save(answers)).toEqual({ ok: false, error: 'The saved profile is invalid: fix it on the Settings page.' });
  });

  it.each([
    [[]],
    [[{ label: '', answer: 'x' }]],
    [[{ label: 'Q', answer: '' }]],
    [[{ label: 'Q', description: 'd'.repeat(4001), answer: 'x' }]],
    [Array.from({ length: 61 }, (_, i) => ({ label: `Q${i}`, answer: 'x' }))],
  ])('rejects a malformed list', async (answers) => {
    await profileItem.setValue(testProfile());
    expect(await save(answers)).toEqual({ ok: false, error: 'malformed message' });
  });
});
