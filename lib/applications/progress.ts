// 投出去以后的进展：在线测评、面试、Offer、拒信。没有任何一项就是还在等。
// 存的是走过的每一步（面试过再被拒，两步都在），这样“进过面试的有几个”不会因为后来的拒信变少。
// 只有我自己在 Applications 页上选，扩展不读邮件。

export const STAGES = ['assessment', 'interview', 'offer', 'rejected'] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABEL: Record<Stage, string> = {
  assessment: 'Online assessment',
  interview: 'Interview',
  offer: 'Offer',
  rejected: 'Rejected',
};

/** at：我记下它的时间 */
export type StageEvent = { stage: Stage; at: number };

type WithProgress = { progress?: readonly StageEvent[] | undefined };

export const isStage = (value: unknown): value is Stage => (STAGES as readonly unknown[]).includes(value);

/** 现在到哪一步；undefined = 还在等 */
export const currentStage = (record: WithProgress): Stage | undefined => record.progress?.at(-1)?.stage;

/**
 * 我选了一步之后的样子。选以前走过的 = 退回那一步（后面的是选错了的），后面的去掉；
 * undefined = 退回“还在等”，全部去掉
 */
export function withStage(progress: readonly StageEvent[] | undefined, stage: Stage | undefined, now: number): StageEvent[] | undefined {
  if (!stage) return undefined;
  const before = progress ?? [];
  const at = before.findIndex((e) => e.stage === stage);
  return at < 0 ? [...before, { stage, at: now }] : before.slice(0, at + 1);
}

/** 对方回过了：测评、面试、Offer、拒信都算 */
export const hasReply = (record: WithProgress): boolean => (record.progress?.length ?? 0) > 0;

/** 走到过这一步。没记面试就直接记了 Offer 的，也算面试过 */
export function reached(record: WithProgress, stage: Stage): boolean {
  return record.progress?.some((e) => e.stage === stage || (stage === 'interview' && e.stage === 'offer')) ?? false;
}
