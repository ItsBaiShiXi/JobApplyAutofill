// 记下我自己填的答案，background 和 side panel 这边（utils/db.ts 的 learned、lib/background/learnAnswers.ts）：
// 存进扩展 IndexedDB 时怎么数次数、换了答案怎么办、存满了删哪些；background 收消息的规矩；数据库从第 2 版升上来。
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { handleMessage } from '@/lib/background/handleMessage';
import { onLearnedChange } from '@/lib/learn/changes';
import { MAX_LEARNED, type LearnedInput } from '@/lib/learn/learn';
import { answerKey } from '@/lib/mapping/rules';
import {
  getDb,
  listLearned,
  listPages,
  MAX_LEARNED_ANSWERS,
  putLearned,
  resetDbConnectionForTests,
  type LearnedEntry,
} from '@/utils/db';
import type { Message } from '@/utils/messages';
import { profileItem } from '@/utils/storage';
import { testProfile } from './testProfile';

beforeEach(async () => {
  fakeBrowser.reset();
  await resetDbConnectionForTests();
  globalThis.indexedDB = new IDBFactory(); // 每个测试一个全新的空数据库
});

const FAVORITE = 'What is your favorite programming language?';
const typed = (label: string, answer: string): LearnedInput => ({ label, answer, how: 'typed' });

describe('putLearned', () => {
  const entry = (answer: string, key = 'favorite'): LearnedEntry => ({ key, label: FAVORITE, answer, how: 'typed' });
  const at = (url: string, company = 'Acme') => ({ url, company });

  it('counts each application once and resets when the answer changes', async () => {
    expect(await putLearned([entry('TypeScript')], at('https://a.example/jobs/1?utm_source=x'), 1)).toBe(1);
    expect(await putLearned([entry('TypeScript')], at('https://a.example/jobs/1'), 2)).toBe(0); // 同一个岗位
    expect(await putLearned([entry('TypeScript')], at('https://b.example/jobs/2', 'Beta'), 3)).toBe(1);
    expect(await listLearned()).toEqual([
      expect.objectContaining({ answer: 'TypeScript', seen: 2, companies: ['Acme', 'Beta'], updatedAt: 3 }),
    ]);
    expect((await listLearned())[0]?.jobs).toHaveLength(2);

    expect(await putLearned([{ ...entry('Rust'), how: 'corrected', was: 'TypeScript' }], at('https://c.example/jobs/3', ''), 4)).toBe(1);
    expect(await listLearned()).toEqual([
      expect.objectContaining({ answer: 'Rust', how: 'corrected', was: 'TypeScript', seen: 1, companies: [], updatedAt: 4 }),
    ]);
  });

  it(`keeps the ${MAX_LEARNED_ANSWERS} seen most recently`, async () => {
    const entries = Array.from({ length: MAX_LEARNED_ANSWERS }, (_, i) => entry('a', `q${i}`));
    await putLearned(entries, at('https://a.example/1'), 1);
    await putLearned([entry('a', 'q0')], at('https://b.example/2'), 2); // q0 又出现了：最新
    await putLearned([entry('a', 'new')], at('https://c.example/3'), 3);
    const keys = (await listLearned()).map((a) => a.key);
    expect(keys).toHaveLength(MAX_LEARNED_ANSWERS);
    expect(keys.slice(0, 2)).toEqual(['new', 'q0']);
    expect(keys).not.toContain('q1'); // 最久没出现的那一条删了
  });
});

describe('handleMessage: learnAnswers', () => {
  const URL = 'https://job-boards.greenhouse.io/acme/jobs/1';
  const from = (url: string): Browser.runtime.MessageSender => ({ id: fakeBrowser.runtime.id, url });
  const message = (answers: Extract<Message, { type: 'learnAnswers' }>['answers']): Message => ({
    type: 'learnAnswers',
    url: URL,
    company: 'Acme',
    answers,
  });

  it('keeps new answers for review and tells the side panel', async () => {
    await profileItem.setValue(testProfile((p) => (p.answers = { [answerKey('Shirt size')]: 'M' })));
    let told = 0;
    const stop = onLearnedChange(() => told++);
    const reply = await handleMessage(
      message([
        typed(FAVORITE, '  TypeScript '),
        typed('Shirt size', 'M'), // 答案库里已经是这个
        typed('What is your favorite editor?', 'Vim'),
        typed('Have you ever been convicted of a felony?', 'No'), // 页面发来的也再挡一遍
        typed('What are your salary expectations?', '1'),
        typed('Do you require visa sponsorship?', 'No'),
        typed('Anything else?', '   '),
      ]),
      from(URL),
    );
    expect(reply).toEqual({ ok: true });
    expect((await listLearned()).map((a) => [a.label, a.answer]).sort()).toEqual([
      ['What is your favorite editor?', 'Vim'],
      [FAVORITE, 'TypeScript'],
    ]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    stop();
    expect(told).toBe(1);
    expect(await listPages()).toEqual([]); // 只记答案，不存页面
  });

  it('a different answer than the saved one is kept; works without a profile', async () => {
    expect(await handleMessage(message([typed('Shirt size', 'L')]), from(URL))).toEqual({ ok: true });
    await profileItem.setValue(testProfile((p) => (p.answers = { [answerKey(FAVORITE)]: 'Go' })));
    expect(await handleMessage(message([typed(FAVORITE, 'Rust')]), from(URL))).toEqual({ ok: true });
    expect((await listLearned()).map((a) => a.answer).sort()).toEqual(['L', 'Rust']);
  });

  it('refuses other sites and malformed messages', async () => {
    expect(await handleMessage(message([typed(FAVORITE, 'x')]), from('https://evil.example/apply'))).toMatchObject({ ok: false });
    const tooMany = Array.from({ length: MAX_LEARNED + 1 }, (_, i) => typed(`Q${i}`, 'x'));
    expect(await handleMessage(message(tooMany), from(URL))).toEqual({ ok: false, error: 'malformed message' });
    expect(await handleMessage(message([]), from(URL))).toEqual({ ok: false, error: 'malformed message' });
    const guessed = { label: FAVORITE, answer: 'x', how: 'guessed' as 'typed' };
    expect(await handleMessage(message([guessed]), from(URL))).toEqual({ ok: false, error: 'malformed message' });
    expect(await listLearned()).toEqual([]);
  });
});

describe('database upgrade', () => {
  it('adds the learned store to a version 2 database and keeps the saved pages', async () => {
    const v2 = await openDB('apply-autofill', 2, {
      upgrade(db) {
        db.createObjectStore('secrets');
        db.createObjectStore('queue', { keyPath: 'id' }).createIndex('status', 'status');
        const apps = db.createObjectStore('applications', { keyPath: 'id' });
        apps.createIndex('companyKey_createdAt', ['companyKey', 'createdAt']);
        apps.createIndex('status', 'status');
        db.createObjectStore('pages', { keyPath: 'id' }).createIndex('fingerprint', 'fingerprint');
        db.createObjectStore('pageHtml');
      },
    });
    await v2.put('pages', { id: 1, url: 'u', job: 'u', fingerprint: 'f', problems: [], savedAt: 1, exportedAt: 0 });
    v2.close();

    expect(await listPages()).toHaveLength(1);
    expect(await putLearned([{ key: 'k', label: 'Q', answer: 'A', how: 'typed' }], { url: 'https://a.example/1', company: '' })).toBe(1);
    expect((await getDb()).version).toBe(3);
  });
});
