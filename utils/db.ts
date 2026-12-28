import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { atsFromUrl, type KnownAts } from '@/lib/adapters/ats';
import type { PageProblem } from '@/lib/capture/problems';
import type { PageTrigger } from '@/lib/capture/save';
import type { LearnedHow } from '@/lib/learn/learn';
import type { StageEvent } from '@/lib/applications/progress';
import type { ApplicationSource } from '@/lib/applications/source';
import { companyKey, jobKey } from './ids';

// 扩展自己的 IndexedDB：API key、岗位队列、投递记录、自动存下来的页面、记下来等我确认的答案。
// 只能在 background 和扩展页面（options / side panel / popup）里用。
// content script 里打开的 IndexedDB 属于招聘网站，所以这里在 http(s) 页面上直接拒绝。

export type QueueStatus = 'queued' | 'opened' | 'filled' | 'submitted' | 'skipped' | 'error';

export type QueueItem = {
  id: string; // jobKey(url)，用来去重
  url: string;
  company: string;
  title: string;
  location?: string;
  ats?: KnownAts | 'other'; // 导入时按 URL 推断
  resumeId?: string; // 指定用哪份简历
  priority: number;
  source: 'duet' | 'manual';
  status: QueueStatus;
  /** 标成 submitted 之前的状态：撤回（undoSubmitted）时恢复 */
  beforeSubmitted?: QueueStatus;
  notes?: string;
  addedAt: number;
};

export type QuestionType = 'why_company' | 'why_role' | 'experience_with_x' | 'availability' | 'sensitive' | 'other';

export type ApplicationStatus = 'filled' | 'submitted';

export type ApplicationRecord = {
  id: string; // jobKey(url)；同一页面重复点 Fill 时 upsert 这一条，不新增。没有链接的见 applicationId
  queueId?: string;
  url: string; // 手动加的可以没有链接：空的
  company: string;
  companyKey: string; // 归一化公司名，用于同公司计数
  title: string;
  ats: string;
  resumeId: string;
  createdAt: number; // 第一次 Fill 的时间
  updatedAt: number; // 最近一次 Fill 或状态变更的时间
  filledFields: number;
  unfilledLabels: string[]; // 没填上的字段，用来改进 adapter
  llmAnswers: {
    question: string;
    answer: string;
    type: QuestionType; // 按题型统计修改率，决定 L2 放开哪些题型
    confidence: number; // 模型给的 0–1
    edited: boolean; // 我在 Review 里、或者写进页面以后改过没有
    auto?: boolean | undefined; // 没经 Review 直接写进页面的
  }[];
  submittedAt?: number;
  status: ApplicationStatus;
  /** 从哪来的；认不出、我也没选的没有这一项（读的时候用 sourceOf） */
  source?: ApplicationSource | undefined;
  notes?: string | undefined;
  /** 投出去以后走过的每一步，我在 Applications 页上选的；没有 = 还在等（lib/applications/progress.ts） */
  progress?: StageEvent[] | undefined;
  /** 没经 Fill 的：submit = 全部手填、看到提交成功收进来的；me = 我自己加的。撤回时整条删掉 */
  addedBy?: 'submit' | 'me' | undefined;
  /**
   * 多步表单（Workday，各步网址不变）每一步的结果，按填的先后排；同一步再 Fill 只换掉这一步。
   * 有它的时候，上面的 filledFields / llmAnswers 是各步合起来的，unfilledLabels 每题前面带步名（"My Experience: Degree"）
   */
  steps?: StepResult[];
};

/** 多步表单里一步的 Fill 结果（unfilledLabels 不带步名） */
export type StepResult = { step: string } & Pick<ApplicationRecord, 'filledFields' | 'unfilledLabels' | 'llmAnswers'>;

/** 一条投递记录最多存几步：页面每换一个步名就多一步，不让它无限长 */
const MAX_STEPS = 20;

/**
 * upsertApplication 的输入：id、companyKey、时间戳由这里算。
 * step：多步表单里这是哪一步，各步的结果合进 steps；没有 step 就整条换掉（一页的表单）
 */
export type ApplicationInput = Omit<ApplicationRecord, 'id' | 'companyKey' | 'createdAt' | 'updatedAt' | 'steps' | 'addedBy' | 'notes' | 'progress'> & {
  step?: string;
};

/**
 * 自动存下来的一份页面（lib/capture/）：这里只放说明，HTML 单独放在 pageHtml 里（列出来、算提醒时不用读几百 KB）。
 * exportedAt：导出过的时间，0 = 还没导出
 */
export type SavedPage = {
  id: number; // 存的先后，从 1 开始
  url: string;
  job: string; // jobKey(url)：汇总时按它数“几次申请”
  ats: string;
  company: string;
  title: string;
  step?: string;
  trigger: PageTrigger;
  fingerprint: string;
  problems: PageProblem[];
  savedAt: number;
  exportedAt: number;
};

export type SavedPageInput = Omit<SavedPage, 'id' | 'job' | 'savedAt' | 'exportedAt'> & { html: string };

/**
 * 存几份：导出过的只留最近的，总数不超过 keep；没导出的不删，除非超过 keepUnexported（攒到提醒以后一直没导出），
 * 那时才删最旧的
 */
export const PAGE_LIMITS = { keep: 100, keepUnexported: 200 } as const;

/**
 * 我自己填的答案，等我在 side panel 里确认后存进答案库（lib/learn/）。一道题一条（key = answerKey），
 * 同样的答案再出现一次 seen + 1；换了答案就从头算
 */
export type LearnedAnswer = {
  key: string;
  label: string;
  description?: string;
  answer: string;
  how: LearnedHow;
  /** corrected：Fill 原来写的 */
  was?: string;
  /** 这个答案出现在几次申请里 */
  seen: number;
  /** 在哪几个岗位上（jobKey，最近 20 个），同一个岗位只算一次 */
  jobs: string[];
  /** 哪几家公司（最近 5 家） */
  companies: string[];
  updatedAt: number;
};

/** 待确认的答案最多留几条：多了删最久没出现的 */
export const MAX_LEARNED_ANSWERS = 200;

interface AutofillDB extends DBSchema {
  secrets: { key: string; value: string };
  queue: { key: string; value: QueueItem; indexes: { status: QueueStatus } };
  applications: {
    key: string;
    value: ApplicationRecord;
    indexes: { companyKey_createdAt: [string, number]; status: ApplicationStatus };
  };
  pages: { key: number; value: SavedPage; indexes: { fingerprint: string } };
  /** key 是 SavedPage.id */
  pageHtml: { key: number; value: string };
  learned: { key: string; value: LearnedAnswer };
}

const DB_NAME = 'apply-autofill';
const DB_VERSION = 3;
const API_KEY = 'anthropicApiKey';

// 缓存的是连接，不是状态：service worker 被回收后重新打开即可
let dbPromise: Promise<IDBPDatabase<AutofillDB>> | null = null;

function assertExtensionContext(): void {
  const protocol = globalThis.location?.protocol;
  if (protocol === 'http:' || protocol === 'https:') {
    throw new Error("[autofill] utils/db.ts must not run in a content script: it would open the page's IndexedDB");
  }
}

export function getDb(): Promise<IDBPDatabase<AutofillDB>> {
  assertExtensionContext();
  dbPromise ??= openDB<AutofillDB>(DB_NAME, DB_VERSION, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        db.createObjectStore('secrets'); // key 由调用方给，不放在值里
        const queue = db.createObjectStore('queue', { keyPath: 'id' });
        queue.createIndex('status', 'status');
        const apps = db.createObjectStore('applications', { keyPath: 'id' });
        apps.createIndex('companyKey_createdAt', ['companyKey', 'createdAt']);
        apps.createIndex('status', 'status');
      }
      if (oldVersion < 2) {
        // 2026-12-25：自动存页面
        const pages = db.createObjectStore('pages', { keyPath: 'id' });
        pages.createIndex('fingerprint', 'fingerprint');
        db.createObjectStore('pageHtml'); // key 由调用方给（页面的 id）
      }
      if (oldVersion < 3) {
        // 2026-12-25：记下我自己填的答案
        db.createObjectStore('learned', { keyPath: 'key' });
      }
      // 以后改结构：DB_VERSION + 1，在这里加 if (oldVersion < 4) { ... }
    },
  }).catch((e: unknown) => {
    dbPromise = null; // 打开失败不缓存，下次重试
    throw e;
  });
  return dbPromise;
}

/** 仅测试用：换一个新的 fake IndexedDB 之前关闭并丢掉缓存的连接 */
export async function resetDbConnectionForTests(): Promise<void> {
  const db = await dbPromise?.catch(() => null);
  db?.close();
  dbPromise = null;
}

// ---- API key ----

export async function getApiKey(): Promise<string | undefined> {
  return (await getDb()).get('secrets', API_KEY);
}

export async function setApiKey(key: string): Promise<void> {
  const value = key.trim();
  if (!value) throw new Error('[autofill] API key is empty');
  await (await getDb()).put('secrets', value, API_KEY);
}

export async function clearApiKey(): Promise<void> {
  await (await getDb()).delete('secrets', API_KEY);
}

// ---- 队列 ----

export async function putQueueItem(item: QueueItem): Promise<void> {
  await (await getDb()).put('queue', item);
}

export async function listQueue(status?: QueueStatus): Promise<QueueItem[]> {
  const db = await getDb();
  return status ? db.getAllFromIndex('queue', 'status', status) : db.getAll('queue');
}

/** 队列的顺序：priority 小的在前（1 最高），同优先级先导入的在前 */
export function compareQueue(a: QueueItem, b: QueueItem): number {
  return a.priority - b.priority || a.addedAt - b.addedAt;
}

/** 这个岗位在队列里的那一条（按 jobKey 对，JD 页、申请页、带跟踪参数的链接都算同一个） */
export async function getQueueItem(url: string): Promise<QueueItem | undefined> {
  return (await getDb()).get('queue', jobKey(url));
}

/** Open next 要打开的：还没打开过的里面排第一的 */
export async function nextQueued(): Promise<QueueItem | undefined> {
  return (await listQueue('queued')).sort(compareQueue)[0];
}

/** 改一条的状态；这条已经不在了返回 undefined */
export async function setQueueStatus(id: string, status: QueueStatus): Promise<QueueItem | undefined> {
  const db = await getDb();
  const tx = db.transaction('queue', 'readwrite');
  const item = await tx.store.get(id);
  const updated = item && { ...item, status };
  if (updated) await tx.store.put(updated);
  await tx.done;
  return updated;
}

export async function deleteQueueItem(id: string): Promise<void> {
  await (await getDb()).delete('queue', id);
}

export type QueueImportResult = {
  /** 新加进队列、等着打开的 */
  added: number;
  /** 新加进队列、但已经有投递记录的：状态照记录标成 filled / submitted，Open next 不会打开 */
  alreadyApplied: number;
  /** 队列里已经有了（或同一个文件里重复）：原来那条不动 */
  duplicates: number;
};

/** 导入的岗位放进队列（一个事务）。已经有投递记录的岗位，记录里也记上 queueId */
export async function importQueue(items: readonly QueueItem[]): Promise<QueueImportResult> {
  const db = await getDb();
  const tx = db.transaction(['queue', 'applications'], 'readwrite');
  const queue = tx.objectStore('queue');
  const applications = tx.objectStore('applications');
  const result: QueueImportResult = { added: 0, alreadyApplied: 0, duplicates: 0 };
  for (const item of items) {
    // 同一个事务里刚写进去的也读得到：文件里重复的第二条在这里就算重复
    if ((await queue.getKey(item.id)) !== undefined) {
      result.duplicates++;
      continue;
    }
    const applied = await applications.get(item.id);
    if (applied) {
      await queue.put({ ...item, status: applied.status });
      await applications.put({ ...applied, queueId: item.id });
      result.alreadyApplied++;
    } else {
      await queue.put(item);
      result.added++;
    }
  }
  await tx.done;
  return result;
}

// ---- 投递记录 ----

/**
 * 按 URL upsert：同一个岗位重复点 Fill 只更新这一条。
 * createdAt 保留第一次的；已经 submitted 的记录不会被降回 filled。
 * 来源、备注、进展也保留原来的；没按 Fill 先收进来的，填过以后就和填的一样（addedBy 去掉）。
 * 这个岗位在队列里：记录记上 queueId，队列那一条的状态跟着变成 filled / submitted（submitted 不降回去）
 */
export async function upsertApplication(input: ApplicationInput, now: number = Date.now()): Promise<ApplicationRecord> {
  const { step, ...fields } = input;
  const id = jobKey(fields.url); // URL 不合法会在开事务之前就抛错
  const db = await getDb();
  const tx = db.transaction(['applications', 'queue'], 'readwrite');
  const applications = tx.objectStore('applications');
  const queue = tx.objectStore('queue');
  const existing = await applications.get(id);
  const queued = await queue.get(id);
  const submitted = existing?.status === 'submitted' || fields.status === 'submitted';
  const steps =
    step === undefined
      ? undefined
      : withStep(existing?.steps ?? [], {
          step,
          filledFields: fields.filledFields,
          unfilledLabels: fields.unfilledLabels,
          llmAnswers: fields.llmAnswers,
        });
  const record: ApplicationRecord = {
    ...fields,
    ...(steps ? { ...combineSteps(steps), steps } : {}),
    id,
    companyKey: companyKey(fields.company),
    queueId: queued?.id ?? fields.queueId ?? existing?.queueId,
    source: existing?.source ?? (queued?.source === 'duet' ? 'duet' : fields.source),
    notes: existing?.notes,
    progress: existing?.progress,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    status: submitted ? 'submitted' : 'filled',
    submittedAt: submitted ? (existing?.submittedAt ?? fields.submittedAt ?? now) : undefined,
  };
  await applications.put(record);
  if (queued && queued.status !== 'submitted' && queued.status !== record.status) {
    await queue.put({ ...queued, status: record.status });
  }
  await tx.done;
  return record;
}

/** 换掉同名的那一步（这一步又 Fill 了一次），没有就加在后面 */
function withStep(steps: readonly StepResult[], result: StepResult): StepResult[] {
  const at = steps.findIndex((s) => s.step === result.step);
  const next = at < 0 ? [...steps, result] : steps.map((s, i) => (i === at ? result : s));
  return next.slice(-MAX_STEPS);
}

/** 各步合起来：填上的题数相加，没填的题前面带步名，Claude 的答案接在一起 */
function combineSteps(steps: readonly StepResult[]): Pick<ApplicationRecord, 'filledFields' | 'unfilledLabels' | 'llmAnswers'> {
  return {
    filledFields: steps.reduce((n, s) => n + s.filledFields, 0),
    unfilledLabels: steps.flatMap((s) => s.unfilledLabels.map((label) => `${s.step}: ${label}`)),
    llmAnswers: steps.flatMap((s) => s.llmAnswers),
  };
}

/** markSubmitted 这次改了哪边（本来就是 submitted 的不算） */
export type SubmittedChange = { application: boolean; queue: boolean };

/**
 * 有投递记录的岗位标成 submitted，队列里那一条跟着变；submittedAt 记这一次，已经 submitted 的不动。
 * 没有投递记录的不猜，两边都不动：要收进来用 addSubmitted
 */
export async function markSubmitted(url: string, now: number = Date.now()): Promise<SubmittedChange> {
  const id = jobKey(url);
  const tx = (await getDb()).transaction(['applications', 'queue'], 'readwrite');
  const applications = tx.objectStore('applications');
  const queue = tx.objectStore('queue');
  const change: SubmittedChange = { application: false, queue: false };
  const existing = await applications.get(id);
  if (existing) {
    if (existing.status !== 'submitted') {
      await applications.put({ ...existing, status: 'submitted', submittedAt: now, updatedAt: now });
      change.application = true;
    }
    const queued = submittedQueueItem(await queue.get(id));
    if (queued) {
      await queue.put(queued);
      change.queue = true;
    }
  }
  await tx.done;
  return change;
}

/** 队列里这一条标成 submitted 之后的样子；不在队列里、已经是 submitted 的返回 undefined */
const submittedQueueItem = (item: QueueItem | undefined): QueueItem | undefined =>
  item && item.status !== 'submitted' ? { ...item, status: 'submitted', beforeSubmitted: item.status } : undefined;

export type SubmittedInput = {
  /** 岗位的链接；HR 邮件、朋友直接递的可以没有 */
  url?: string | undefined;
  company: string;
  title: string;
  source?: ApplicationSource | undefined;
  notes?: string | undefined;
  submittedAt?: number | undefined;
  addedBy: 'submit' | 'me';
};

/** outcome：added = 新加了一条；marked = 填过的那条标成了 submitted；already = 本来就交过，没动 */
export type SubmittedResult = { record: ApplicationRecord; outcome: 'added' | 'marked' | 'already'; queue: boolean };

const NO_LINK = 'no-link:';

/** 投递记录的 id：链接的 jobKey；没有链接的按公司 + 职位，同一个岗位加两次还是一条 */
export function applicationId({ url, company, title }: Pick<SubmittedInput, 'url' | 'company' | 'title'>): string {
  if (url) return jobKey(url);
  return `${NO_LINK}${companyKey(company) || company.trim().toLowerCase()}/${title.trim().toLowerCase().replace(/\s+/g, ' ')}`;
}

/**
 * 我投了这个岗位，不管填没填过：没有投递记录就新加一条，队列里那一条跟着标成 submitted。
 * 填过的标成 submitted，这次写的来源、备注、公司、职位盖掉原来的；本来就交过的不动
 */
export async function addSubmitted(input: SubmittedInput, now: number = Date.now()): Promise<SubmittedResult> {
  const { company, title, notes, addedBy } = input;
  const url = input.url ?? '';
  const id = applicationId(input); // URL 不合法会在开事务之前就抛错
  const submittedAt = input.submittedAt ?? now;
  const tx = (await getDb()).transaction(['applications', 'queue'], 'readwrite');
  const applications = tx.objectStore('applications');
  const queue = tx.objectStore('queue');
  const existing = await applications.get(id);
  const queued = await queue.get(id);
  const source = input.source ?? (queued?.source === 'duet' ? 'duet' : undefined);
  const outcome = !existing ? 'added' : existing.status === 'submitted' ? 'already' : 'marked';
  const record: ApplicationRecord = existing
    ? {
        ...existing,
        ...(company ? { company, companyKey: companyKey(company) } : {}),
        title: title || existing.title,
        source: input.source ?? existing.source ?? source,
        notes: notes ?? existing.notes,
        status: 'submitted',
        submittedAt,
        updatedAt: now,
      }
    : {
        id,
        ...(queued ? { queueId: queued.id } : {}),
        url,
        company,
        companyKey: companyKey(company),
        title,
        ats: (url && atsFromUrl(new URL(url))) || 'other',
        resumeId: '',
        createdAt: submittedAt,
        updatedAt: now,
        filledFields: 0,
        unfilledLabels: [],
        llmAnswers: [],
        status: 'submitted',
        submittedAt,
        source,
        notes,
        addedBy,
      };
  if (outcome !== 'already') await applications.put(record);
  const marked = submittedQueueItem(queued);
  if (marked) await queue.put(marked);
  await tx.done;
  return { record: outcome === 'already' && existing ? existing : record, outcome, queue: marked !== undefined };
}

/** undoSubmitted 的结果：queue = 队列那一条现在的状态（本来不是 submitted 的没有）；removed = 投递记录整条删掉了 */
export type UndoResult = { queue?: QueueStatus; removed: boolean };

/**
 * 撤回 submitted（手点错了，或确认页认错了），只在扩展页面里用：经 Fill 填过的投递记录回到 filled、去掉 submittedAt；
 * 没填过的（addedBy）整条删掉。队列那一条回到标之前的状态（不知道的：填过是 filled，没填过是 queued）。
 * id 是投递记录的 id，和队列的 id 是同一个 key
 */
export async function undoSubmitted(id: string, now: number = Date.now()): Promise<UndoResult> {
  const tx = (await getDb()).transaction(['applications', 'queue'], 'readwrite');
  const applications = tx.objectStore('applications');
  const queue = tx.objectStore('queue');
  const existing = await applications.get(id);
  const removed = existing?.status === 'submitted' && existing.addedBy !== undefined;
  if (removed) {
    await applications.delete(id);
  } else if (existing?.status === 'submitted') {
    const { submittedAt: _submittedAt, ...rest } = existing;
    await applications.put({ ...rest, status: 'filled', updatedAt: now });
  }
  const queued = await queue.get(id);
  const result: UndoResult = { removed };
  if (queued?.status === 'submitted') {
    const { beforeSubmitted, ...rest } = queued;
    result.queue = beforeSubmitted ?? (existing && !removed ? 'filled' : 'queued');
    await queue.put({ ...rest, status: result.queue });
  }
  await tx.done;
  return result;
}

/** 这个网站上最近填过、还没标成 submitted 的那个：提交后的页面认不出岗位时，多半就是它 */
export async function lastFilledOn(origin: string, since: number): Promise<ApplicationRecord | undefined> {
  const filled = await (await getDb()).getAllFromIndex('applications', 'status', 'filled');
  return filled
    .filter((r) => r.updatedAt >= since && r.url !== '' && new URL(r.url).origin === origin)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
}

/** 我在 Applications 页上能改的。id 不跟着公司、职位变：没有链接的记录还是原来那一条 */
export type ApplicationEdit = Partial<Pick<ApplicationRecord, 'company' | 'title' | 'source' | 'notes' | 'progress' | 'submittedAt'>>;

/**
 * 改一条投递记录，返回改之前的样子（撤回用 restoreApplication）；这条已经不在了返回 undefined。
 * updatedAt 不动：那是最近一次 Fill 或状态变更的时间，lastFilledOn 靠它认刚填过的岗位
 */
export async function editApplication(id: string, edit: ApplicationEdit): Promise<ApplicationRecord | undefined> {
  const tx = (await getDb()).transaction('applications', 'readwrite');
  const existing = await tx.store.get(id);
  if (existing) {
    const record = { ...existing, ...edit };
    await tx.store.put({
      ...record,
      companyKey: companyKey(record.company),
      // 没经 Fill 的，createdAt 就是提交时间（addSubmitted）：一起改
      ...(existing.addedBy && record.submittedAt !== undefined ? { createdAt: record.submittedAt } : {}),
    });
  }
  await tx.done;
  return existing;
}

/** 删掉一条投递记录（填了但不打算投的），返回删掉的那条；队列里的那一条不动 */
export async function deleteApplication(id: string): Promise<ApplicationRecord | undefined> {
  const tx = (await getDb()).transaction('applications', 'readwrite');
  const existing = await tx.store.get(id);
  await tx.store.delete(id);
  await tx.done;
  return existing;
}

/** 改错了、删错了：整条放回原来的样子。放回的是交了的，队列那一条也标回 submitted */
export async function restoreApplication(record: ApplicationRecord): Promise<void> {
  const tx = (await getDb()).transaction(['applications', 'queue'], 'readwrite');
  await tx.objectStore('applications').put(record);
  const queued = record.status === 'submitted' ? submittedQueueItem(await tx.objectStore('queue').get(record.id)) : undefined;
  if (queued) await tx.objectStore('queue').put(queued);
  await tx.done;
}

/** 所有投递记录（Applications 页、导出 applications.csv） */
export async function listApplications(): Promise<ApplicationRecord[]> {
  return (await getDb()).getAll('applications');
}

export async function getApplication(url: string): Promise<ApplicationRecord | undefined> {
  return (await getDb()).get('applications', jobKey(url));
}

/** 某家公司在 since 之后的投递记录（用来做“30 天内同公司超过 3 个”的警告） */
export async function listApplicationsByCompany(company: string, since: number): Promise<ApplicationRecord[]> {
  const key = companyKey(company);
  return (await getDb()).getAllFromIndex(
    'applications',
    'companyKey_createdAt',
    IDBKeyRange.bound([key, since], [key, Infinity]),
  );
}

// ---- 简历改 ID ----

/** 简历改了 ID 之后，把队列和投递记录里引用旧 ID 的地方一起改掉（同一个事务） */
export async function renameResumeReferences(oldId: string, newId: string): Promise<{ queue: number; applications: number }> {
  const db = await getDb();
  const tx = db.transaction(['queue', 'applications'], 'readwrite');
  const counts = { queue: 0, applications: 0 };

  let q = await tx.objectStore('queue').openCursor();
  while (q) {
    if (q.value.resumeId === oldId) {
      await q.update({ ...q.value, resumeId: newId });
      counts.queue++;
    }
    q = await q.continue();
  }

  let a = await tx.objectStore('applications').openCursor();
  while (a) {
    if (a.value.resumeId === oldId) {
      await a.update({ ...a.value, resumeId: newId });
      counts.applications++;
    }
    a = await a.continue();
  }

  await tx.done;
  return counts;
}

// ---- 自动存下来的页面 ----

/**
 * 存一份页面；跟已经存着的哪一份指纹一样就不存（'duplicate'）。
 * 存完按 PAGE_LIMITS 删旧的：先删导出过的，没导出的只在超过上限时删最旧的
 */
export async function savePage(input: SavedPageInput, now: number = Date.now()): Promise<'saved' | 'duplicate'> {
  const { html, ...fields } = input;
  const job = jobKey(fields.url); // URL 不合法会在开事务之前就抛错
  const tx = (await getDb()).transaction(['pages', 'pageHtml'], 'readwrite');
  const pages = tx.objectStore('pages');
  const htmlStore = tx.objectStore('pageHtml');
  if ((await pages.index('fingerprint').getKey(fields.fingerprint)) !== undefined) {
    await tx.done;
    return 'duplicate';
  }
  const last = await pages.openKeyCursor(null, 'prev');
  const id = (last?.key ?? 0) + 1;
  await pages.put({ ...fields, id, job, savedAt: now, exportedAt: 0 });
  await htmlStore.put(html, id);
  for (const old of pagesToDrop(await pages.getAll())) {
    await pages.delete(old);
    await htmlStore.delete(old);
  }
  await tx.done;
  return 'saved';
}

/** 存满了要删哪几份（按 id 从旧到新给） */
export function pagesToDrop(all: readonly SavedPage[]): number[] {
  const oldestFirst = all.toSorted((a, b) => a.id - b.id);
  const drop = new Set<number>();
  let excess = oldestFirst.length - PAGE_LIMITS.keep;
  for (const page of oldestFirst) {
    if (excess <= 0) break;
    if (page.exportedAt === 0) continue;
    drop.add(page.id);
    excess--;
  }
  const unexported = oldestFirst.filter((p) => p.exportedAt === 0);
  for (const page of unexported.slice(0, Math.max(0, unexported.length - PAGE_LIMITS.keepUnexported))) drop.add(page.id);
  return [...drop];
}

/** 所有存着的页面的说明（不带 HTML），旧的在前 */
export async function listPages(): Promise<SavedPage[]> {
  return (await getDb()).getAll('pages');
}

/** 还没导出的页面和它们的 HTML，旧的在前（导出用） */
export async function pagesToExport(): Promise<{ page: SavedPage; html: string }[]> {
  const tx = (await getDb()).transaction(['pages', 'pageHtml']);
  const pages = (await tx.objectStore('pages').getAll()).filter((p) => p.exportedAt === 0);
  const result: { page: SavedPage; html: string }[] = [];
  for (const page of pages) {
    const html = await tx.objectStore('pageHtml').get(page.id);
    if (html !== undefined) result.push({ page, html });
  }
  await tx.done;
  return result;
}

/** 导出完了：这几份标上导出的时间（之后按 PAGE_LIMITS 可以删） */
export async function markPagesExported(ids: readonly number[], now: number = Date.now()): Promise<void> {
  const tx = (await getDb()).transaction('pages', 'readwrite');
  for (const id of ids) {
    const page = await tx.store.get(id);
    if (page && page.exportedAt === 0) await tx.store.put({ ...page, exportedAt: now });
  }
  await tx.done;
}

// ---- 记下来等我确认的答案 ----

export type LearnedEntry = Pick<LearnedAnswer, 'key' | 'label' | 'description' | 'answer' | 'how' | 'was'>;

/**
 * 记下一个岗位上我自己填的答案（key 由调用方按 answerKey 算好）。同一道题同样的答案：这个岗位第一次见才 seen + 1；
 * 答案变了：换成新的，从 1 算起。返回这次新记下或变了的条数
 */
export async function putLearned(
  entries: readonly LearnedEntry[],
  job: { url: string; company: string },
  now: number = Date.now(),
): Promise<number> {
  const where = jobKey(job.url);
  const tx = (await getDb()).transaction('learned', 'readwrite');
  let changed = 0;
  for (const entry of entries) {
    const existing = await tx.store.get(entry.key);
    const sameAnswer = existing?.answer === entry.answer;
    if (sameAnswer && existing.jobs.includes(where)) continue;
    const base = sameAnswer ? existing : { ...entry, seen: 0, jobs: [], companies: [] };
    await tx.store.put({
      ...base,
      label: entry.label,
      ...(entry.description ? { description: entry.description } : {}),
      seen: base.seen + 1,
      jobs: [...base.jobs.filter((j) => j !== where), where].slice(-20),
      companies: job.company ? [...base.companies.filter((c) => c !== job.company), job.company].slice(-5) : base.companies,
      updatedAt: now,
    });
    changed++;
  }
  const all = await tx.store.getAll();
  const extra = all.length - MAX_LEARNED_ANSWERS;
  if (extra > 0) {
    for (const old of all.toSorted((a, b) => a.updatedAt - b.updatedAt).slice(0, extra)) await tx.store.delete(old.key);
  }
  await tx.done;
  return changed;
}

/** 等我确认的答案，最近见到的在前 */
export async function listLearned(): Promise<LearnedAnswer[]> {
  return (await (await getDb()).getAll('learned')).sort((a, b) => b.updatedAt - a.updatedAt);
}

/** 存进答案库了、或者我不要的：从待确认里拿掉 */
export async function deleteLearned(keys: readonly string[]): Promise<void> {
  const tx = (await getDb()).transaction('learned', 'readwrite');
  for (const key of keys) await tx.store.delete(key);
  await tx.done;
}
