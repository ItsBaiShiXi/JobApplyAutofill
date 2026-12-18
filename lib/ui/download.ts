/** 在扩展页面里触发浏览器下载 */
export function downloadBlob(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function downloadText(fileName: string, content: string, mime = 'application/json'): void {
  downloadBlob(fileName, new Blob([content], { type: mime }));
}
