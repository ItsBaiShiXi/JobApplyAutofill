// 每天 / 每周 / 每月投了几个的柱状图。每根柱子是一个按钮：鼠标移上去或键盘走到时显示数字，点一下只看那几天投的。
// 一根一根按 Tab 太多：整张图只占一个 Tab 位，左右键在柱子之间走（roving tabindex）。

import { useRef, useState, type KeyboardEvent } from 'react';
import { countTicks, type Bin, type BinUnit } from '@/lib/applications/stats';
import './chart.css';

const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const WEEKDAY = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const MONTH = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' });

/** “Sun, Dec 27”、“Dec 21 – 27”、“Dec 2026” */
export function binName({ start, end }: Bin, unit: BinUnit): string {
  if (unit === 'day') return WEEKDAY.format(start);
  return unit === 'week' ? DAY.formatRange(start, end - 1) : MONTH.format(start);
}

const TITLE: Record<BinUnit, string> = {
  day: 'Applications per day',
  week: 'Applications per 7 days',
  month: 'Applications per month',
};

const howMany = (n: number) => `${n} application${n === 1 ? '' : 's'}`;

/** 横轴上最多写几个日期 */
const MAX_LABELS = 6;

export function ApplicationsChart({
  bins,
  unit,
  selected,
  onSelect,
}: {
  bins: readonly Bin[];
  unit: BinUnit;
  selected: Bin | undefined;
  onSelect(bin: Bin | undefined): void;
}) {
  const last = bins.length - 1;
  const [focused, setFocused] = useState(last);
  const columns = useRef<HTMLDivElement>(null);
  const active = Math.min(focused, last); // 换了时间范围，柱子少了
  const max = Math.max(...bins.map((b) => b.count));
  const ticks = countTicks(max);
  const top = ticks.at(-1) ?? 1;
  const tallest = max > 0 ? bins.findLastIndex((b) => b.count === max) : -1;
  const every = Math.ceil(bins.length / MAX_LABELS);

  function move(event: KeyboardEvent) {
    const to = { ArrowLeft: active - 1, ArrowRight: active + 1, Home: 0, End: last }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = Math.min(last, Math.max(0, to));
    setFocused(next);
    columns.current?.querySelectorAll('button')[next]?.focus();
  }

  return (
    <section aria-labelledby="chart-heading" className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <h2 id="chart-heading" className="font-semibold">
        {TITLE[unit]}
      </h2>
      <div className="chart">
        {ticks.map((tick) => (
          <div key={tick} aria-hidden="true" className="chart-line" style={{ insetBlockEnd: `${(tick / top) * 100}%` }}>
            <span>{tick}</span>
          </div>
        ))}
        <div ref={columns} role="group" aria-labelledby="chart-heading" className="chart-columns" onKeyDown={move}>
          {bins.map((bin, i) => {
            const pressed = selected?.start === bin.start && selected.end === bin.end;
            const name = binName(bin, unit);
            return (
              <button
                key={bin.start}
                type="button"
                className="chart-column"
                tabIndex={i === active ? 0 : -1}
                aria-label={`${name}: ${howMany(bin.count)}`}
                aria-pressed={pressed}
                aria-disabled={bin.count === 0}
                onFocus={() => setFocused(i)}
                onClick={() => bin.count > 0 && onSelect(pressed ? undefined : bin)}
              >
                <span className="chart-bar" style={{ blockSize: `${(bin.count / top) * 100}%` }}>
                  {i === tallest && <span className="chart-value">{bin.count}</span>}
                </span>
                {(last - i) % every === 0 && (
                  <span className="chart-label">{unit === 'month' ? MONTH.format(bin.start) : DAY.format(bin.start)}</span>
                )}
                <span className="chart-tip" data-side={i < bins.length / 3 ? 'start' : i > (bins.length * 2) / 3 ? 'end' : undefined}>
                  <strong>{bin.count}</strong> {name}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <details className="text-xs">
        <summary className="cursor-pointer text-slate-600">Show the numbers</summary>
        <table className="mt-2 tabular-nums">
          <thead className="sr-only">
            <tr>
              <th scope="col">When</th>
              <th scope="col">Applications</th>
            </tr>
          </thead>
          <tbody>
            {bins
              .filter((b) => b.count > 0)
              .toReversed()
              .map((bin) => (
                <tr key={bin.start}>
                  <th scope="row" className="pr-6 text-left font-normal">
                    {binName(bin, unit)}
                  </th>
                  <td className="text-right">{bin.count}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
