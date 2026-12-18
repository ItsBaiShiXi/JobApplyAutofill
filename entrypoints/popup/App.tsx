// 占位：Phase 4 会加上「今天已投数量、打开 side panel、全局启用/暂停」
export default function App() {
  return (
    <main className="w-64 space-y-3 p-4 font-sans text-sm text-slate-800">
      <h1 className="text-base font-semibold">Apply Autofill</h1>
      <button
        type="button"
        className="w-full rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-700"
        onClick={() => void browser.runtime.openOptionsPage()}
      >
        Settings
      </button>
    </main>
  );
}
