// 等我确认的答案变了（background 记下了新的、设置页存了或丢了）→ 告诉开着的扩展页面重新读。
// 和投递记录的通知一样用 BroadcastChannel（lib/applications/changes.ts）。

const CHANNEL = 'apply-autofill:learned';

export function announceLearnedChange(): void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage('changed');
  channel.close();
}

/** 返回取消监听的函数 */
export function onLearnedChange(listener: () => void): () => void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = () => listener();
  return () => channel.close();
}
