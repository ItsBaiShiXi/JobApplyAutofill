import { answerOffscreen } from '@/lib/capture/offscreen';

// 离屏页面：自动导出存下来的页面时由 background 临时打开（lib/background/autoExport.ts），导出完就关。
// service worker 没有 URL.createObjectURL，几 MB 的文件又放不进 data: 网址，只能在这里做成 Blob。
browser.runtime.onMessage.addListener(answerOffscreen);
