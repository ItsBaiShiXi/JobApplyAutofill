import { useEffect, useMemo, useRef, useState } from 'react';
import { fromDraft, type ProfileDraft } from '@/lib/profile/draft';

// 填 profile 的表单的状态：草稿、哪些格子有问题、什么时候说出来。
// 错误不在打字时出现：离开那一格、或者按了保存才说；改对了马上消失（Modern Web Guidance 的表单规范）。

/** 屏幕阅读器先念完下一格，再念刚离开的那一格有什么问题 */
const ANNOUNCE_AFTER_MS = 500;

export type DraftForm = {
  draft: ProfileDraft;
  update(change: (draft: ProfileDraft) => void): void;
  replace(draft: ProfileDraft): void;
  /** 这一格现在要显示的错误 */
  errorOf(field: string): string | undefined;
  /** 离开了这一格；label 是题目，念错误时带上 */
  leave(field: string, label: string): void;
  /** 按了保存：这些部分（路径开头）有问题的格子都说出来，焦点移到第一个；没问题返回 true */
  check(form: HTMLFormElement | null, sections?: readonly string[]): boolean;
  /** 列表删掉一条以后，后面几条的格子换了位置：这一类重新算“离开过” */
  forget(section: string): void;
  announcement: string;
};

const inSection = (field: string, sections: readonly string[]) => sections.some((s) => field === s || field.startsWith(`${s}.`));

/** 错误的完整说法："First name is required." */
export function errorText(error: string, label: string): string {
  return error === 'Required' ? `${label} is required.` : error;
}

export function useDraft(initial: ProfileDraft, onChange?: (draft: ProfileDraft) => void): DraftForm {
  const [draft, setDraft] = useState(initial);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [announcement, setAnnouncement] = useState('');
  const [focusIn, setFocusIn] = useState<HTMLFormElement | null>(null);
  const timer = useRef<number>(undefined);
  const current = useRef(initial);
  const result = useMemo(() => fromDraft(draft), [draft]);
  const errors = result.ok ? undefined : result.errors;

  // 错误画出来以后再移焦点：这时哪些格子有问题已经标在 DOM 上了
  useEffect(() => {
    if (!focusIn) return;
    setFocusIn(null);
    const first = focusIn.querySelector<HTMLElement>('[data-invalid="true"]');
    first?.focus();
    first?.scrollIntoView({ block: 'center' });
  }, [focusIn]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  function set(next: ProfileDraft) {
    current.current = next;
    setDraft(next);
    onChange?.(next);
  }

  return {
    draft,
    // 从最新的草稿改：读简历要等，这中间我可能又填了几格
    update(change) {
      const next = structuredClone(current.current);
      change(next);
      set(next);
    },
    replace: set,
    errorOf: (field) => (left.has(field) ? errors?.get(field) : undefined),
    leave(field, label) {
      if (left.has(field)) return;
      setLeft((old) => new Set(old).add(field));
      const now = fromDraft(current.current);
      const error = now.ok ? undefined : now.errors.get(field);
      window.clearTimeout(timer.current);
      setAnnouncement('');
      if (error) timer.current = window.setTimeout(() => setAnnouncement(errorText(error, label)), ANNOUNCE_AFTER_MS);
    },
    check(form, sections) {
      const now = fromDraft(current.current);
      const wrong = now.ok ? [] : [...now.errors.keys()].filter((field) => !sections || inSection(field, sections));
      if (wrong.length === 0) return true;
      setLeft((old) => new Set([...old, ...wrong]));
      setFocusIn(form);
      return false;
    },
    forget(section) {
      setLeft((old) => new Set([...old].filter((field) => !inSection(field, [section]))));
    },
    announcement,
  };
}
