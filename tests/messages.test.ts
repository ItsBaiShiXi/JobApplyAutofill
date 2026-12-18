// background 的消息处理：只接受本扩展发来的、格式对的、记录的是发送页面自己这个岗位的消息。
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { handleMessage } from '@/lib/background/handleMessage';
import { getApplication, resetDbConnectionForTests } from '@/utils/db';
import { MessageSchema, type FillRecord } from '@/utils/messages';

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
    ];
    for (const message of bad) {
      expect(await handleMessage(message, from(JOB))).toEqual({ ok: false, error: 'malformed message' });
    }
    expect(await getApplication(JOB)).toBeUndefined();
  });
});

describe('handleMessage: openOptions', () => {
  it('opens the settings page', async () => {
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
