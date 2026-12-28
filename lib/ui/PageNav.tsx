// 岗位页和投递页最上面的导航：两页之间切换。

const PAGES = [
  ['/jobs.html', 'Jobs'],
  ['/applications.html', 'Applications'],
] as const;

export function PageNav({ current }: { current: (typeof PAGES)[number][0] }) {
  return (
    <nav aria-label="Pages">
      <ul className="flex gap-1 border-b border-slate-200">
        {PAGES.map(([href, label]) => (
          <li key={href}>
            <a
              href={href}
              aria-current={href === current ? 'page' : undefined}
              className="-mb-px block border-b-2 border-transparent px-3 py-2 text-slate-600 hover:text-slate-900 aria-[current=page]:border-slate-900 aria-[current=page]:font-semibold aria-[current=page]:text-slate-900"
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
