import React, { useEffect, useState } from 'react';
import { extractApiError, searchQuestionBankApi } from '../api/client';
import { QuestionBankItem } from '../types/weeklyLab';

const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? '' : 's'}`;

/** Searches the teacher's reusable questions. The parent decides what adding one does. */
export const QuestionBankPicker: React.FC<{
  addedIds: number[];
  busyId?: number | null;
  disabled?: boolean;
  onAdd: (item: QuestionBankItem) => void;
}> = ({ addedIds, busyId = null, disabled = false, onAdd }) => {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<QuestionBankItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const data = await searchQuestionBankApi(query.trim());
        if (!cancelled) {
          setItems(data);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(extractApiError(err, 'Unable to search questions.'));
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  return (
    <div className="question-picker">
      <div className="field">
        <label htmlFor="question-bank-search">Search existing questions</label>
        <input
          id="question-bank-search"
          type="search"
          value={query}
          maxLength={200}
          disabled={disabled}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Inside the week form, Enter must not submit the form.
            if (e.key === 'Enter') e.preventDefault();
          }}
          placeholder="Title or words from the problem"
        />
      </div>

      {error ? (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      ) : isLoading ? (
        <p className="loading-text">Searching...</p>
      ) : items.length === 0 ? (
        <p className="muted-text">
          {query.trim()
            ? 'No questions match your search.'
            : 'You have no questions to reuse yet.'}
        </p>
      ) : (
        <div className="lab-list question-picker-results">
          {items.map((item) => {
            const isAdded = addedIds.includes(item.id);
            return (
              <div key={item.id} className="question-row">
                <div className="lab-list-main question-picker-main">
                  <span className="lab-list-title">{item.title}</span>
                  <span className="question-picker-statement">{item.problem_statement}</span>
                  <span className="lab-list-desc">
                    Version {item.version} &middot;{' '}
                    {plural(item.hidden_test_count, 'hidden test')} &middot; Used in{' '}
                    {plural(item.week_count, 'week')}
                    {item.author_name ? ` · ${item.author_name}` : ''}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={disabled || isAdded || busyId !== null}
                  onClick={() => onAdd(item)}
                >
                  {isAdded ? 'Added' : busyId === item.id ? 'Adding...' : 'Add'}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
