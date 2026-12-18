import { renameResumeReferences } from '@/utils/db';
import { updateDoc, type DocChanges, type DocMeta } from '@/utils/storage';

export type EditDocResult = {
  doc: DocMeta;
  /** 改了 ID 时，队列和投递记录里一起改掉的引用数 */
  renamedReferences: { queue: number; applications: number } | null;
};

/**
 * 修改已保存的文档；改 ID 时把队列、投递记录里的旧 ID 一起改掉。
 * 只能在扩展页面里调用（要用扩展自己的 IndexedDB）。
 */
export async function editDoc(id: string, changes: DocChanges): Promise<EditDocResult> {
  const doc = await updateDoc(id, changes);
  const renamedReferences = doc.id !== id ? await renameResumeReferences(id, doc.id) : null;
  return { doc, renamedReferences };
}
