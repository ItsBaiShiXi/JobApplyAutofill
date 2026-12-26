// @vitest-environment jsdom
// 经历 / 教育块对 profile 里的哪一条（lib/fill/entries.ts）：按公司 / 学校名字对，空块按顺序给，对不上的不动；
// 不够就点 Add，页面没加出来就停下说原因。
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EntrySection, FieldDescriptor } from '@/lib/adapters/types';
import { workday } from '@/lib/adapters/workday';
import { addEntryBlocks, assignBlocks, keyEntryField, MAX_ENTRIES, sameName } from '@/lib/fill/entries';
import { currentValue } from '@/lib/fill/fillForm';
import { testProfile } from './testProfile';
import { fakeAddButtons } from './workdayFakes';

const load = (name: string) =>
  new DOMParser().parseFromString(readFileSync(`fixtures/workday/${name}.html`, 'utf8'), 'text/html');

const jobs = (...companies: string[]) =>
  testProfile((p) => {
    p.experience = companies.map((company) => ({ company, title: 'Engineer', start: '2024-01', end: '2024-12' }));
  });

/** 几块假的经历块：每块一个公司框，值是 companies 里的（'' = 空块） */
function blocks(...companies: string[]): { section: EntrySection; fields: FieldDescriptor[]; read: (f: FieldDescriptor) => string | undefined } {
  const els = companies.map(() => document.createElement('div'));
  const fields: FieldDescriptor[] = els.map((block) => ({
    el: document.createElement('input'),
    label: 'Company',
    kind: 'text',
    required: true,
    entry: { list: 'experience', block, slot: 'company' },
  }));
  const value = new Map(fields.map((f, i) => [f, companies[i] || undefined]));
  return { section: { list: 'experience', name: 'Work Experience', blocks: els, add: null }, fields, read: (f) => value.get(f) };
}

describe('sameName', () => {
  it('ignores case, punctuation and a company suffix; nothing looser', () => {
    expect(sameName('Analytical Engines', 'analytical engines, Inc.')).toBe(true);
    expect(sameName('Analytical Engines LLC', 'Analytical-Engines')).toBe(true);
    expect(sameName('Analytical Engines', 'Analytical Engines Research')).toBe(false);
    expect(sameName('Massachusetts Institute of Technology', 'MIT')).toBe(false); // 简称：拿不准，不算
    expect(sameName('', '')).toBe(false);
    expect(sameName('Inc.', '')).toBe(false);
  });
});

describe('assignBlocks', () => {
  it('a block with a company from my profile gets that entry; empty blocks take the rest in order; others are left alone', () => {
    const { section, fields, read } = blocks('Difference Engines', '', 'Other Co');
    const { owners, missing } = assignBlocks(section, fields, jobs('Analytical Engines', 'Difference Engines'), read);
    expect(section.blocks.map((b) => owners.get(b))).toEqual([1, 0, { other: 'Other Co' }]);
    expect(missing).toEqual([]);
  });

  it('entries without a block are missing; empty blocks beyond my entries are extra', () => {
    const three = blocks('');
    expect(assignBlocks(three.section, three.fields, jobs('A', 'B', 'C'), three.read).missing).toEqual([1, 2]);
    const extra = blocks('', '');
    const { owners, missing } = assignBlocks(extra.section, extra.fields, jobs('A'), extra.read);
    expect(extra.section.blocks.map((b) => owners.get(b))).toEqual([0, 'extra']);
    expect(missing).toEqual([]);
  });

  it('the same company twice on the page: only the first block is mine', () => {
    const { section, fields, read } = blocks('A', 'A');
    const { owners } = assignBlocks(section, fields, jobs('A'), read);
    expect(section.blocks.map((b) => owners.get(b))).toEqual([0, { other: 'A' }]);
  });

  it(`never asks for more than ${MAX_ENTRIES} blocks`, () => {
    const { section, fields, read } = blocks();
    const many = jobs(...Array.from({ length: MAX_ENTRIES + 3 }, (_, i) => `Company ${i}`));
    expect(assignBlocks(section, fields, many, read).missing).toHaveLength(MAX_ENTRIES);
  });
});

describe('keyEntryField', () => {
  it('my block: the field gets the key of my entry; otherwise the reason', () => {
    const { section, fields, read } = blocks('Difference Engines', 'Other Co', '');
    const { owners } = assignBlocks(section, fields, jobs('Difference Engines'), read);
    const keyed = (i: number) => {
      const field = fields[i];
      return field?.entry ? keyEntryField(field, field.entry, owners) : undefined;
    };
    expect(keyed(0)).toMatchObject({ field: { profileKey: 'experience.0.company' } });
    expect(keyed(1)).toEqual({ reason: 'this block is for "Other Co", which is not in your profile: check it yourself' });
    expect(keyed(2)).toEqual({ reason: 'more blocks here than entries in your profile' });
    const stray = fields[0];
    if (stray?.entry) {
      expect(keyEntryField(stray, { ...stray.entry, block: document.createElement('div') }, owners)).toEqual({
        reason: 'not matched to your profile',
      });
    }
  });

  it('education keys', () => {
    const block = document.createElement('div');
    const field: FieldDescriptor = { el: block, label: 'Degree', kind: 'select', required: true };
    expect(keyEntryField(field, { list: 'education', block, slot: 'degree' }, new Map([[block, 2]]))).toMatchObject({
      field: { profileKey: 'education.2.degree' },
    });
  });
});

describe('addEntryBlocks', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('clicks Add until every entry has a block, waiting for each one', async () => {
    const doc = load('adobe-my-experience');
    const add = fakeAddButtons(doc, load('adobe-my-experience'));
    const notes = await addEntryBlocks(workday, doc, jobs('A', 'B', 'C'), currentValue);
    expect(add.clicks()).toBe(2);
    expect(notes).toEqual([{ section: 'Work Experience', added: 2, missing: 0 }]);
    expect(workday.entrySections?.(doc)[0]?.blocks).toHaveLength(3);
  });

  it('nothing to add: no clicks, no notes', async () => {
    const doc = load('adobe-my-experience');
    const add = fakeAddButtons(doc, load('adobe-my-experience'));
    expect(await addEntryBlocks(workday, doc, jobs('A'), currentValue)).toEqual([]);
    expect(add.clicks()).toBe(0);
  });

  it('the page does not add a block: stops and says why', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const doc = load('adobe-my-experience'); // 没有页面脚本：点 Add 什么也不发生
    const pending = addEntryBlocks(workday, doc, jobs('A', 'B'), currentValue);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await pending).toEqual([{ section: 'Work Experience', added: 0, missing: 1, reason: 'the page did not add a block' }]);
  });

  it('no Add button: says so', async () => {
    const doc = load('adobe-my-experience');
    for (const button of doc.querySelectorAll('[data-automation-id="add-button"]')) button.remove();
    const profile = testProfile((p) => {
      p.education = [...(p.education ?? []), { school: 'Example University 2', degree: 'Master of Science', major: 'Computer Science', end: '2027-06' }];
    });
    expect(await addEntryBlocks(workday, doc, profile, currentValue)).toEqual([
      { section: 'Education', added: 0, missing: 1, reason: 'no Add button' },
    ]);
  });

  it('stops when the extension is reloaded (the signal is aborted)', async () => {
    const doc = load('adobe-my-experience');
    const controller = new AbortController();
    const pending = addEntryBlocks(workday, doc, jobs('A', 'B'), currentValue, { signal: controller.signal });
    controller.abort(new Error('invalidated'));
    await expect(pending).rejects.toThrow('invalidated');
  });
});
