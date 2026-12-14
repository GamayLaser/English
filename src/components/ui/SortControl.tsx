type SortOption = { id: string; label: string };

export function SortControl<T extends string>({ value, options, onChange }: {
  value: T;
  options: readonly (SortOption & { id: T })[];
  onChange: (id: T) => void;
}) {
  return <label className="sort-control relative inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl px-2 text-[13px] font-medium text-accent md:min-h-9">
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5">
      <path d="M2 4.5 4.5 2 7 4.5M4.5 2v12m5-10H14M9.5 8H13m-3.5 4H12" />
    </svg>
    {options.find(item => item.id === value)?.label}
    <span aria-hidden="true">⌄</span>
    <select className="absolute inset-0 h-full w-full cursor-pointer opacity-0" aria-label="排序方式"
      value={value} onChange={e => onChange(e.target.value as T)}>
      {options.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select>
  </label>;
}
