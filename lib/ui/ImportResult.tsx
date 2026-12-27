import { Status, type StatusMessage } from './components';

/** 上一个动作的结果，和导入不了的那几条。一直在页面里，内容变了读屏软件才会念 */
export function ImportResult({ message, errorLines }: { message: StatusMessage | null; errorLines: readonly string[] }) {
  return (
    <div role="status" className="space-y-1">
      <Status message={message} />
      {errorLines.length > 0 && (
        <ul className="list-inside list-disc text-xs text-amber-700">
          {errorLines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
