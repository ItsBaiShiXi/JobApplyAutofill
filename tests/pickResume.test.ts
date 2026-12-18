import { describe, expect, it } from 'vitest';
import { pickResume, tagMatches } from '@/lib/docs/pickResume';
import { normText } from '@/lib/engine/pickOption';
import type { DocKind, DocMeta } from '@/utils/storage';

const doc = (id: string, tags: string[], kind: DocKind = 'resume'): DocMeta => ({
  id,
  kind,
  fileName: `${id}.pdf`,
  mime: 'application/pdf',
  tags,
  updatedAt: 0,
});

// PLAN.md 建议的两份简历的 tags
const SWE = doc('resume-swe', ['default']);
const ROBOTICS = doc('resume-robotics', [
  'robotics',
  'robot',
  'autonomy',
  'autonomous',
  'perception',
  'controls',
  'motion planning',
  'manipulation',
  'embodied',
  'slam',
  'reinforcement learning',
  'simulation',
]);
const DOCS = [SWE, ROBOTICS, doc('cover-letter', ['default', 'robotics'], 'cover_letter')];

const pick = (title: string, resumeId?: string) => pickResume(DOCS, { title, ...(resumeId ? { resumeId } : {}) });

describe('pickResume by title', () => {
  it.each([
    // fixtures 里的真实岗位
    ['Software Engineer, Education', 'resume-swe'],
    ['2027 Early Career Flight Software Engineer', 'resume-swe'],
    ['Embedded Software Engineer', 'resume-swe'],
    ['Staff Software Engineer, Safety Foundations', 'resume-swe'],
    ['AI Engineer – Forward Deployed Engineering (AI FDE)', 'resume-swe'],
    // 机器人类
    ['Robotics Software Engineer', 'resume-robotics'],
    ['Software Engineer, Perception', 'resume-robotics'],
    ['Motion-Planning Engineer, Autonomous Trucks', 'resume-robotics'],
    ['Software Engineer - Simulation', 'resume-robotics'],
    ['Controls Engineer', 'resume-robotics'],
    ['Research Engineer, Reinforcement Learning', 'resume-robotics'],
    ['SLAM Engineer', 'resume-robotics'],
    // 短语要连续：只出现 "planning" 不算
    ['Software Engineer, Capacity Planning', 'resume-swe'],
    ['', 'resume-swe'],
  ])('%s → %s', (title, id) => {
    expect(pick(title)?.id).toBe(id);
  });

  it('explains the choice', () => {
    expect(pick('Perception Engineer, Autonomy')).toEqual({
      id: 'resume-robotics',
      reason: 'title',
      matched: ['autonomy', 'perception'],
    });
    expect(pick('Backend Engineer')).toEqual({ id: 'resume-swe', reason: 'default', matched: [] });
  });

  it('only looks at resumes, not a cover letter with the same tags', () => {
    expect(pickResume([doc('cover-letter', ['default'], 'cover_letter')], { title: 'Backend Engineer' })).toBeUndefined();
  });
});

describe('pickResume: queue, ties and missing defaults', () => {
  it('the resume named by the queue item wins over the title', () => {
    expect(pick('Robotics Software Engineer', 'resume-swe')).toEqual({ id: 'resume-swe', reason: 'queue', matched: [] });
  });

  it('a queue resume that no longer exists is ignored, and the title decides', () => {
    expect(pick('Robotics Software Engineer', 'resume-old')).toMatchObject({ id: 'resume-robotics', reason: 'title' });
    expect(pick('Robotics Software Engineer', 'cover-letter')).toMatchObject({ id: 'resume-robotics', reason: 'title' });
  });

  it('a tie on matched tags falls back to the default resume', () => {
    const docs = [SWE, doc('resume-ml', ['machine learning']), doc('resume-robotics', ['robotics'])];
    expect(pickResume(docs, { title: 'Machine Learning Engineer, Robotics' })).toEqual({
      id: 'resume-swe',
      reason: 'default',
      matched: [],
    });
  });

  it('more matched tags beat fewer', () => {
    const docs = [SWE, doc('resume-ml', ['machine learning']), doc('resume-robotics', ['robotics', 'perception'])];
    expect(pickResume(docs, { title: 'Machine Learning Engineer, Robotics Perception' })?.id).toBe('resume-robotics');
  });

  it('with no default to fall back on: the only resume, or nothing', () => {
    const robotics = doc('resume-robotics', ['robotics']);
    expect(pickResume([robotics], { title: 'Backend Engineer' })).toEqual({
      id: 'resume-robotics',
      reason: 'only',
      matched: [],
    });
    expect(pickResume([robotics, doc('resume-ml', ['ml'])], { title: 'Backend Engineer' })).toBeUndefined();
    // 两份都标了 default：拿不准
    expect(pickResume([doc('a', ['default']), doc('b', ['Default'])], { title: 'Backend Engineer' })).toBeUndefined();
    expect(pickResume([], { title: 'Backend Engineer' })).toBeUndefined();
  });
});

describe('tagMatches', () => {
  const title = (t: string) => normText(t).split(' ');

  it.each([
    ['robot', 'Robotics Engineer', true], // 前缀
    ['Robotics', 'ROBOTICS ENGINEER', true], // 不分大小写
    ['motion planning', 'Motion Planning Engineer', true],
    ['motion planning', 'Planning Engineer, Motion Control', false], // 不连续
    ['autonomous', 'Autonomy Engineer', false], // tag 比标题里的词长，不算前缀
    ['ai', 'AI Engineer', true],
    ['ai', 'Software Engineer, Airbnb Plus', false], // 短 tag 只认整词
    ['ml', 'MLOps Engineer', false],
    ['c++', 'C++ Developer', true],
    ['   ', 'Anything', false],
  ])('%s in "%s" → %s', (tag, t, expected) => {
    expect(tagMatches(tag, title(t))).toBe(expected);
  });
});
