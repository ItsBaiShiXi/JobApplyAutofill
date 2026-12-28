// 存一份 PDF：看是不是真的 PDF、抽出文字、存进 storage。设置页的 Documents 和第一次使用的向导共用。

import { bytesToBase64 } from '@/utils/base64';
import { saveDoc, type DocKind } from '@/utils/storage';

const LARGE_FILE = 5 * 1024 * 1024; // 不少 ATS 限制 5 MB

export type AddedPdf = {
  text: string;
  /** 存上了，但有要我知道的："the file is over 5 MB, …" */
  notes: string[];
};

export async function addPdf(file: File, meta: { id: string; kind: DocKind; fileName: string; tags: string[] }): Promise<AddedPdf> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') throw new Error(`${file.name} is not a PDF`);
  const base64 = bytesToBase64(bytes);

  let text = '';
  let extractError = '';
  try {
    const { extractPdfText } = await import('./pdfText'); // pdf.js 很大，用到时才加载
    text = await extractPdfText(bytes.slice()); // pdf.js 会转移 buffer，传一份副本
  } catch (err) {
    extractError = err instanceof Error ? err.message : String(err);
  }

  await saveDoc({ ...meta, mime: 'application/pdf', updatedAt: Date.now(), base64, text });

  const notes: string[] = [];
  if (bytes.length > LARGE_FILE) notes.push('the file is over 5 MB, which some ATS reject');
  if (extractError) notes.push(`text extraction failed (${extractError})`);
  else if (!text) notes.push('no text found (scanned PDF?), so LLM answers will lack resume context');
  return { text, notes };
}
