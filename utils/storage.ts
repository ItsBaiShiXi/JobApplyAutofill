import { storage } from 'wxt/utils/storage';
import type { Profile } from './profile';

// chrome.storage.local 里的数据：profile 和简历文件。
// content script 能直接读这里（不能用 IndexedDB：content script 打开的是招聘网站的 IndexedDB）。
// API key 不放这里：content script 读得到 storage.local，key 放扩展自己的 IndexedDB（utils/db.ts）。

/** null = 还没在 options 页填过 profile */
export const profileItem = storage.defineItem<Profile | null>('local:profile', {
  fallback: null,
  version: 1,
});

export type DocKind = 'resume' | 'cover_letter' | 'transcript';

/** 文档的元信息：列表展示、按 tag 挑简历都只读这一份，不用加载文件内容 */
export type DocMeta = {
  id: string; // "resume-default", "resume-ml", "cover-template"
  kind: DocKind;
  fileName: string; // 上传时用的文件名，例如 "Jane_Doe_Resume.pdf"
  mime: string; // "application/pdf"
  tags: string[]; // ["swe", "ml"]，按岗位类型挑简历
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

export function listDocs(): Promise<DocMeta[]> {
  return docIndexItem.getValue();
}

export function getDoc(id: string): Promise<StoredDoc | null> {
  return storage.getItem<StoredDoc>(docKey(id));
}

/** 新增或覆盖同 id 的文档；文件内容和索引在同一次 storage.local.set 里写入 */
export async function saveDoc(doc: StoredDoc): Promise<void> {
  if (!DOC_ID.test(doc.id)) {
    throw new Error(`[autofill] invalid doc id "${doc.id}": use lowercase letters, digits and "-"`);
  }
  const others = (await docIndexItem.getValue()).filter((d) => d.id !== doc.id);
  await storage.setItems([
    { key: docKey(doc.id), value: doc },
    { item: docIndexItem, value: [...others, toMeta(doc)] },
  ]);
}

export async function deleteDoc(id: string): Promise<void> {
  const others = (await docIndexItem.getValue()).filter((d) => d.id !== id);
  await docIndexItem.setValue(others);
  await storage.removeItem(docKey(id));
}
