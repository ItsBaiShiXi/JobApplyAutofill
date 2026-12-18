import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { KnownAts } from '@/lib/adapters/ats';
import { companyKey, jobKey } from './ids';

// 扩展自己的 IndexedDB：API key、岗位队列、投递记录。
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
  notes?: string;
  addedAt: number;
};

export type QuestionType = 'why_company' | 'why_role' | 'experience_with_x' | 'availability' | 'sensitive' | 'other';

export type ApplicationStatus = 'filled' | 'submitted';

export type ApplicationRecord = {
  id: string; // jobKey(url)；同一页面重复点 Fill 时 upsert 这一条，不新增
  queueId?: string;
  url: string;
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
    edited: boolean; // 我在 Review 里改过没有
  }[];
  submittedAt?: number;
  status: ApplicationStatus;
};

/** upsertApplication 的输入：id、companyKey、时间戳由这里算 */
export type ApplicationInput = Omit<ApplicationRecord, 'id' | 'companyKey' | 'createdAt' | 'updatedAt'>;

interface AutofillDB extends DBSchema {
  secrets: { key: string; value: string };
  queue: { key: string; value: QueueItem; indexes: { status: QueueStatus } };
  applications: {
    key: string;
    value: ApplicationRecord;
    indexes: { companyKey_createdAt: [string, number]; status: ApplicationStatus };
  };
}

const DB_NAME = 'apply-autofill';
const DB_VERSION = 1;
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
      // 以后改结构：DB_VERSION + 1，在这里加 if (oldVersion < 2) { ... }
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

// ---- 队列（Phase 4 再加导入、Open next 等） ----

export async function putQueueItem(item: QueueItem): Promise<void> {
  await (await getDb()).put('queue', item);
}

export async function listQueue(status?: QueueStatus): Promise<QueueItem[]> {
  const db = await getDb();
  return status ? db.getAllFromIndex('queue', 'status', status) : db.getAll('queue');
}

// ---- 投递记录 ----

/**
 * 按 URL upsert：同一个岗位重复点 Fill 只更新这一条。
 * createdAt 保留第一次的；已经 submitted 的记录不会被降回 filled。
 */
export async function upsertApplication(input: ApplicationInput, now: number = Date.now()): Promise<ApplicationRecord> {
  const id = jobKey(input.url); // URL 不合法会在开事务之前就抛错
  const db = await getDb();
  const tx = db.transaction('applications', 'readwrite');
  const existing = await tx.store.get(id);
  const submitted = existing?.status === 'submitted' || input.status === 'submitted';
  const record: ApplicationRecord = {
    ...input,
    id,
    companyKey: companyKey(input.company),
    queueId: input.queueId ?? existing?.queueId,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    status: submitted ? 'submitted' : 'filled',
    submittedAt: submitted ? (existing?.submittedAt ?? input.submittedAt ?? now) : undefined,
  };
  await tx.store.put(record);
  await tx.done;
  return record;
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
