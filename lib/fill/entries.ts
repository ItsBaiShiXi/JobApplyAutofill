// 经历 / 教育块（Workday 要点 Add 才出现输入块）：profile 里的每一条对上页面上的一块，不够就点 Add 加
// （PLAN Phase 5「经历 / 教育的 Add 循环」）。怎么对：
// - 块里已经写了公司 / 学校的（Workday 会留着在这家公司上次申请时填的，Autofill with Resume 也会先读简历填好），
//   按名字对上 profile 里的那一条；对不上的块是别的工作，不动，也不交给规则和 Claude
// - 空的块按顺序给还没对上的条目；还剩下没有块的，才点 Add，每点一次等新的一块出来
// 只点 Add：不点 Submit / Next，也不删块。

import type { AtsAdapter, EntryList, EntrySection, EntrySlot, FieldDescriptor } from '@/lib/adapters/types';
import { realClick } from '@/lib/engine/events';
import { normText } from '@/lib/engine/pickOption';
import { waitFor, type WaitOptions } from '@/lib/engine/waitFor';
import type { EntryKey } from '@/lib/mapping/profileValue';
import type { Profile } from '@/utils/profile';

/** 每一类最多对几条：profile 里的条目再多，也不一直点 Add */
export const MAX_ENTRIES = 10;
const ADD_TIMEOUT = 5000;

/** 一类块加了几块、还差几条没有块（浮层里说明） */
export type EntryNote = { section: string; added: number; missing: number; reason?: string };

/** 一块是谁的：profile 里的第几条；写着 profile 里没有的公司 / 学校（other）；空块，但 profile 里的都有块了（extra） */
export type BlockOwner = number | { other: string } | 'extra';

/** 页面上这道题现在的值（fillForm 的 currentValue），从外面传进来 */
type Read = (field: FieldDescriptor) => string | undefined;

/** 认块用的那一项：经历看公司，教育看学校 */
const IDENTITY = { experience: 'company', education: 'school' } as const;

// 公司名末尾的后缀：Workday 读简历填的 "Analytical Engines Inc." 和 profile 里的 "Analytical Engines" 是一家
const SUFFIX = /\s(inc|llc|ltd|limited|corp|corporation|co|company|gmbh|plc|lp)$/;

/** 同一家公司 / 学校：不管大小写、标点和公司后缀，剩下的一样才算；拿不准（简称、别名）就不算 */
export function sameName(a: string, b: string): boolean {
  const clean = (s: string) => normText(s).replace(SUFFIX, '');
  const x = clean(a);
  return x !== '' && x === clean(b);
}

function names(profile: Profile, list: EntryList): string[] {
  const all = list === 'experience' ? profile.experience.map((e) => e.company) : profile.education.map((e) => e.school);
  return all.slice(0, MAX_ENTRIES);
}

/** 每一块是谁的；missing：还没有块的条目（profile 里的第几条） */
export function assignBlocks(
  section: EntrySection,
  fields: readonly FieldDescriptor[],
  profile: Profile,
  read: Read,
): { owners: Map<Element, BlockOwner>; missing: number[] } {
  const wanted = names(profile, section.list);
  const slot = IDENTITY[section.list];
  const identity = (block: Element) => {
    const field = fields.find((f) => f.entry?.block === block && f.entry.slot === slot);
    return field ? (read(field) ?? '') : '';
  };
  const owners = new Map<Element, BlockOwner>();
  const taken = new Set<number>();
  const empty: Element[] = [];
  for (const block of section.blocks) {
    const name = identity(block);
    if (!name) {
      empty.push(block);
      continue;
    }
    const index = wanted.findIndex((w, i) => !taken.has(i) && sameName(w, name));
    if (index < 0) {
      owners.set(block, { other: name });
      continue;
    }
    owners.set(block, index);
    taken.add(index);
  }
  const missing = wanted.map((_, i) => i).filter((i) => !taken.has(i));
  for (const block of empty) owners.set(block, missing.shift() ?? 'extra');
  return { owners, missing };
}

/** 所有块是谁的（几类合在一起） */
export function blockOwners(
  sections: readonly EntrySection[],
  fields: readonly FieldDescriptor[],
  profile: Profile,
  read: Read,
): Map<Element, BlockOwner> {
  return new Map(sections.flatMap((section) => [...assignBlocks(section, fields, profile, read).owners]));
}

/**
 * 点 Add 补够块：profile 里每一条（最多 MAX_ENTRIES 条）都要有一块。每点一次等新的一块出来，
 * 没出来就不再点了，原因记在 EntryNote 里
 */
export async function addEntryBlocks(
  adapter: AtsAdapter,
  doc: Document,
  profile: Profile,
  read: Read,
  wait: WaitOptions = {},
): Promise<EntryNote[]> {
  const sectionOf = (list: EntryList) => adapter.entrySections?.(doc).find((s) => s.list === list);
  const notes: EntryNote[] = [];
  for (const { list, name } of adapter.entrySections?.(doc) ?? []) {
    let added = 0;
    let missing = 0;
    let reason: string | undefined;
    for (;;) {
      const section = sectionOf(list);
      if (!section) break;
      missing = assignBlocks(section, adapter.collectFields(doc), profile, read).missing.length;
      if (missing === 0 || added >= MAX_ENTRIES) break;
      if (!section.add) {
        reason = 'no Add button';
        break;
      }
      const before = section.blocks.length;
      realClick(section.add);
      try {
        await waitFor(() => (sectionOf(list)?.blocks.length ?? 0) > before, {
          ...wait,
          root: doc,
          timeout: ADD_TIMEOUT,
          what: `a new ${name} block`,
        });
      } catch {
        wait.signal?.throwIfAborted(); // 取消（扩展重新加载）往上抛
        reason = 'the page did not add a block';
        break;
      }
      added++;
    }
    if (added > 0 || missing > 0) notes.push({ section: name, added, missing, ...(reason ? { reason } : {}) });
  }
  return notes;
}

function entryKey(entry: EntrySlot, index: number): EntryKey {
  return entry.list === 'experience' ? `experience.${index}.${entry.slot}` : `education.${index}.${entry.slot}`;
}

/** 块里的题：块对上了 profile 里的一条，就带上那一条的 key；没对上返回不填的原因 */
export function keyEntryField(
  field: FieldDescriptor,
  entry: EntrySlot,
  owners: ReadonlyMap<Element, BlockOwner>,
): { field: FieldDescriptor } | { reason: string } {
  const owner = owners.get(entry.block);
  if (typeof owner === 'number') return { field: { ...field, profileKey: entryKey(entry, owner) } };
  if (owner === 'extra') return { reason: 'more blocks here than entries in your profile' };
  if (owner) return { reason: `this block is for "${owner.other}", which is not in your profile: check it yourself` };
  return { reason: 'not matched to your profile' };
}
