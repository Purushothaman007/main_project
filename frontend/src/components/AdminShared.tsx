import { LucideIcon, RefreshCw } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { extractApiError } from '../api/client';
import { SCORING_LABELS, ScoringStatus } from '../types/admin';
import { formatShare } from '../utils/format';

/** Whose pages a shared list is on. Its links stay inside that portal. */
export type Area = 'admin' | 'teacher' | 'student';

/** Number of rows the server returns at a time. */
const PAGE_SIZE = 50;

/** The value after it has not changed for a moment, for searches on the server. */
export const useSettled = (value: string, delayMs = 300): string => {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
};

/** Rows that are loaded page by page. They start again when `fetchPage` changes. */
export function usePages<T extends { id: number }>(
  fetchPage: (offset: number) => Promise<T[]>,
  failure: string
) {
  const [items, setItems] = useState<T[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const latestRequest = useRef(0);

  const load = useCallback(
    async (offset: number) => {
      const request = ++latestRequest.current;
      const isCurrent = () => request === latestRequest.current;
      setIsLoading(true);
      try {
        const page = await fetchPage(offset);
        if (!isCurrent()) return;
        setItems((prev) => {
          if (offset === 0 || !prev) return page;
          // New rows on the server move the old ones to the next page.
          const known = new Set(prev.map((item) => item.id));
          return [...prev, ...page.filter((item) => !known.has(item.id))];
        });
        setHasMore(page.length === PAGE_SIZE);
        setError(null);
      } catch (err) {
        if (isCurrent()) setError(extractApiError(err, failure));
      } finally {
        if (isCurrent()) setIsLoading(false);
      }
    },
    [fetchPage, failure]
  );

  useEffect(() => {
    void load(0);
    return () => {
      latestRequest.current += 1;
    };
  }, [load]);

  const reload = useCallback(() => void load(0), [load]);
  const loadMore = useCallback(() => void load(items?.length ?? 0), [load, items]);
  return { items, setItems, hasMore, isLoading, error, reload, loadMore };
}

export const LoadMore: React.FC<{ isLoading: boolean; onClick: () => void }> = ({
  isLoading,
  onClick,
}) => (
  <div className="load-more">
    <button type="button" className="btn btn-secondary" disabled={isLoading} onClick={onClick}>
      {isLoading ? 'Loading...' : 'Load More'}
    </button>
  </div>
);

export const RefreshButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button type="button" className="btn btn-secondary btn-icon" onClick={onClick}>
    <RefreshCw size={15} aria-hidden="true" />
    Refresh
  </button>
);

export const EmptyBox: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="status-box">
    <p className="status-box-text">{children}</p>
  </div>
);

export const count = (value: number): string => value.toLocaleString();

export const plural = (value: number, singular: string, many = `${singular}s`): string =>
  `${count(value)} ${value === 1 ? singular : many}`;

/** One number. With `onClick` it leads to the page behind the number. */
export const StatCard: React.FC<{
  label: string;
  value: string;
  note?: string;
  icon?: LucideIcon;
  onClick?: () => void;
}> = ({ label, value, note, icon: Icon, onClick }) => {
  const content = (
    <>
      <span className="stat-label stat-card-label">
        {label}
        {Icon && <Icon size={16} aria-hidden="true" />}
      </span>
      <span className="stat-value">{value}</span>
      {note && <span className="stat-card-note">{note}</span>}
    </>
  );
  return onClick ? (
    <button type="button" className="stat-box stat-card-link" onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className="stat-box">{content}</div>
  );
};

export interface FilterOption {
  value: string;
  label: string;
}

/** A dropdown whose first entry shows everything. */
export const FilterSelect: React.FC<{
  id: string;
  label: string;
  allLabel?: string;
  value: string;
  options: FilterOption[];
  onChange: (value: string) => void;
}> = ({ id, label, allLabel = 'All', value, options, onChange }) => (
  <div className="filter-field filter-select">
    <label htmlFor={id}>{label}</label>
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{allLabel}</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  </div>
);

/** The labs that occur in the rows, by name. */
export const labOptions = (rows: { lab_id: number; lab_name: string }[]): FilterOption[] =>
  [...new Map(rows.map((row) => [row.lab_id, row.lab_name]))]
    .map(([id, name]) => ({ value: String(id), label: name }))
    .sort((a, b) => a.label.localeCompare(b.label));

/** "12 / 60" with a bar. */
export const Progress: React.FC<{ value: number; total: number; label: string }> = ({
  value,
  total,
  label,
}) => (
  <span className="progress-cell" title={`${value} of ${total} ${label}`}>
    <span className="progress-track" aria-hidden="true">
      <span
        className="progress-fill"
        style={{ width: `${total > 0 ? Math.min(100, (value / total) * 100) : 0}%` }}
      />
    </span>
    <span>
      {value} / {total}
    </span>
  </span>
);

export const LabLink: React.FC<{
  id: number;
  name: string;
  area?: Area;
  onNavigate: (path: string) => void;
}> = ({ id, name, area = 'admin', onNavigate }) => (
  <button
    type="button"
    className="link-button table-link"
    onClick={() => onNavigate(`/${area}/labs/${id}`)}
  >
    {name}
  </button>
);

export const ScoringPill: React.FC<{ scoring: ScoringStatus }> = ({ scoring }) => (
  <span
    className={`status-pill status-pill-${
      { done: 'published', pending: 'info', failed: 'error', unscored: 'draft' }[scoring]
    }`}
  >
    {SCORING_LABELS[scoring]}
  </span>
);

/** An icon, a text and a note per row. A row with `onClick` leads to the page behind it. */
export interface FeedItem {
  key: string;
  icon: LucideIcon;
  text: React.ReactNode;
  note?: React.ReactNode;
  isUrgent?: boolean;
  onClick?: () => void;
}

export const FeedList: React.FC<{ items: FeedItem[] }> = ({ items }) => (
  <ul className="feed-list">
    {items.map(({ key, icon: Icon, text, note, isUrgent, onClick }) => (
      <li key={key}>
        <span className={`feed-icon ${isUrgent ? 'is-urgent' : ''}`} aria-hidden="true">
          <Icon size={16} />
        </span>
        <span className="feed-text">
          {onClick ? (
            <button type="button" className="link-button table-link" onClick={onClick}>
              {text}
            </button>
          ) : (
            text
          )}
          {note && <span className="cell-note">{note}</span>}
        </span>
      </li>
    ))}
  </ul>
);

/** One bar per row: a mark in percent, with the mark itself as text. */
export const MarkBars: React.FC<{
  items: { key: number; label: string; note: string; mark: number; max: number }[];
}> = ({ items }) => (
  <ul className="bar-list bar-list-marks">
    {items.map(({ key, label, note, mark, max }) => (
      <li key={key} title={`${label}: ${formatShare(mark, max)}`}>
        <span className="bar-label">
          {label}
          <span className="cell-note">{note}</span>
        </span>
        <span className="bar-track">
          <span
            className="bar-fill"
            style={{ width: `${max > 0 ? Math.min(100, (mark / max) * 100) : 0}%` }}
          />
        </span>
        <span className="bar-value">{formatShare(mark, max)}</span>
      </li>
    ))}
  </ul>
);

/** Horizontal bars with their values, for a handful of categories. */
export const BarList: React.FC<{ items: { label: string; value: number }[]; unit: string }> = ({
  items,
  unit,
}) => {
  const largest = Math.max(1, ...items.map((item) => item.value));
  const total = items.reduce((sum, item) => sum + item.value, 0);
  return (
    <ul className="bar-list bar-list-wide">
      {items.map(({ label, value }) => (
        <li
          key={label}
          title={`${label}: ${count(value)} of ${count(total)} ${unit}${
            total > 0 ? ` (${((value / total) * 100).toFixed(1)}%)` : ''
          }`}
        >
          <span className="bar-label">{label}</span>
          <span className="bar-track">
            <span className="bar-fill" style={{ width: `${(value / largest) * 100}%` }} />
          </span>
          <span className="bar-value">{count(value)}</span>
        </li>
      ))}
    </ul>
  );
};

/** The top of the axis and its lines: whole numbers in steps of 1, 2 or 5. */
const axisTicks = (largest: number): number[] => {
  const rough = Math.max(1, largest / 4);
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * magnitude).find((n) => n >= rough) ?? rough;
  const lines = Math.max(1, Math.ceil(largest / step));
  return Array.from({ length: lines + 1 }, (_, index) => index * step);
};

const parseDay = (day: string): Date => new Date(`${day}T00:00:00`);

/** Submissions per day as columns, with the same numbers as a table below. */
export const DailyColumns: React.FC<{ days: { day: string; count: number }[] }> = ({ days }) => {
  const ticks = axisTicks(Math.max(...days.map((d) => d.count)));
  const top = ticks[ticks.length - 1];
  const longDay = (day: string) =>
    parseDay(day).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

  return (
    <div className="day-chart">
      <div className="day-chart-plot">
        {ticks.map((tick) => (
          <div key={tick} className="day-chart-line" style={{ bottom: `${(tick / top) * 100}%` }}>
            <span>{count(tick)}</span>
          </div>
        ))}
        <ul className="day-chart-columns">
          {days.map(({ day, count: value }) => (
            <li key={day} tabIndex={0} aria-label={`${longDay(day)}: ${plural(value, 'submission')}`}>
              <span className="day-chart-bar" style={{ height: `${(value / top) * 100}%` }} />
              <span className="day-chart-tip" aria-hidden="true">
                <strong>{count(value)}</strong> {longDay(day)}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <div className="day-chart-days" aria-hidden="true">
        {days.map(({ day }, index) => {
          const date = parseDay(day);
          const startsMonth = index === 0 || date.getDate() === 1;
          return (
            <span key={day}>
              {date.getDate()}
              {startsMonth && (
                <small>{date.toLocaleDateString(undefined, { month: 'short' })}</small>
              )}
            </span>
          );
        })}
      </div>
      <details className="chart-table">
        <summary>Show as a table</summary>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Day</th>
                <th>Submissions</th>
              </tr>
            </thead>
            <tbody>
              {days.map(({ day, count: value }) => (
                <tr key={day}>
                  <td>{longDay(day)}</td>
                  <td>{count(value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
};
