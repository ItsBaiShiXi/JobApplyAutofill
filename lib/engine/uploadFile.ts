import { base64ToBytes } from '@/utils/base64';
import { getDoc, type StoredDoc } from '@/utils/storage';
import { FillError } from './fillError';
import { labelFor } from './labelFor';

/** 把 storage 里的文档还原成 File */
export function docToFile(doc: Pick<StoredDoc, 'base64' | 'fileName' | 'mime'>): File {
  return new File([base64ToBytes(doc.base64)], doc.fileName, { type: doc.mime, lastModified: Date.now() });
}

/** 通过 DataTransfer 把文件塞给 <input type=file>，再派发 input / change */
export function setFiles(input: HTMLInputElement, files: readonly File[]): void {
  const dt = new DataTransfer();
  for (const file of files) dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  if (input.files?.length !== files.length) {
    throw new FillError(labelFor(input), 'the file input did not accept the file');
  }
}

/**
 * 上传 options 页里存的文档（简历、求职信）。
 * 是否上传成功（页面显示出文件名、“Uploading…”消失）各家不同，由调用方配合 waitFor 确认。
 */
export async function uploadDoc(input: HTMLInputElement, docId: string): Promise<File> {
  const doc = await getDoc(docId);
  if (!doc) throw new FillError(labelFor(input), `document "${docId}" not found; upload it on the options page`);
  const file = docToFile(doc);
  setFiles(input, [file]);
  return file;
}

/** 只有拖拽区、没有可用 input 的情况：对拖拽区依次派发 dragenter / dragover / drop */
export function dropFiles(zone: Element, files: readonly File[]): void {
  const dt = new DataTransfer();
  for (const file of files) dt.items.add(file);
  for (const type of ['dragenter', 'dragover', 'drop']) {
    zone.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
  }
}
