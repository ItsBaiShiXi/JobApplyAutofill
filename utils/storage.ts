import { storage } from 'wxt/utils/storage';
import type { ProfileDraft } from '@/lib/profile/draft';
import type { Profile } from './profile';

// chrome.storage.local 里的数据：profile 和简历文件。
// content script 能直接读这里（不能用 IndexedDB：content script 打开的是招聘网站的 IndexedDB）。
// API key 不放这里：content script 读得到 storage.local，key 放扩展自己的 IndexedDB（utils/db.ts）。

/**
 * 自动同意：必答的确认类同意题（AI 使用政策、隐私声明、“我已阅读并同意”）由 Fill 选“同意”，浮层里单独列出来。
 * 仲裁协议不算，永远要我在浮层里点一下；短信、录音这类真正的选择不填（lib/mapping/consent.ts）。默认开（2026-12-20 我决定）
 */
export const autoAgreeItem = storage.defineItem<boolean>('local:autoAgree', { fallback: true });

/**
 * 自动存页面：我打开下拉列表、点 Next / Submit、Fill 填完时，把申请页存一份进扩展自己的 IndexedDB，
 * 攒够了从设置页导出来改 adapter（lib/capture/）。默认关：只有改这个扩展的人用得上（2026-12-27）。
 * 在那以前就在用的保持开着（lib/background/keepSettings.ts）
 */
export const savePagesItem = storage.defineItem<boolean>('local:savePages', { fallback: false });

/** 设置页 “Automation”：哪些事不用我点（2026-12-26）。Submit / Next 不在这里：永远由我点 */
export type Automation = {
  /** 多步表单（Workday）填到一半刷新了、重新登录了：自动接着填。没填过的申请页不自动填 */
  keepFilling: boolean;
  /** 同样的答案我在 2 次以上申请里填过，直接存进答案库，不用去设置页勾 */
  saveRepeated: boolean;
  /** 某类题 Claude 的答案我几乎不改了（lib/llm/trust.ts），high confidence 的直接写进页面；敏感题永远不算 */
  applyTrusted: boolean;
  /** 存下来的页面、applications.csv 自动写进 下载/apply-autofill/，不用去点 Export。默认关，以前就在用的保持开着 */
  exportFiles: boolean;
};

export const AUTOMATION_DEFAULTS: Automation = {
  keepFilling: true,
  saveRepeated: true,
  applyTrusted: true,
  exportFiles: false,
};

/** 只存我改过的，没存的用默认值：以后加新开关不用迁移 */
const automationItem = storage.defineItem<Partial<Automation>>('local:automation', { fallback: {} });

/** 我改过的那些，没改过的不在里面 */
export const getStoredAutomation = (): Promise<Partial<Automation>> => automationItem.getValue();

export async function getAutomation(): Promise<Automation> {
  return { ...AUTOMATION_DEFAULTS, ...(await getStoredAutomation()) };
}

export async function setAutomation(value: Automation): Promise<void> {
  await automationItem.setValue(value);
}

/** null = 还没在 options 页填过 profile */
export const profileItem = storage.defineItem<Profile | null>('local:profile', {
  fallback: null,
  version: 1,
});

/** 第一次使用的向导填到哪了（设置页 #setup，lib/ui/profile/Setup.tsx）：中途关掉，下次接着填。null = 没在填 */
export const setupItem = storage.defineItem<{ step: SetupStep; draft: ProfileDraft } | null>('local:setup', { fallback: null });
export type SetupStep = 0 | 1 | 2;

export type DocKind = 'resume' | 'cover_letter' | 'transcript';

/** 文档的元信息：列表展示、按 tag 挑简历都只读这一份，不用加载文件内容 */
export type DocMeta = {
  id: string; // "resume-default", "resume-ml", "cover-template"
  kind: DocKind;
  fileName: string; // 上传时用的文件名，例如 "Jane_Doe_Resume.pdf"
  mime: string; // "application/pdf"
  tags: string[]; // 岗位标题关键词，按标题自动挑简历；带 "default" 的是默认简历（lib/docs/pickResume.ts）
  updatedAt: number;
};

export type StoredDoc = DocMeta & {
  base64: string; // 文件内容；content script 用 atob 还原成 File 再上传
  text: string; // 用 pdf.js 抽出的纯文本，给 LLM 当上下文
};

const DOC_ID = /^[a-z0-9][a-z0-9-]*$/;

// storage.local 不能按前缀列出 key（get(null) 会把所有简历内容都读出来），所以单独维护一份索引
const docIndexItem = storage.defineItem<DocMeta[]>('local:docIndex', { fallback: [] });
const docKey = (id: string) => `local:doc:${id}` as const;

function toMeta(doc: StoredDoc): DocMeta {
  const { id, kind, fileName, mime, tags, updatedAt } = doc;
  return { id, kind, fileName, mime, tags, updatedAt };
}

function assertDocId(id: string): void {
  if (!DOC_ID.test(id)) {
    throw new Error(`[autofill] invalid doc id "${id}": use lowercase letters, digits and "-"`);
  }
}

/** 把索引里 id 为 replaceId 的那一项换成 meta，保持原来的位置；没有就追加到末尾 */
function withMeta(index: DocMeta[], replaceId: string, meta: DocMeta): DocMeta[] {
  const i = index.findIndex((d) => d.id === replaceId);
  return i === -1 ? [...index, meta] : index.map((d, j) => (j === i ? meta : d));
}

export function listDocs(): Promise<DocMeta[]> {
  return docIndexItem.getValue();
}

export function getDoc(id: string): Promise<StoredDoc | null> {
  return storage.getItem<StoredDoc>(docKey(id));
}

/** 新增或覆盖同 id 的文档；文件内容和索引在同一次 storage.local.set 里写入 */
export async function saveDoc(doc: StoredDoc): Promise<void> {
  assertDocId(doc.id);
  const index = await docIndexItem.getValue();
  await storage.setItems([
    { key: docKey(doc.id), value: doc },
    { item: docIndexItem, value: withMeta(index, doc.id, toMeta(doc)) },
  ]);
}

/** 保存后可以改的字段（文件本身要换就用 saveDoc 重新上传） */
export type DocChanges = Partial<Pick<DocMeta, 'id' | 'kind' | 'fileName' | 'tags'>>;

/**
 * 修改已保存文档的 ID、类型、上传文件名或标签，不用重新上传文件。
 * 改 ID 时新 ID 不能和别的文档重复；投递记录里的引用由调用方另外更新（见 lib/docs/editDoc.ts）。
 */
export async function updateDoc(id: string, changes: DocChanges): Promise<DocMeta> {
  const doc = await getDoc(id);
  if (!doc) throw new Error(`[autofill] doc "${id}" not found`);

  const next: StoredDoc = { ...doc, ...changes, updatedAt: Date.now() };
  assertDocId(next.id);
  if (!next.fileName.trim()) throw new Error('[autofill] file name is empty');

  const index = await docIndexItem.getValue();
  if (next.id !== id && index.some((d) => d.id === next.id)) {
    throw new Error(`[autofill] a document with id "${next.id}" already exists`);
  }

  // 先写新的（内容 + 索引一次写入），再删旧的：中途失败最多留下一个索引里没有的旧条目，不会丢文件
  await storage.setItems([
    { key: docKey(next.id), value: next },
    { item: docIndexItem, value: withMeta(index, id, toMeta(next)) },
  ]);
  if (next.id !== id) await storage.removeItem(docKey(id));
  return toMeta(next);
}

export async function deleteDoc(id: string): Promise<void> {
  const others = (await docIndexItem.getValue()).filter((d) => d.id !== id);
  await docIndexItem.setValue(others);
  await storage.removeItem(docKey(id));
}
