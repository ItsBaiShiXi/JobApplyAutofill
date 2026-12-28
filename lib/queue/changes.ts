// 队列或投递记录变了（导入、打开、Fill 记下了投递、标成已提交、改了进展）→ 告诉开着的 side panel、岗位页、Applications 页重新读。
// IndexedDB 自己没有跨页面的变更通知；BroadcastChannel 在同一个扩展的 background 和扩展页面之间都能用。

const CHANNEL = 'apply-autofill:queue';

export function announceQueueChange(): void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage('changed');
  channel.close();
}

/** 返回取消监听的函数 */
export function onQueueChange(listener: () => void): () => void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = () => listener();
  return () => channel.close();
}
