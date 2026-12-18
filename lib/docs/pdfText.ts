import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// 只在扩展页面（options）里用：worker 文件随扩展打包，从扩展自己的 origin 加载，符合 MV3 的 CSP。
GlobalWorkerOptions.workerSrc = workerUrl;

/**
 * 抽出 PDF 的纯文本，给 LLM 当简历上下文。扫描版 PDF（只有图片）会得到空字符串。
 * 注意：pdf.js 会把传入的 buffer 转移给 worker，调用后原数组不可再用；需要保留就先复制一份。
 */
export async function extractPdfText(data: Uint8Array): Promise<string> {
  const task = getDocument({ data });
  try {
    const pdf = await task.promise;
    const pages: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      const lines: string[] = [];
      let line = '';
      for (const item of content.items) {
        if (!('str' in item)) continue; // 跳过 marked content 标记
        line += item.str;
        if (item.hasEOL) {
          lines.push(line);
          line = '';
        }
      }
      lines.push(line);
      pages.push(
        lines
          .map((l) => l.replace(/\s+/g, ' ').trim())
          .filter(Boolean)
          .join('\n'),
      );
    }
    return pages.filter(Boolean).join('\n\n');
  } finally {
    await task.destroy(); // 打开失败时也释放 worker
  }
}
