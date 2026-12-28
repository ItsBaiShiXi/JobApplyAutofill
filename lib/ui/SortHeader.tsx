// 能排序的表头：第一次点从小到大，再点反过来。箭头由 lib/ui/page.css 按 aria-sort 显示。

type Sort<K> = { key: K; descending: boolean };

export function SortHeader<K extends string>({
  sortKey,
  label,
  sort,
  onSort,
}: {
  sortKey: K;
  label: string;
  sort: Sort<K> | undefined;
  onSort(sort: Sort<K>): void;
}) {
  const direction = sort?.key === sortKey ? (sort.descending ? 'descending' : 'ascending') : undefined;
  return (
    <th scope="col" aria-sort={direction}>
      <button
        type="button"
        aria-description="Sortable"
        onClick={() => onSort({ key: sortKey, descending: direction === 'ascending' })}
      >
        {label}
        <span aria-hidden="true" className="sort-arrow">
          ▲
        </span>
      </button>
    </th>
  );
}
