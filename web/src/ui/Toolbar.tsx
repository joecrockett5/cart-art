// Filter (systems, text), sort and selection controls above the grid.

import type { CartView, System } from '../types';
import { SYSTEMS } from '../types';
import type { FilterState, SortKey } from './filter';

export interface ToolbarProps {
  views: readonly CartView[];
  visible: number;
  filter: FilterState;
  onFilter: (f: FilterState) => void;
  selected: number;
  hidden: number;
  onSelectAll: () => void;
  onSelectFiltered: () => void;
  onSelectNone: () => void;
}

export function Toolbar(p: ToolbarProps) {
  const counts: Record<System, number> = { GBA: 0, GB: 0, GBC: 0 };
  for (const v of p.views) counts[v.rom.system]++;
  const f = p.filter;
  const toggleSystem = (s: System) => {
    const next = new Set(f.systems);
    if (next.has(s)) next.delete(s);
    else next.add(s);
    p.onFilter({ ...f, systems: next });
  };
  const filtered = f.text.trim() !== '' || f.systems.size > 0;
  return (
    <div class="toolbar" role="toolbar" aria-label="Filter, sort and select">
      <div class="toolbar-group">
        <label class="search">
          <span class="sr-only">Search carts</span>
          <input
            type="search"
            placeholder="Search by name, title or code"
            value={f.text}
            onInput={(e) => p.onFilter({ ...f, text: (e.currentTarget as HTMLInputElement).value })}
          />
        </label>
        <div class="systems" role="group" aria-label="Show systems">
          {SYSTEMS.map((s) => (
            <button
              key={s}
              type="button"
              class={`toggle sys-${s}`}
              aria-pressed={f.systems.has(s)}
              onClick={() => toggleSystem(s)}
              disabled={counts[s] === 0}
            >
              {s} <span class="count">{counts[s]}</span>
            </button>
          ))}
        </div>
        <label class="sort">
          Sort
          <select
            value={f.sort}
            onChange={(e) =>
              p.onFilter({ ...f, sort: (e.currentTarget as HTMLSelectElement).value as SortKey })
            }
          >
            <option value="system">System</option>
            <option value="name">Name</option>
            <option value="source">Source</option>
          </select>
        </label>
      </div>
      <div class="toolbar-group">
        <span class="counts" aria-live="polite" aria-atomic="true">
          {filtered
            ? `${p.visible.toLocaleString('en')} of ${p.views.length.toLocaleString('en')}`
            : `${p.views.length.toLocaleString('en')} ${p.views.length === 1 ? 'cart' : 'carts'}`}
          {p.selected > 0 && ` · ${p.selected.toLocaleString('en')} selected`}
          {p.hidden > 0 && ` (${p.hidden.toLocaleString('en')} hidden by the filter)`}
        </span>
        <button type="button" onClick={p.onSelectAll}>
          Select all
        </button>
        {filtered && (
          <button type="button" onClick={p.onSelectFiltered}>
            Select shown
          </button>
        )}
        <button type="button" onClick={p.onSelectNone} disabled={p.selected === 0}>
          Select none
        </button>
      </div>
    </div>
  );
}
