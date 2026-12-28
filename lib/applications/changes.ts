// 投递记录变了（Fill 记下了投递、标成已提交、改了进展）→ 告诉开着的投递页重新读。
// IndexedDB 自己没有跨页面的变更通知；BroadcastChannel 在同一个扩展的 background 和扩展页面之间都能用。

const CHANNEL = 'apply-autofill:applications';

export function announceApplicationsChange(): void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage('changed');
  channel.close();
}

/** 返回取消监听的函数 */
export function onApplicationsChange(listener: () => void): () => void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = () => listener();
  return () => channel.close();
}
